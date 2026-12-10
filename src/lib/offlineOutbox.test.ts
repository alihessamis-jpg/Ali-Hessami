// Offline writes for medications, reminders, urine output and growth: saved on
// the device while offline, shown straight away, replayed in order once online.
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- a tiny stand-in for the browser bits the outbox uses --------------------
const listeners = new Map<string, Array<() => void>>()
const fakeWindow = {
  addEventListener: (t: string, f: () => void) => listeners.set(t, [...(listeners.get(t) ?? []), f]),
  removeEventListener: () => undefined,
  dispatchEvent: () => true,
}
vi.stubGlobal('window', fakeWindow)
vi.stubGlobal('document', { addEventListener: () => undefined, visibilityState: 'visible' })
vi.stubGlobal('localStorage', { length: 0, key: () => null, getItem: () => null })
const nav = { onLine: false }
vi.stubGlobal('navigator', nav)

// ---- in-memory "IndexedDB" ---------------------------------------------------
vi.mock('idb', () => {
  const rows = new Map<number, Record<string, unknown>>()
  let seq = 0
  const store = {
    add: async (_s: string, v: Record<string, unknown>) => {
      seq += 1
      rows.set(seq, { ...v, seq })
      return seq
    },
    getAll: async () => [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => ({ ...v })),
    delete: async (_s: string, k: number) => void rows.delete(k),
    put: async (_s: string, v: Record<string, unknown>) => void rows.set(v.seq as number, { ...v }),
    clear: () => rows.clear(),
  }
  ;(globalThis as Record<string, unknown>).__outboxStore = store
  return { openDB: async () => store }
})

// ---- fake Supabase: every request fails while "offline", logs while online ----
interface Call {
  table: string
  action: 'select' | 'insert' | 'update' | 'delete'
  payload?: unknown
  id?: string
}
const calls: Call[] = []
const serverRows: Record<string, Array<Record<string, unknown>>> = {}

vi.mock('./supabaseClient', () => {
  function builder(table: string) {
    const state: Call = { table, action: 'select' }
    const run = () => {
      if (!nav.onLine) return { data: null, error: { message: 'Failed to fetch' } }
      calls.push({ ...state })
      if (state.action === 'select') return { data: serverRows[table] ?? [], error: null }
      if (state.action === 'insert') return { data: state.payload, error: null }
      return { data: { id: state.id, ...(state.payload as object) }, error: null }
    }
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (row: unknown) => ((state.action = 'insert'), (state.payload = row), b),
      update: (row: unknown) => ((state.action = 'update'), (state.payload = row), b),
      delete: () => ((state.action = 'delete'), b),
      eq: (col: string, v: string) => (col === 'id' && (state.id = v), b),
      in: () => b,
      order: () => b,
      single: () => b,
      then: (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
    }
    return b
  }
  return {
    supabase: {
      from: builder,
      auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
    },
  }
})

const { addMedication, listMedications, updateMedication, deleteMedication } = await import('./api/medications')
const { addReminder, listActiveReminders, setReminderDone } = await import('./api/reminders')
const { addUrineOutputEntry, listUrineOutputEntries } = await import('./api/urineOutput')
const { addGrowthEntry, listGrowthEntries } = await import('./api/growth')
const { listOutbox, syncOutbox } = await import('./offlineOutbox')

const store = (globalThis as Record<string, unknown>).__outboxStore as { clear: () => void }

beforeEach(() => {
  store.clear()
  calls.length = 0
  for (const k of Object.keys(serverRows)) delete serverRows[k]
  nav.onLine = false
})

