import { useEffect, useLayoutEffect, useMemo, useRef, useState, type TextareaHTMLAttributes } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getPatient } from '../lib/api/patients'
import { listLabEntries } from '../lib/api/labs'
import { listMedications } from '../lib/api/medications'
import { listRemindersForPatient } from '../lib/api/reminders'
import { listFollowUpItems } from '../lib/api/followUps'
import { listProgressNotes } from '../lib/api/notes'
import { buildDischargeSummary, labLine, lengthOfStay, noteCourseLine, type DischargeInput } from '../lib/dischargeSummary'
import { localIsoDate } from '../lib/dailyVerse'
import { formatAge } from '../lib/patientAge'
import { toShamsi } from '../lib/shamsi'
import { describeError } from '../lib/debugError'

// Discharge summary (/patients/:id/discharge): a draft built from the chart,
// every section editable, printed on one page. Edits are kept on this device
// (per patient and admission) until "Rebuild from chart" is pressed.

type SectionKey = 'diagnosis' | 'presentation' | 'course' | 'labs' | 'meds' | 'followUp' | 'instructions'

const SECTIONS: { key: SectionKey; title: string; placeholder: string }[] = [
  { key: 'diagnosis', title: 'Diagnosis', placeholder: 'Discharge diagnosis' },
  { key: 'presentation', title: 'Presentation', placeholder: 'Reason for admission' },
  { key: 'course', title: 'Hospital course', placeholder: 'Summary of the admission — or add the progress notes below' },
  { key: 'labs', title: 'Key labs', placeholder: 'No labs recorded in this admission' },
  { key: 'meds', title: 'Discharge medications', placeholder: 'No active medications' },
  { key: 'followUp', title: 'Follow-up', placeholder: 'Clinic visit, repeat labs, pending results' },
  { key: 'instructions', title: 'Instructions / notes', placeholder: 'Diet, warning signs, other notes (optional)' },
]

type Draft = Record<SectionKey, string> & { dischargeDate: string }

const draftKey = (patientId: string, doa: string | null | undefined) => `nephron:discharge:${patientId}:${doa ?? 'none'}`

function loadDraft(key: string): Draft | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as Draft) : null
  } catch {
    return null
  }
}

function saveDraft(key: string, draft: Draft) {
  try {
    localStorage.setItem(key, JSON.stringify(draft))
  } catch {
    // storage full / private mode: the page still works, edits just aren't kept
  }
}

const fmt = (iso: string) => toShamsi(iso)

function fromChart(input: DischargeInput, dischargeDate: string): Draft {
  const s = buildDischargeSummary(input, dischargeDate)
  const p = input.patient
  const labs = s.labs.map((l) => labLine(l, fmt))
  if (s.egfr) labs.push(`eGFR (bedside Schwartz, height ${s.egfr.heightCm} cm) ${s.egfr.first} → ${s.egfr.last} mL/min/1.73m²`)
  return {
    dischargeDate,
    diagnosis: [p.diagnosis, p.underlyingDisease ? `Underlying: ${p.underlyingDisease}` : null].filter(Boolean).join('\n'),
    presentation: (p.chiefComplaint ?? '').trim(),
    course: '',
    labs: labs.join('\n'),
    meds: s.meds.join('\n'),
    followUp: s.followUp.map((line) => line.replace(/\d{4}-\d{2}-\d{2}/g, (d) => fmt(d))).join('\n'),
    instructions: '',
  }
}

/** Grows with its text (wrapped lines included), so nothing is hidden behind a scrollbar. */
function AutoTextarea(props: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      el.style.height = 'auto'
      el.style.height = `${el.scrollHeight + 2}px`
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [props.value])
  return <textarea ref={ref} rows={2} {...props} />
}

