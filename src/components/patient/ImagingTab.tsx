import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { addImagingEntry, deleteImagingEntry, listImagingEntries, setImagingStoragePath } from '../../lib/api/imaging'
import { getImagingSignedUrl, uploadImagingFile } from '../../lib/storage'
import { toShamsi } from '../../lib/shamsi'
import { useAuth } from '../../context/AuthContext'
import type { ImagingEntry } from '../../types/domain'
import { NephronLoader } from '../NephronLoader'

interface Props {
  patientId: string
}

const emptyDraft = { category: '', date: new Date().toISOString().slice(0, 10), notes: '', report: '', impression: '' }

// Suggestions only — free text still works for anything not listed here.
// Covers studies/procedures done before this admission (outside records,
// prior workups) just as well as ones ordered now; set the date to when it
// was actually done.
const COMMON_IMAGING_STUDIES = [
  'Renal/Bladder Ultrasound',
  'VCUG (Voiding Cystourethrogram)',
  'DMSA Scan',
  'MAG3 Renal Scan',
  'DTPA Renal Scan',
  'CT Abdomen/Pelvis',
  'MRI Abdomen/Pelvis',
  'KUB X-ray',
  'Doppler Ultrasound',
  'Cystoscopy',
  'Urodynamics Study',
]

const DIURETIC_RENOGRAM_PATTERN = /mag3|dtpa/i
const IMAGE_PATH_PATTERN = /\.(jpe?g|png|gif|webp|heic|heif)$/i