describe('offline outbox — medications, reminders, urine output, growth', () => {
  it('a medication added offline shows in the list and is sent once online', async () => {
    const med = await addMedication({ patientId: 'p1', name: 'Enalapril', dose: '2.5 mg', active: true })
    expect(med.name).toBe('Enalapril')
    const list = await listMedications('p1')
    expect(list.map((m) => m.name)).toEqual(['Enalapril'])
    expect(await listMedications('p2')).toEqual([])

    nav.onLine = true
    await syncOutbox()
    expect(calls).toEqual([expect.objectContaining({ table: 'medications', action: 'insert' })])
    expect((calls[0].payload as { id: string }).id).toBe(med.id) // device-made id → replay is idempotent
    expect(await listOutbox()).toEqual([])
  })

  it('stopping a medication offline keeps the full row on screen', async () => {
    const med = { id: 'm1', patientId: 'p1', name: 'Prednisolone', dose: '20 mg', active: true }
    serverRows.medications = []
    const updated = await updateMedication('m1', { active: false, stop: '2026-12-10' }, med)
    expect(updated).toMatchObject({ id: 'm1', name: 'Prednisolone', dose: '20 mg', active: false, stop: '2026-12-10' })
    const [op] = await listOutbox()
    expect(op).toMatchObject({ kind: 'update', table: 'medications', id: 'm1', row: { active: false, stop_date: '2026-12-10' } })
    expect(Object.keys((op as { row: object }).row).sort()).toEqual(['active', 'stop_date'])
  })

  it('changes to a row that is still waiting are queued behind it, in order', async () => {
    const med = await addMedication({ patientId: 'p1', name: 'Furosemide', active: true })
    nav.onLine = true // back online, but the insert hasn't been replayed yet
    await deleteMedication(med.id)
    expect(calls).toEqual([]) // nothing sent ahead of the insert
    await syncOutbox()
    expect(calls.map((c) => c.action)).toEqual(['insert', 'delete'])
  })

  it('a reminder ticked offline leaves the active list; one added offline gets its patient name', async () => {
    nav.onLine = true
    serverRows.patient_reminders = [
      { id: 'r1', patient_id: 'p1', type: 'custom', title: 'Repeat Cr', note: null, event_date: '2026-12-12', done: false, patients: { name: 'A' } },
    ]
    serverRows.patients = [{ id: 'p2', name: 'B', created_at: '2026-01-01' }]
    nav.onLine = false
    await setReminderDone('r1', true)
    await addReminder({ patientId: 'p2', type: 'follow_up', title: 'Clinic', eventDate: '2026-12-11', done: false })
    nav.onLine = true
    calls.length = 0
    // still online-but-unsynced: the list merges the waiting changes
    const store2 = await listOutbox()
    expect(store2).toHaveLength(2)
    const active = await listActiveReminders()
    expect(active.map((r) => [r.title, r.patientName])).toEqual([['Clinic', 'B']])
  })

  it('urine output and growth entries added offline are listed in order', async () => {
    serverRows.urine_output_entries = []
    await addUrineOutputEntry({ patientId: 'p1', recordedAt: '2026-12-10T08:00:00.000Z', volumeMl: 300, durationHours: 6 })
    await addUrineOutputEntry({ patientId: 'p1', recordedAt: '2026-12-10T14:00:00.000Z', volumeMl: 250, durationHours: 6 })
    const uo = await listUrineOutputEntries('p1')
    expect(uo.map((e) => e.volumeMl)).toEqual([250, 300]) // newest first

    await addGrowthEntry({ patientId: 'p1', date: '2026-12-10', heightCm: 110, weightKg: 18, headCircCm: null, bpSystolic: null, bpDiastolic: null })
    const growth = await listGrowthEntries('p1')
    expect(growth).toHaveLength(1)
    expect(growth[0]).toMatchObject({ heightCm: 110, weightKg: 18 })
  })

  it('a real server error is still shown, not queued', async () => {
    nav.onLine = true
    const { supabase } = await import('./supabaseClient')
    const from = supabase.from
    ;(supabase as { from: unknown }).from = () => ({
      insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { message: 'violates check constraint' } }) }) }),
    })
    await expect(addMedication({ patientId: 'p1', name: 'X', active: true })).rejects.toMatchObject({ message: 'violates check constraint' })
    ;(supabase as { from: unknown }).from = from
    expect(await listOutbox()).toEqual([])
  })
})
