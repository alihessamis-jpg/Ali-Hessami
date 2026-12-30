import { motion } from 'framer-motion'
import { CountUp, SpringBar } from '../motion/primitives'
import { Suspense, useEffect, useMemo, useState } from 'react'
import { listMedications } from '../../lib/api/medications'
import { listProgressNotes } from '../../lib/api/notes'
import { listImagingEntries } from '../../lib/api/imaging'
import { listPatientDocuments } from '../../lib/api/patientDocuments'
import { listRemindersForPatient } from '../../lib/api/reminders'
import { listFollowUpItems, setFollowUpResolved } from '../../lib/api/followUps'
import { MarkdownSection } from '../MarkdownSection'
import { listVaccinations } from '../../lib/api/vaccinations'
import { listUrineOutputEntries } from '../../lib/api/urineOutput'
import { DEFAULT_USER_SETTINGS, getUserSettings } from '../../lib/api/settings'
import { getImagingSignedUrl, getPatientDocumentSignedUrl } from '../../lib/storage'
import { computePatientAlerts, type AlertSeverity } from '../../lib/patientAlerts'
import { isUnderlyingDiseaseDuplicate } from '../../lib/clinicalFlags'
import { getLabReferenceRange } from '../../lib/labReferenceRanges'
import { toShamsi } from '../../lib/shamsi'
import { lazyPage } from '../../lib/lazyPage'
import { LinkedTopicsWidget } from './LinkedTopicsWidget'
import { LabsIcon, NotesIcon, MedicationsIcon, ImagingIcon, DocumentIcon, RemindersIcon } from '../icons'
import type { Tab } from '../../pages/PatientDetailPage'
import type {
  FollowUpItem,
  ImagingEntry,
  LabEntry,
  Medication,
  PatientDocument,
  PatientReminder,
  ProgressNote,
  Patient,
  UrineOutputEntry,
  Vaccination,
} from '../../types/domain'
import { NephronLoader } from '../NephronLoader'
import { admissionIso } from '../../lib/admissionDate'
import { AdmissionsCard } from './AdmissionsCard'

// the chart library loads in the background, after the page is on screen
const KidneyFunctionTrend = lazyPage(() => import('./KidneyFunctionTrend'), 'KidneyFunctionTrend')

interface Props {
  patientId: string
  patient: Patient
  labEntries: LabEntry[]
  onNavigate?: (tab: Tab) => void
}

function isImagePath(path: string): boolean {
  return /\.(png|jpe?g|gif|webp|heic|heif)$/i.test(path)
}

// Tests that have dedicated clinical handling elsewhere (KDIGO staging vs.
// baseline for Creatinine, the anemia threshold for Hemoglobin) rather than
// a generic age-banded reference range — fall back to their usual unit here
// so the Recent labs table always shows one.
const LAB_UNIT_FALLBACK: Record<string, string> = {
  Creatinine: 'mg/dL',
  Hemoglobin: 'g/dL',
}

interface LabFlag {
  direction: 'low' | 'high'
  unit: string
}

function flagLabValue(
  test: string,
  value: number,
  ageYears: number | null,
  settings: typeof DEFAULT_USER_SETTINGS,
  baselineCr: number | null | undefined
): LabFlag | null {
  if (test === 'Hemoglobin') {
    return value < settings.anemiaHbThreshold ? { direction: 'low', unit: 'g/dL' } : null
  }
  if (test === 'Creatinine') {
    return baselineCr != null && value > baselineCr ? { direction: 'high', unit: 'mg/dL' } : null
  }
  const range = getLabReferenceRange(test, ageYears)
  if (!range) return null
  if (range.low != null && value < range.low) return { direction: 'low', unit: range.unit }
  if (range.high != null && value > range.high) return { direction: 'high', unit: range.unit }
  return null
}

const ALERT_TINT: Record<AlertSeverity, string> = {
  critical: 'pc-alert--critical',
  warning: 'pc-alert--warning',
  info: 'pc-alert--info',
}

// Heuristic for whether an alert's text likely wraps past 2 lines at card
// width, since measuring real layout overflow isn't practical here — long
// enough to clamp, short enough that the toggle doesn't show needlessly.
const ALERT_CLAMP_THRESHOLD = 90

function AlertIcon(props: { className?: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={props.className}>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  )
}

