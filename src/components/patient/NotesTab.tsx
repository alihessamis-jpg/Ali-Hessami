import { useEffect, useState, type FormEvent } from 'react'
import { addProgressNote, deleteProgressNote, listProgressNotes, updateProgressNote } from '../../lib/api/notes'
import { upsertGrowthMeasurement } from '../../lib/api/growth'
import { updatePatient } from '../../lib/api/patients'
import { toShamsi } from '../../lib/shamsi'
import { isOfflineError, queueOp } from '../../lib/offlineOutbox'
import { PendingSyncChip, usePendingIds } from '../PendingSync'
import type { Patient, ProgressNote } from '../../types/domain'
import { NephronLoader } from '../NephronLoader'

interface Props {
  patientId: string
  onPatientUpdated: (patient: Patient) => void
}

const emptyDraft = {
  date: new Date().toISOString().slice(0, 10),
  weight: '',
  bp: '',
  uo: '',
  S: '',
  O: '',
  A: '',
  P: '',
}

export function NotesTab({ patientId, onPatientUpdated }: Props) {
  const [notes, setNotes] = useState<ProgressNote[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState(emptyDraft)
  const [submitting, setSubmitting] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const pending = usePendingIds()

  useEffect(() => {
    refresh()
  }, [patientId])

  function refresh() {
    setLoading(true)
    listProgressNotes(patientId)
      .then(setNotes)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load notes'))
      .finally(() => setLoading(false))
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    if (!draft.date) return
    setSubmitting(true)
    setError(null)
    try {
      const payload = {
        patientId,
        date: draft.date,
        weight: draft.weight === '' ? null : Number(draft.weight),
        bp: draft.bp || null,
        uo: draft.uo || null,
        S: draft.S || null,
        O: draft.O || null,
        A: draft.A || null,
        P: draft.P || null,
      }
      const note = editingId ? await updateProgressNote(editingId, payload) : await addProgressNote(payload)
      setNotes((prev) =>
        editingId
          ? prev.map((n) => (n.id === editingId ? note : n))
          : [note, ...prev]
      )
      if (note.weight != null) {
        const weight = note.weight
        Promise.all([
          upsertGrowthMeasurement(patientId, note.date, { weightKg: weight }),
          updatePatient(patientId, { weight }).then(onPatientUpdated),
        ]).catch((err) => {
          // offline: update weight + growth chart once the note syncs
          if (isOfflineError(err)) void queueOp({ kind: 'noteWeight', id: note.id, patientId, date: note.date, weight })
        })
      }
      setDraft({ ...emptyDraft, date: draft.date })
      setEditingId(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : editingId ? 'Failed to save changes' : 'Failed to add note')
    } finally {
      setSubmitting(false)
    }
  }

  function handleEdit(n: ProgressNote) {
    setEditingId(n.id)
    setDraft({
      date: n.date,
      weight: n.weight != null ? String(n.weight) : '',
      bp: n.bp ?? '',
      uo: n.uo ?? '',
      S: n.S ?? '',
      O: n.O ?? '',
      A: n.A ?? '',
      P: n.P ?? '',
    })
  }

  function handleCancelEdit() {
    setEditingId(null)
    setDraft({ ...emptyDraft, date: draft.date })
  }

  async function handleDelete(id: string) {
    try {
      await deleteProgressNote(id)
      setNotes((prev) => prev.filter((n) => n.id !== id))
      if (editingId === id) handleCancelEdit()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete')
    }
  }

  return (
    <div>
      <form className="soap-form" onSubmit={(e) => void handleSave(e)}>
        <div className="field-grid">
          <label>
            Date
            <input
              type="date"
              value={draft.date}
              onChange={(e) => setDraft({ ...draft, date: e.target.value || new Date().toISOString().slice(0, 10) })}
              required
            />
          </label>
          <label>
            Weight (kg)
            <input type="number" step="any" value={draft.weight} onChange={(e) => setDraft({ ...draft, weight: e.target.value })} />
          </label>
          <label>
            BP
            <input value={draft.bp} onChange={(e) => setDraft({ ...draft, bp: e.target.value })} />
          </label>
          <label>
            UO
            <input value={draft.uo} onChange={(e) => setDraft({ ...draft, uo: e.target.value })} />
          </label>
        </div>
        <label>
          S — Subjective
          <textarea value={draft.S} onChange={(e) => setDraft({ ...draft, S: e.target.value })} />
        </label>
        <label>
          O — Objective
          <textarea value={draft.O} onChange={(e) => setDraft({ ...draft, O: e.target.value })} />
        </label>
        <label>
          A — Assessment
          <textarea value={draft.A} onChange={(e) => setDraft({ ...draft, A: e.target.value })} />
        </label>
        <label>
          P — Plan
          <textarea value={draft.P} onChange={(e) => setDraft({ ...draft, P: e.target.value })} />
        </label>
        <div className="form-actions">
          <button type="submit" disabled={submitting}>
            {editingId ? 'Save changes' : 'Add note'}
          </button>
          {editingId && (
            <button type="button" className="button-secondary" onClick={handleCancelEdit}>
              Cancel edit
            </button>
          )}
        </div>
      </form>

      {error && <p className="form-error">{error}</p>}
      {loading ? (
        <NephronLoader compact />
      ) : notes.length === 0 ? (
        <p className="empty-state">No progress notes yet.</p>
      ) : (
        <ul className="note-timeline">
          {notes.map((n) => (
            <li key={n.id}>
              <div className="note-header">
                <strong>{toShamsi(n.date)}</strong>
                {pending.has(n.id) && <PendingSyncChip />}
                <span>
                  {[n.weight != null ? `${n.weight} kg` : null, n.bp, n.uo].filter(Boolean).join(' · ')}
                </span>
                <button className="link-button" onClick={() => handleEdit(n)}>
                  Edit
                </button>
                <button className="link-button" onClick={() => void handleDelete(n.id)}>
                  Delete
                </button>
              </div>
              <dl className="soap-grid">
                <dt>S</dt>
                <dd>{n.S}</dd>
                <dt>O</dt>
                <dd>{n.O}</dd>
                <dt>A</dt>
                <dd>{n.A}</dd>
                <dt>P</dt>
                <dd>{n.P}</dd>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
