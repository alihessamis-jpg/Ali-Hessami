import { describe, expect, it } from 'vitest'
import { isNewToday, labsLine, loadSeen, notesByPatient, orderForRounds, planPreview, saveSeen, seenKey } from './rounds'
import type { HandoffLab } from './handoff'
import type { ProgressNote } from '../types/domain'

const note = (id: string, patientId: string, date: string, A?: string, P?: string): ProgressNote => ({ id, patientId, date, A, P })

describe('notesByPatient', () => {
  it("splits today's note from the latest earlier one", () => {
    const m = notesByPatient(
      [
        note('1', 'a', '2026-12-08', 'old'),
        note('2', 'a', '2026-12-09', 'yesterday'),
        note('3', 'a', '2026-12-10', 'today'),
        note('4', 'b', '2026-12-07', 'b old'),
        note('5', 'c', '2026-12-11', 'future'),
      ],
      '2026-12-10',
    )
    expect(m.get('a')?.today?.id).toBe('3')
    expect(m.get('a')?.previous?.id).toBe('2')
    expect(m.get('b')?.today).toBeNull()
    expect(m.get('b')?.previous?.id).toBe('4')
    // a note dated after today is neither
    expect(m.get('c')).toEqual({ today: null, previous: null })
  })
})

describe('orderForRounds', () => {
  it('puts seen patients last and keeps the order within each group', () => {
    const rows = ['a', 'b', 'c', 'd'].map((id) => ({ patient: { id } as never }))
    const out = orderForRounds(rows, new Set(['a', 'c']))
    expect(out.map((r) => (r.patient as { id: string }).id)).toEqual(['b', 'd', 'a', 'c'])
  })
})

describe('labsLine / isNewToday', () => {
  const lab = (short: string, value: number, previous: number | null, trend: HandoffLab['trend'], date = '2026-12-10'): HandoffLab =>
    ({ test: 'Creatinine', short, value, previous, trend, unit: null, date }) as HandoffLab
  it('lists recorded values with the previous value and arrow', () => {
    expect(labsLine([lab('Cr', 0.5, 0.9, 'down'), lab('K', 4.6, null, null)], 98)).toBe('Cr 0.5 ↓ (0.9), K 4.6, eGFR 98')
    expect(labsLine([], null)).toBe('')
  })
  it('marks labs dated today as new', () => {
    expect(isNewToday({ date: '2026-12-10' }, '2026-12-10')).toBe(true)
    expect(isNewToday({ date: '2026-12-09' }, '2026-12-10')).toBe(false)
  })
})

describe('planPreview', () => {
  it('collapses whitespace and skips empty notes', () => {
    expect(planPreview(note('1', 'a', '2026-12-09', '  AKI\n improving ', 'repeat Cr'))).toEqual({ a: 'AKI improving', p: 'repeat Cr' })
    expect(planPreview(note('1', 'a', '2026-12-09'))).toBeNull()
    expect(planPreview(null)).toBeNull()
  })
})

describe('seen ticks', () => {
  function memStorage() {
    const m = new Map<string, string>()
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
      key: (i: number) => [...m.keys()][i] ?? null,
      get length() {
        return m.size
      },
      m,
    }
  }
  it("round-trips today's ticks and forgets earlier days", () => {
    const s = memStorage()
    s.setItem(seenKey('2026-12-09'), '["x"]')
    s.setItem('other', '1')
    saveSeen('2026-12-10', new Set(['a', 'b']), s)
    expect([...loadSeen('2026-12-10', s)].sort()).toEqual(['a', 'b'])
    expect(s.getItem(seenKey('2026-12-09'))).toBeNull()
    expect(s.getItem('other')).toBe('1')
  })
  it('survives bad stored data', () => {
    const s = memStorage()
    s.setItem(seenKey('2026-12-10'), '{oops')
    expect(loadSeen('2026-12-10', s).size).toBe(0)
  })
})