export function DischargeSummaryPage() {
  const { id } = useParams<{ id: string }>()
  const [input, setInput] = useState<DischargeInput | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!id) return
    let alive = true
    Promise.all([
      getPatient(id),
      listLabEntries(id),
      listMedications(id),
      listRemindersForPatient(id).catch(() => []),
      listFollowUpItems(id).catch(() => []),
      listProgressNotes(id).catch(() => []),
    ])
      .then(([patient, labs, meds, reminders, followUps, notes]) => {
        if (!alive) return
        const data = { patient, labs, meds, reminders, followUps, notes }
        setInput(data)
        setDraft(loadDraft(draftKey(patient.id, patient.doa)) ?? fromChart(data, localIsoDate(new Date())))
      })
      .catch((err) => alive && setError(describeError(err)))
    return () => {
      alive = false
    }
  }, [id])

  useEffect(() => {
    document.documentElement.classList.add('discharge-open')
    return () => document.documentElement.classList.remove('discharge-open')
  }, [])

  const key = input ? draftKey(input.patient.id, input.patient.doa) : null

  function update(patch: Partial<Draft>) {
    setDraft((prev) => {
      if (!prev) return prev
      const next = { ...prev, ...patch }
      if (key) saveDraft(key, next)
      return next
    })
  }

  function rebuild() {
    if (!input || !draft) return
    if (!window.confirm('همهٔ ویرایش‌ها پاک شود و خلاصه دوباره از پرونده ساخته شود؟')) return
    const fresh = fromChart(input, draft.dischargeDate)
    if (key) localStorage.removeItem(key)
    setDraft(fresh)
  }

  const noteLines = useMemo(() => {
    if (!input || !draft) return []
    return buildDischargeSummary(input, draft.dischargeDate)
      .notes.map((n) => noteCourseLine(n, fmt))
      .filter((l): l is string => !!l)
  }, [input, draft])

  // notes not yet in the hospital course (so the button never adds a note twice)
  const newNoteLines = draft ? noteLines.filter((l) => !draft.course.includes(l)) : []

  function addNotes() {
    if (!draft || newNoteLines.length === 0) return
    const current = draft.course.trim()
    update({ course: (current ? `${current}\n` : '') + newNoteLines.join('\n') })
  }

  if (error) {
    return (
      <div className="np-page ds-page">
        <p className="form-error">{error}</p>
      </div>
    )
  }
  if (!input || !draft) {
    return (
      <div className="np-page ds-page">
        <p className="np-small">Loading…</p>
      </div>
    )
  }

  const p = input.patient
  const sex = (p.sex ?? '').trim().toLowerCase().startsWith('f') ? 'F' : (p.sex ?? '').trim().toLowerCase().startsWith('m') ? 'M' : null
  const los = lengthOfStay(p.doa, draft.dischargeDate)
  const facts: [string, string | null][] = [
    ['Age / sex', [formatAge(p.age), sex].filter(Boolean).join(' · ') || null],
    ['File', p.code ?? null],
    ['Admitted', p.doa ? fmt(p.doa) : null],
    ['Discharged', fmt(draft.dischargeDate)],
    ['Length of stay', los != null ? `${los} day${los === 1 ? '' : 's'}` : null],
    ['Weight / height', [p.weight != null ? `${p.weight} kg` : null, p.height != null ? `${p.height} cm` : null].filter(Boolean).join(' · ') || null],
  ]

  return (
    <div className="np-page ds-page">
      <header className="ds-top">
        <div>
          <h1>Discharge Summary</h1>
          <Link to={`/patients/${p.id}`} className="ds-name" dir="auto">
            {p.name}
          </Link>
        </div>
        <div className="ds-actions">
          <button type="button" className="np-btn sm ghost" onClick={rebuild}>
            Rebuild from chart
          </button>
          <button type="button" className="np-btn sm" onClick={() => window.print()}>
            Print
          </button>
        </div>
      </header>

      <p className="ds-hint fa">پیش‌نویس از داده‌های پرونده ساخته شده؛ قبل از چاپ بازبینی و ویرایش کنید. ویرایش‌ها روی همین دستگاه ذخیره می‌شوند.</p>

      <section className="ds-card ds-facts">
        <h2 className="ds-print-name" dir="auto">
          {p.name}
        </h2>
        <dl>
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd dir="auto">{value ?? '—'}</dd>
            </div>
          ))}
        </dl>
        <label className="ds-date">
          <span>Discharge date</span>
          <input type="date" value={draft.dischargeDate} max={localIsoDate(new Date())} onChange={(e) => e.target.value && update({ dischargeDate: e.target.value })} />
        </label>
      </section>

      {SECTIONS.map((s) => (
        <section key={s.key} className={`ds-card ds-sec${draft[s.key].trim() ? '' : ' ds-empty'}`}>
          <div className="ds-sec-head">
            <h3>{s.title}</h3>
            {s.key === 'course' && newNoteLines.length > 0 && (
              <button type="button" className="ds-add" onClick={addNotes}>
                + Progress notes ({newNoteLines.length})
              </button>
            )}
          </div>
          <AutoTextarea
            dir="auto"
            value={draft[s.key]}
            placeholder={s.placeholder}
            onChange={(e) => update({ [s.key]: e.target.value } as Partial<Draft>)}
          />
          <div className="ds-print-text" dir="auto">
            {draft[s.key]}
          </div>
        </section>
      ))}
    </div>
  )
}