export function OverviewTab({ patientId, patient, labEntries, onNavigate }: Props) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [medications, setMedications] = useState<Medication[]>([])
  const [notes, setNotes] = useState<ProgressNote[]>([])
  const [imagingEntries, setImagingEntries] = useState<ImagingEntry[]>([])
  const [documents, setDocuments] = useState<PatientDocument[]>([])
  const [reminders, setReminders] = useState<PatientReminder[]>([])
  const [followUpItems, setFollowUpItems] = useState<FollowUpItem[]>([])
  const [vaccinations, setVaccinations] = useState<Vaccination[]>([])
  const [urineOutputEntries, setUrineOutputEntries] = useState<UrineOutputEntry[]>([])
  const [settings, setSettings] = useState(DEFAULT_USER_SETTINGS)
  const [imagingUrls, setImagingUrls] = useState<Record<string, string>>({})
  const [documentUrls, setDocumentUrls] = useState<Record<string, string>>({})
  const [expandedAlertIds, setExpandedAlertIds] = useState<Set<string>>(new Set())

  const [summaryOpen, setSummaryOpen] = useState(true)

  async function toggleFollowUp(item: FollowUpItem) {
    const resolved = !item.resolved
    const resolvedDate = resolved ? new Date().toISOString().slice(0, 10) : null
    setFollowUpItems((prev) => prev.map((f) => (f.id === item.id ? { ...f, resolved, resolvedDate } : f)))
    try {
      await setFollowUpResolved(item.id, resolved)
    } catch (err) {
      setFollowUpItems((prev) => prev.map((f) => (f.id === item.id ? item : f)))
      setError(err instanceof Error ? err.message : 'Failed to update')
    }
  }

  function toggleAlertExpanded(id: string) {
    setExpandedAlertIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  useEffect(() => {
    setLoading(true)
    setError(null)
    Promise.all([
      listMedications(patientId),
      listProgressNotes(patientId),
      listImagingEntries(patientId),
      listPatientDocuments(patientId),
      listRemindersForPatient(patientId),
      listFollowUpItems(patientId),
      listVaccinations(patientId),
      listUrineOutputEntries(patientId),
    ])
      .then(([meds, notesRows, imaging, docs, reminderRows, followUps, vaccinationRows, urineOutputRows]) => {
        setMedications(meds)
        setNotes(notesRows)
        setImagingEntries(imaging)
        setDocuments(docs)
        setReminders(reminderRows)
        setFollowUpItems(followUps)
        setVaccinations(vaccinationRows)
        setUrineOutputEntries(urineOutputRows)
        imaging.forEach((img) => {
          if (!img.storagePath) return
          getImagingSignedUrl(img.storagePath)
            .then((url) => setImagingUrls((prev) => ({ ...prev, [img.id]: url })))
            .catch(() => undefined)
        })
        docs.forEach((doc) => {
          getPatientDocumentSignedUrl(doc.storagePath)
            .then((url) => setDocumentUrls((prev) => ({ ...prev, [doc.id]: url })))
            .catch(() => undefined)
        })
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load overview'))
      .finally(() => setLoading(false))
  }, [patientId])

  useEffect(() => {
    getUserSettings()
      .then(setSettings)
      .catch(() => undefined)
  }, [])

  const latestLabPerTest = useMemo(() => {
    const map = new Map<string, LabEntry>()
    for (const e of labEntries) {
      const existing = map.get(e.test)
      if (!existing || e.date > existing.date) map.set(e.test, e)
    }
    return Array.from(map.values())
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 12)
  }, [labEntries])

  const activeMeds = medications.filter((m) => m.active)
  const recentNotes = [...notes].reverse().slice(0, 3)
  const upcomingReminders = reminders
    .filter((r) => !r.done)
    .sort((a, b) => a.eventDate.localeCompare(b.eventDate))
    .slice(0, 5)

  const alerts = useMemo(
    () =>
      computePatientAlerts({
        patient,
        labEntries,
        activeMedNames: activeMeds.map((m) => m.name.toLowerCase()),
        settings,
        followUpItems,
        imagingEntries,
        reminders,
        vaccinations,
        urineOutputEntries,
      }),
    [patient, labEntries, activeMeds, settings, followUpItems, imagingEntries, reminders, vaccinations, urineOutputEntries]
  )

  if (loading) return <NephronLoader compact />
  if (error) return <p className="form-error">{error}</p>

  const sections = [
    { key: 'labs', empty: latestLabPerTest.length === 0, icon: LabsIcon, label: 'Labs', emptyText: 'No labs yet', tab: 'labs' as Tab },
    { key: 'notes', empty: recentNotes.length === 0, icon: NotesIcon, label: 'Progress note', emptyText: 'No notes yet', tab: 'notes' as Tab },
    {
      key: 'medications',
      empty: activeMeds.length === 0,
      icon: MedicationsIcon,
      label: 'Medication',
      emptyText: 'None active',
      tab: 'medications' as Tab,
    },
    {
      key: 'imaging',
      empty: imagingEntries.length === 0,
      icon: ImagingIcon,
      label: 'Imaging',
      emptyText: 'None recorded',
      tab: 'imaging' as Tab,
    },
    {
      key: 'documents',
      empty: documents.length === 0,
      icon: DocumentIcon,
      label: 'Document / photo',
      emptyText: 'None uploaded',
      tab: 'document' as Tab,
    },
    {
      key: 'reminders',
      empty: reminders.length === 0,
      icon: RemindersIcon,
      label: 'Reminder',
      emptyText: 'None pending',
      tab: 'reminders' as Tab,
    },
  ]
  const emptySections = sections.filter((s) => s.empty)
  const ageYears = patient.age ?? null

  const checklist = [...followUpItems].sort(
    (a, b) => Number(a.resolved) - Number(b.resolved) || a.createdAt.localeCompare(b.createdAt)
  )
  const doneCount = followUpItems.filter((f) => f.resolved).length

  return (
    <div className="np-grid2">
      {patient.teachingSummary?.trim() && (
        <section className="np-card np-fade pc-wide" style={{ animationDelay: '.1s' }}>
          <div className="np-head">
            <h2>جمع‌بندی بیمار و نکات آموزشی</h2>
            <button type="button" className="link-button" onClick={() => setSummaryOpen((o) => !o)}>
              {summaryOpen ? 'بستن' : 'نمایش'}
            </button>
          </div>
          {summaryOpen && <MarkdownSection text={patient.teachingSummary} sectionKey={`patient-summary-${patientId}`} />}
        </section>
      )}

      {checklist.length > 0 && (
        <section className="np-card np-fade pc-wide" style={{ animationDelay: '.12s' }} dir="rtl">
          <div className="np-head">
            <h2>کارهای لازم</h2>
            <span className="np-small">
              <CountUp value={doneCount} /> از <CountUp value={checklist.length} /> انجام شد
            </span>
          </div>
          <div style={{ marginBottom: 10 }}>
            <SpringBar percent={checklist.length ? (doneCount / checklist.length) * 100 : 0} height={6} />
          </div>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
            {checklist.map((item) => (
              <motion.li key={item.id} layout transition={{ type: 'spring', stiffness: 420, damping: 36 }}>
                <label
                  style={{
                    display: 'flex',
                    gap: 12,
                    alignItems: 'flex-start',
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: item.resolved ? '#E9F7EF' : '#F4F6FA',
                    cursor: 'pointer',
                    transition: 'background-color .35s',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={item.resolved}
                    onChange={() => void toggleFollowUp(item)}
                    style={{ width: 22, height: 22, marginTop: 2, flexShrink: 0, accentColor: 'var(--color-success)' }}
                  />
                  <span style={{ display: 'grid', gap: 2 }}>
                    <span
                      dir="auto"
                      style={{
                        fontWeight: 600,
                        textDecoration: item.resolved ? 'line-through' : undefined,
                        color: item.resolved ? 'var(--color-ink-muted)' : undefined,
                        transition: 'color .3s',
                      }}
                    >
                      {item.description}
                    </span>
                    {item.notes && (
                      <span className="np-small" dir="auto">
                        {item.notes}
                      </span>
                    )}
                    {item.resolved && item.resolvedDate && (
                      <span className="np-small">✓ {toShamsi(item.resolvedDate)}</span>
                    )}
                  </span>
                </label>
              </motion.li>
            ))}
          </ul>
        </section>
      )}

      <section className="np-card np-fade" style={{ animationDelay: '.14s' }}>
        <h2>Alerts &amp; follow-ups</h2>
        {alerts.length === 0 ? (
          <div className="pc-topicr" style={{ borderStyle: 'solid', background: '#E9F7EF', borderColor: '#B6E2C7', color: 'var(--color-success)', cursor: 'default' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="5" y="4" width="14" height="18" rx="2" />
              <path d="M9 2h6v4H9zM9 14l2 2 4-4" />
            </svg>
            <span style={{ fontSize: 14, fontWeight: 600 }}>Nothing needs attention right now.</span>
          </div>
        ) : (
          <div className="np-stack" style={{ gap: 8 }}>
            {alerts.map((a) => {
              const expanded = expandedAlertIds.has(a.id)
              return (
                <div key={a.id} className={`pc-alert ${ALERT_TINT[a.severity]}`}>
                  <AlertIcon />
                  <div className="pc-alert-body">
                    <span className={expanded ? 'pc-alert-text expanded' : 'pc-alert-text'}>{a.text}</span>
                    {a.text.length > ALERT_CLAMP_THRESHOLD && (
                      <button type="button" className="pc-alert-more" onClick={() => toggleAlertExpanded(a.id)}>
                        {expanded ? 'Less' : 'More'}
                      </button>
                    )}
                  </div>
                  {onNavigate && (
                    <button type="button" className="link-button" onClick={() => onNavigate(a.tab)}>
                      Open
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </section>

      <section className="np-card np-fade" style={{ animationDelay: '.18s' }}>
        <h2>Diagnosis</h2>
        <div className="pc-dx">
          <div>
            <span>DIAGNOSIS</span>
            <b>{patient.diagnosis || '—'}</b>
          </div>
          <div>
            <span>UNDERLYING DISEASE</span>
            {patient.underlyingDisease && !isUnderlyingDiseaseDuplicate(patient.diagnosis, patient.underlyingDisease) ? (
              <b>{patient.underlyingDisease}</b>
            ) : (
              <>
                <b style={{ color: '#A3AEBF' }}>—</b>
                {onNavigate && (
                  <button type="button" className="pc-linkb" onClick={() => onNavigate('assessment')}>
                    {patient.underlyingDisease ? 'Edit' : 'Set underlying disease'}
                  </button>
                )}
              </>
            )}
          </div>
          <div>
            <span>STATUS</span>
            <b style={!patient.dialysisStatus && !patient.transplantStatus ? { color: '#A3AEBF' } : undefined}>
              {[patient.dialysisStatus, patient.transplantStatus].filter(Boolean).join(' · ') || '—'}
            </b>
            {onNavigate && (
              <button type="button" className="pc-linkb" onClick={() => onNavigate('assessment')}>
                Set status
              </button>
            )}
          </div>
          <div>
            <span>BASELINE CR / EGFR</span>
            <b style={patient.baselineCr == null && patient.baselineEGFR == null ? { color: '#A3AEBF' } : undefined}>
              {[patient.baselineCr, patient.baselineEGFR].filter((v) => v != null).join(' / ') || '—'}
            </b>
            {onNavigate && (
              <button type="button" className="pc-linkb" onClick={() => onNavigate('assessment')}>
                Set baseline
              </button>
            )}
          </div>
        </div>
      </section>

      <Suspense fallback={null}>
        <KidneyFunctionTrend labEntries={labEntries} patient={patient} />
      </Suspense>

      {emptySections.length > 0 && (
        <section className="np-card np-fade pc-wide" style={{ animationDelay: '.26s' }}>
          <div className="np-head">
            <h2>Add to this chart</h2>
            <span className="np-small">Nothing recorded yet in these sections</span>
          </div>
          <div className="pc-qa">
            {emptySections.map((s) => {
              const SIcon = s.icon
              return (
                <button key={s.key} type="button" className="pc-qai" onClick={() => onNavigate?.(s.tab)}>
                  <span className="np-ic">
                    <SIcon />
                  </span>
                  <span>
                    {s.label}
                    <span className="np-small">{s.emptyText}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {latestLabPerTest.length > 0 && (
        <section className="np-card np-fade" style={{ animationDelay: '.3s' }}>
          <div className="np-head">
            <h2>Recent labs</h2>
            <span className="np-small">Latest value per test</span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Test</th>
                  <th>Value</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {latestLabPerTest.map((e) => {
                  if (e.valueText) {
                    return (
                      <tr key={e.id}>
                        <td>{e.test}</td>
                        <td>{e.valueText}</td>
                        <td>{toShamsi(e.date)}</td>
                      </tr>
                    )
                  }
                  const unit = e.unit || getLabReferenceRange(e.test, ageYears)?.unit || LAB_UNIT_FALLBACK[e.test] || ''
                  const flag = e.value != null ? flagLabValue(e.test, e.value, ageYears, settings, patient.baselineCr) : null
                  return (
                    <tr key={e.id}>
                      <td>{e.test}</td>
                      <td>
                        {e.value ?? '—'} {unit}
                        {flag && (
                          <span className={`pc-lab-flag ${flag.direction}`}>
                            {flag.direction === 'low' ? '↓' : '↑'}
                          </span>
                        )}
                      </td>
                      <td>{toShamsi(e.date)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {recentNotes.length > 0 && (
        <section className="np-card np-fade" style={{ animationDelay: '.3s' }}>
          <h2>Recent progress notes</h2>
          <ul className="note-timeline">
            {recentNotes.map((n) => (
              <li key={n.id}>
                <div className="note-header">
                  <strong>{toShamsi(n.date)}</strong>
                  <span>{[n.weight != null ? `${n.weight} kg` : null, n.bp, n.uo].filter(Boolean).join(' · ')}</span>
                </div>
                <dl className="soap-grid">
                  <dt>A</dt>
                  <dd>{n.A || '—'}</dd>
                  <dt>P</dt>
                  <dd>{n.P || '—'}</dd>
                </dl>
              </li>
            ))}
          </ul>
        </section>
      )}

      {activeMeds.length > 0 && (
        <section className="np-card np-fade" style={{ animationDelay: '.3s' }}>
          <h2>Active medications</h2>
          <ul className="study-link-list">
            {activeMeds.map((m) => (
              <li key={m.id}>
                {m.name} {[m.dose, m.freq].filter(Boolean).join(' · ')}
              </li>
            ))}
          </ul>
        </section>
      )}

      {imagingEntries.length > 0 && (
        <section className="np-card np-fade" style={{ animationDelay: '.3s' }}>
          <h2>Imaging</h2>
          <ul className="study-link-list">
            {imagingEntries.map((img) => (
              <li key={img.id}>
                <div>
                  <strong>{img.category || 'Imaging'}</strong>
                  <span className="patient-meta"> {img.date ? toShamsi(img.date) : ''}</span>
                  {img.date && img.date < (admissionIso(patient.doa) ?? '') && <span className="patient-meta"> (prior to this admission)</span>}
                  {img.impression && <p className="patient-meta">{img.impression}</p>}
                </div>
                {imagingUrls[img.id] && img.storagePath && !isImagePath(img.storagePath) && (
                  <a href={imagingUrls[img.id]} target="_blank" rel="noreferrer" className="study-link">
                    Open
                  </a>
                )}
                {imagingUrls[img.id] && img.storagePath && isImagePath(img.storagePath) && (
                  <a href={imagingUrls[img.id]} target="_blank" rel="noreferrer" style={{ flexBasis: '100%' }}>
                    <img
                      src={imagingUrls[img.id]}
                      alt={img.category ?? 'Imaging'}
                      loading="lazy"
                      style={{ display: 'block', width: '100%', maxHeight: 320, objectFit: 'contain', borderRadius: 12, background: '#000', marginTop: 8 }}
                    />
                  </a>
                )}
                {!img.storagePath && onNavigate && (
                  <button type="button" className="link-button" onClick={() => onNavigate('imaging')}>
                    + عکس
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {documents.length > 0 && (
        <section className="np-card np-fade" style={{ animationDelay: '.3s' }}>
          <h2>Documents &amp; photos</h2>
          <ul className="document-grid">
            {documents.map((doc) => (
              <li key={doc.id} className="document-card">
                <div className="document-card-preview">
                  {documentUrls[doc.id] ? (
                    isImagePath(doc.storagePath) ? (
                      <a href={documentUrls[doc.id]} target="_blank" rel="noreferrer">
                        <img src={documentUrls[doc.id]} alt={doc.filename ?? 'Document'} />
                      </a>
                    ) : (
                      <a href={documentUrls[doc.id]} target="_blank" rel="noreferrer" className="document-card-pdf">
                        Open PDF
                      </a>
                    )
                  ) : (
                    <span className="empty-state">Loading…</span>
                  )}
                </div>
                <span className="patient-meta">{toShamsi(doc.createdAt.slice(0, 10))}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <LinkedTopicsWidget patientId={patientId} />

      <AdmissionsCard patient={patient} />

      <section className="np-card np-fade" style={{ animationDelay: '.34s' }}>
        <h2>Upcoming reminders</h2>
        {upcomingReminders.length === 0 ? (
          <>
            <span className="np-small">No pending reminders.</span>
            <button type="button" className="pc-topicr" onClick={() => onNavigate?.('reminders')}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="5" width="18" height="16" rx="2" />
                <path d="M3 10h18M8 3v4M16 3v4" />
              </svg>
              Add reminder
            </button>
          </>
        ) : (
          <ul className="study-link-list">
            {upcomingReminders.map((r) => (
              <li key={r.id}>
                {r.title} — {toShamsi(r.eventDate)}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