export function ImagingTab({ patientId }: Props) {
  const { session } = useAuth()
  const [entries, setEntries] = useState<ImagingEntry[]>([])
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState(emptyDraft)
  const [file, setFile] = useState<File | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [attachingId, setAttachingId] = useState<string | null>(null)

  async function handleAttach(entryId: string, picked: File | undefined) {
    if (!session || !picked) return
    setAttachingId(entryId)
    setError(null)
    try {
      const storagePath = await uploadImagingFile(session.user.id, picked)
      await setImagingStoragePath(entryId, storagePath)
      setEntries((prev) => prev.map((e) => (e.id === entryId ? { ...e, storagePath } : e)))
      const url = await getImagingSignedUrl(storagePath)
      setUrls((prev) => ({ ...prev, [entryId]: url }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to attach file')
    } finally {
      setAttachingId(null)
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragOver(false)
    const dropped = e.dataTransfer.files?.[0]
    if (dropped) setFile(dropped)
  }

  useEffect(() => {
    refresh()
  }, [patientId])

  function refresh() {
    setLoading(true)
    listImagingEntries(patientId)
      .then((rows) => {
        setEntries(rows)
        rows.forEach((row) => {
          if (row.storagePath) {
            getImagingSignedUrl(row.storagePath)
              .then((url) => setUrls((prev) => ({ ...prev, [row.id]: url })))
              .catch(() => undefined)
          }
        })
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load imaging'))
      .finally(() => setLoading(false))
  }

  async function handleAdd(e: FormEvent) {
    e.preventDefault()
    if (!session) return
    setSubmitting(true)
    setError(null)
    try {
      const storagePath = file ? await uploadImagingFile(session.user.id, file) : null
      const entry = await addImagingEntry({
        patientId,
        category: draft.category || null,
        date: draft.date,
        notes: draft.notes || null,
        report: draft.report || null,
        impression: draft.impression || null,
        storagePath,
      })
      setEntries((prev) => [entry, ...prev])
      if (storagePath) {
        getImagingSignedUrl(storagePath)
          .then((url) => setUrls((prev) => ({ ...prev, [entry.id]: url })))
          .catch(() => undefined)
      }
      setDraft({ ...emptyDraft, date: draft.date })
      setFile(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add imaging entry')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteImagingEntry(id)
      setEntries((prev) => prev.filter((e) => e.id !== id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete')
    }
  }

  const showNoraGuide =
    DIURETIC_RENOGRAM_PATTERN.test(draft.category) || entries.some((e) => DIURETIC_RENOGRAM_PATTERN.test(e.category ?? ''))

  return (
    <div>
      {showNoraGuide && (
        <div className="dash-card">
          <div className="dash-card-header">
            <h2 className="dash-card-title">NORA index — diuretic renography (MAG3/DTPA)</h2>
          </div>
          <p className="patient-meta">
            NORA (Normalized Residual Activity) helps read an equivocal diuretic renogram curve — it does not apply
            to DMSA (cortical scarring) scans.
          </p>
          <ul className="study-link-list">
            <li>
              Definition: renal activity at a given time (e.g. 20 min = NORA20, 50 min = NORA50, end of furosemide, or
              post-micturition) ÷ renal activity at 1–2 min post-injection (early parenchymal phase), both
              decay-corrected.
            </li>
            <li>
              Use: distinguishes true obstruction from a large, non-obstructed but slowly-draining
              (gravity-dependent) system when the renogram curve is equivocal (e.g. Type IIIa/b).
            </li>
            <li>Cutoff: NORA50 &gt; 0.37 favors true obstruction over unobstructed hydronephrosis.</li>
            <li>NORA20 is less reliable in grossly dilated non-obstructed systems — can be falsely elevated.</li>
            <li>Advantage over older parameters (e.g. T½): relatively independent of differential renal function.</li>
          </ul>
        </div>
      )}
      <form className="soap-form" onSubmit={(e) => void handleAdd(e)}>
        <div className="field-grid">
          <label>
            Category
            <input
              value={draft.category}
              onChange={(e) => setDraft({ ...draft, category: e.target.value })}
              placeholder="e.g. VCUG, DMSA Scan"
              list="imaging-category-options"
            />
          </label>
          <datalist id="imaging-category-options">
            {COMMON_IMAGING_STUDIES.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <label>
            Date
            <input
              type="date"
              value={draft.date}
              onChange={(e) => setDraft({ ...draft, date: e.target.value || new Date().toISOString().slice(0, 10) })}
              required
            />
          </label>
        </div>
        <div
          className={`dropzone ${dragOver ? 'dropzone--active' : ''}`}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.pdf"
            hidden
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <span className="dropzone-icon">↑</span>
          <strong>{file ? file.name : 'Drop image or PDF here'}</strong>
          <span className="dropzone-hint">{file ? 'Ready to upload' : 'Choose file or use the camera'}</span>
        </div>
        <label>
          Notes
          <textarea value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
        </label>
        <label>
          Report
          <textarea value={draft.report} onChange={(e) => setDraft({ ...draft, report: e.target.value })} />
        </label>
        <label>
          Impression
          <textarea value={draft.impression} onChange={(e) => setDraft({ ...draft, impression: e.target.value })} />
        </label>
        <div className="form-actions">
          <button type="submit" disabled={submitting}>
            Add imaging entry
          </button>
        </div>
      </form>

      {error && <p className="form-error">{error}</p>}
      {loading ? (
        <NephronLoader compact />
      ) : entries.length === 0 ? (
        <p className="empty-state">No imaging recorded yet.</p>
      ) : (
        <ul className="note-timeline">
          {entries.map((entry) => (
            <li key={entry.id}>
              <div className="note-header">
                <strong>{toShamsi(entry.date)}</strong>
                <span>{entry.category}</span>
                <button className="link-button" onClick={() => void handleDelete(entry.id)}>
                  Delete
                </button>
              </div>
              {urls[entry.id] &&
                (entry.storagePath && IMAGE_PATH_PATTERN.test(entry.storagePath) ? (
                  <a href={urls[entry.id]} target="_blank" rel="noreferrer">
                    <img
                      src={urls[entry.id]}
                      alt={entry.category ?? 'Imaging'}
                      loading="lazy"
                      style={{ display: 'block', maxWidth: '100%', maxHeight: 360, borderRadius: 12, margin: '8px 0' }}
                    />
                  </a>
                ) : (
                  <a href={urls[entry.id]} target="_blank" rel="noreferrer">
                    View file
                  </a>
                ))}
              {entry.impression && <p>{entry.impression}</p>}
              <label className="link-button" style={{ cursor: 'pointer', display: 'inline-block', marginTop: 4 }}>
                {attachingId === entry.id ? 'در حال آپلود…' : entry.storagePath ? 'تعویض عکس' : '+ افزودن عکس'}
                <input
                  type="file"
                  accept="image/*,.pdf"
                  hidden
                  disabled={attachingId !== null}
                  onChange={(e) => {
                    void handleAttach(entry.id, e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
