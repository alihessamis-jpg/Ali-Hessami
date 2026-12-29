import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { deleteAttendingConsult, getAttendingConsult, saveConsult, setConsultConversation } from '../lib/api/attendingConsults'
import { getPatient, listPatients } from '../lib/api/patients'
import { listLabEntries } from '../lib/api/labs'
import { latestLabs } from '../lib/handoff'
import { consultCaseText, consultIdentifiers, consultStage, CONSULT_ANALYSIS_PROMPT, STAGE_LABEL } from '../lib/consults'
import { formatAge } from '../lib/patientAge'
import { localIsoDate } from '../lib/dailyVerse'
import { describeError } from '../lib/debugError'
import { useAssistant } from '../components/assistant/AssistantProvider'
import { AutoTextarea } from '../components/AutoTextarea'
import type { AttendingConsult, AttendingConsultDraft, LabEntry, Patient } from '../types/domain'
import { NephronLoader } from '../components/NephronLoader'
import { MarkdownSection } from '../components/MarkdownSection'
import { ConsultReport } from '../components/report/ConsultReport'
import { useBreadcrumbTitle } from '../components/Breadcrumbs'

// One consult (/consults/:id, or /consults/new[?patientId=]): the case, your
// opinion, the attending's opinion and the outcome; then a side-by-side
// comparison and an analysis against the Nephron library by the assistant.

type Field = keyof AttendingConsultDraft

const emptyDraft = (): AttendingConsultDraft => ({
  consultDate: localIsoDate(new Date()),
  setting: 'inpatient',
  patientId: null,
})

function TextField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string
  value: string | null | undefined
  onChange: (v: string) => void
  placeholder?: string
}) {
  return (
    <label className="cn-field">
      <span>{label}</span>
      <AutoTextarea dir="auto" value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

function LineField({ label, value, onChange, placeholder, type = 'text' }: { label: string; value: string | null | undefined; onChange: (v: string) => void; placeholder?: string; type?: string }) {
  return (
    <label className="cn-field cn-line">
      <span>{label}</span>
      <input dir="auto" type={type} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

export function ConsultPage() {
  const { id: routeId } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { open: openAssistant } = useAssistant()
  const isNew = !routeId || routeId === 'new'
  const [id, setId] = useState<string | null>(isNew ? null : routeId!)
  const [draft, setDraft] = useState<AttendingConsultDraft | null>(isNew ? emptyDraft() : null)
  const [saved, setSaved] = useState<AttendingConsult | null>(null)
  useBreadcrumbTitle(saved?.chiefComplaint || saved?.diagnosisFinal || null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [patients, setPatients] = useState<Patient[]>([])
  const [filling, setFilling] = useState(false)
  // saved consults open as a report; new ones (and «ویرایش») open the form
  const [view, setView] = useState<'report' | 'edit'>(isNew ? 'edit' : 'report')
  const [linkedLabs, setLinkedLabs] = useState<LabEntry[]>([])

  useEffect(() => {
    if (isNew) return
    let alive = true
    getAttendingConsult(routeId!)
      .then((c) => {
        if (!alive) return
        setSaved(c)
        const { id: _drop, ...rest } = c
        void _drop
        setDraft(rest)
      })
      .catch((err) => alive && setError(describeError(err)))
    return () => {
      alive = false
    }
  }, [isNew, routeId])

  useEffect(() => {
    listPatients()
      .then((ps) => setPatients(ps.filter((p) => p.careStatus !== 'expired')))
      .catch(() => setPatients([]))
  }, [])

  const linkedId = draft?.patientId ?? null
  useEffect(() => {
    if (!linkedId) {
      setLinkedLabs([])
      return
    }
    let alive = true
    listLabEntries(linkedId)
      .then((l) => alive && setLinkedLabs(l))
      .catch(() => alive && setLinkedLabs([]))
    return () => {
      alive = false
    }
  }, [linkedId])

  // /consults/new?patientId=… : start linked to that chart
  const presetPatient = params.get('patientId')
  useEffect(() => {
    if (isNew && presetPatient) void fillFromChart(presetPatient)
  }, [isNew, presetPatient])

  function set(field: Field, value: string | null) {
    setDraft((d) => (d ? { ...d, [field]: value } : d))
    setDirty(true)
  }

  async function fillFromChart(patientId: string) {
    setFilling(true)
    setError(null)
    try {
      const [p, labs] = await Promise.all([getPatient(patientId), listLabEntries(patientId).catch(() => [])])
      const labLine = latestLabs(labs)
        .map((l) => `${l.short} ${l.value}${l.unit ? ` ${l.unit}` : ''}`)
        .join(' · ')
      setDraft((d) => {
        if (!d) return d
        const keep = (cur: string | null | undefined, next: string | null | undefined) => (cur && cur.trim() ? cur : next ?? null)
        return {
          ...d,
          patientId: p.id,
          patientName: keep(d.patientName, p.name),
          fileNo: keep(d.fileNo, p.code),
          patientAge: keep(d.patientAge, formatAge(p.age)),
          patientSex: keep(d.patientSex, p.sex),
          chiefComplaint: keep(d.chiefComplaint, p.chiefComplaint),
          historySummary: keep(d.historySummary, [p.diagnosis && `Dx: ${p.diagnosis}`, p.hpi].filter(Boolean).join('\n') || null),
          labsSummary: keep(d.labsSummary, labLine || null),
        }
      })
      setDirty(true)
    } catch (err) {
      setError(describeError(err))
    } finally {
      setFilling(false)
    }
  }

  async function save(): Promise<AttendingConsult | null> {
    if (!draft) return null
    setSaving(true)
    setError(null)
    try {
      const c = await saveConsult(id, draft)
      setSaved(c)
      setDirty(false)
      if (!id) {
        setId(c.id)
        navigate(`/consults/${c.id}`, { replace: true })
      }
      return c
    } catch (err) {
      setError(describeError(err))
      return null
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (!id || !window.confirm('این مشاوره حذف شود؟')) return
    try {
      await deleteAttendingConsult(id)
      navigate('/consults')
    } catch (err) {
      setError(describeError(err))
    }
  }

  async function analyze(fresh: boolean) {
    const c = dirty || !saved ? await save() : saved
    if (!c) return
    const conversationId = fresh ? null : c.aiConversationId ?? null
    openAssistant({
      mode: 'patient',
      patientId: c.patientId ?? null,
      conversationId,
      presetCase: conversationId ? null : consultCaseText(c),
      identifiers: consultIdentifiers(c),
      // isolate the English parts so «9 y» doesn't get reordered inside the Persian label
      label: `مشاوره · ${[c.patientAge, c.ward].filter(Boolean).map((x) => `\u2068${x}\u2069`).join(' · ') || c.consultDate}`,
      prompt: conversationId ? null : CONSULT_ANALYSIS_PROMPT,
      // not sent automatically: the de-identified case is shown in the assistant for review first
      autoSend: false,
      onConversation: (convId) => {
        setSaved((s) => (s ? { ...s, aiConversationId: convId } : s))
        void setConsultConversation(c.id, convId).catch(() => undefined)
      },
    })
  }

  const stage = useMemo(() => (draft ? consultStage({ id: id ?? 'new', ...draft }) : 'draft'), [draft, id])

  if (error && !draft) {
    return (
      <div className="np-page cn-page">
        <p className="form-error">{error}</p>
        <Link to="/consults">← Consults</Link>
      </div>
    )
  }
  if (!draft) {
    return (
      <div className="np-page cn-page">
        <NephronLoader compact />
      </div>
    )
  }

  const linked = draft.patientId ? patients.find((p) => p.id === draft.patientId) : null
  const canCompare = stage !== 'draft'

  if (view === 'report' && id) {
    return (
      <div className="np-page cn-page">
        <header className="cn-top">
          <div>
            <Link to="/consults" className="cn-back">
              ← Consults
            </Link>
          </div>
          <span className={`cn-stage ${stage}`}>{STAGE_LABEL[stage]}</span>
        </header>
        {error && <p className="form-error">{error}</p>}
        <ConsultReport consult={draft} linkedLabs={linkedLabs} onEdit={() => setView('edit')} />
        {linked && (
          <Link to={`/patients/${linked.id}`} className="cn-chart">
            Open chart
          </Link>
        )}
      </div>
    )
  }

  return (
    <div className="np-page cn-page">
      <header className="cn-top">
        <div>
          <Link to="/consults" className="cn-back">
            ← Consults
          </Link>
          <h1>{isNew && !id ? 'New consult' : 'Consult'}</h1>
        </div>
        <div className="cn-top-r">
          {id && (
            <button type="button" className="np-btn sm ghost" onClick={() => setView('report')} disabled={dirty}>
              نمای گزارش
            </button>
          )}
          <span className={`cn-stage ${stage}`}>{STAGE_LABEL[stage]}</span>
        </div>
      </header>

      {error && <p className="form-error">{error}</p>}

      <section className="cn-card">
        <h2>Patient</h2>
        <div className="cn-link">
          <label className="cn-field cn-line">
            <span>Patient chart (optional)</span>
            <select
              value={draft.patientId ?? ''}
              onChange={(e) => {
                const v = e.target.value
                if (v) void fillFromChart(v)
                else set('patientId', null)
              }}
            >
              <option value="">— Not in my patient list —</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.bed ? ` · Bed ${p.bed}` : ''}
                </option>
              ))}
            </select>
          </label>
          {filling && <span className="np-small">Filling from chart…</span>}
          {linked && (
            <Link to={`/patients/${linked.id}`} className="cn-chart">
              Open chart
            </Link>
          )}
        </div>
        <div className="cn-grid">
          <LineField label="Name" value={draft.patientName} onChange={(v) => set('patientName', v)} />
          <LineField label="File no." value={draft.fileNo} onChange={(v) => set('fileNo', v)} />
          <LineField label="Age" value={draft.patientAge} onChange={(v) => set('patientAge', v)} placeholder="e.g. 6 y" />
          <LineField label="Sex" value={draft.patientSex} onChange={(v) => set('patientSex', v)} placeholder="M / F" />
          <LineField label="Ward" value={draft.ward} onChange={(v) => set('ward', v)} placeholder="e.g. PICU" />
          <LineField label="Date" type="date" value={draft.consultDate} onChange={(v) => v && set('consultDate', v)} />
        </div>
        <p className="cn-privacy fa">🔒 نام و شماره پرونده برای تحلیل هوش مصنوعی فرستاده نمی‌شوند.</p>
      </section>

      <section className="cn-card">
        <h2>Consult</h2>
        <TextField label="Consult question" value={draft.consultQuestion} onChange={(v) => set('consultQuestion', v)} placeholder="What the team is asking" />
        <TextField label="Chief complaint" value={draft.chiefComplaint} onChange={(v) => set('chiefComplaint', v)} />
        <TextField label="History" value={draft.historySummary} onChange={(v) => set('historySummary', v)} />
        <TextField label="Exam" value={draft.examSummary} onChange={(v) => set('examSummary', v)} />
        <TextField label="Labs / imaging" value={draft.labsSummary} onChange={(v) => set('labsSummary', v)} />
      </section>

      <section className="cn-card cn-mine">
        <h2>My opinion</h2>
        <TextField label="Assessment / differential" value={draft.yourAssessment} onChange={(v) => set('yourAssessment', v)} />
        <TextField label="Plan (work-up / management)" value={draft.yourPlan} onChange={(v) => set('yourPlan', v)} />
      </section>

      <section className="cn-card cn-theirs">
        <h2>Attending's opinion</h2>
        <LineField label="Attending" value={draft.attendingName} onChange={(v) => set('attendingName', v)} />
        <TextField label="Assessment / differential" value={draft.attendingApproach} onChange={(v) => set('attendingApproach', v)} />
        <TextField label="Plan (work-up / management)" value={draft.attendingPlan} onChange={(v) => set('attendingPlan', v)} />
      </section>

      <section className="cn-card">
        <h2>Outcome</h2>
        <TextField label="Final diagnosis" value={draft.diagnosisFinal} onChange={(v) => set('diagnosisFinal', v)} />
        <TextField label="Notes / what I learned" value={draft.notes} onChange={(v) => set('notes', v)} />
      </section>

      {canCompare && (
        <section className="cn-card cn-compare">
          <h2>Compare</h2>
          {(
            [
              ['Assessment', draft.yourAssessment, draft.attendingApproach],
              ['Plan', draft.yourPlan, draft.attendingPlan],
            ] as const
          ).map(([title, mine, theirs]) => (
            <div key={title} className="cn-cmp-row">
              <h3>{title}</h3>
              <div className="cn-cmp-cols">
                <div className="cn-cmp mine">
                  <b>Me</b>
                  {mine?.trim() ? (
                    <div dir="auto"><MarkdownSection text={mine} sectionKey={`cmp-${title}-mine`} /></div>
                  ) : (
                    <p>—</p>
                  )}
                </div>
                <div className="cn-cmp theirs">
                  <b>Attending</b>
                  {theirs?.trim() ? (
                    <div dir="auto"><MarkdownSection text={theirs} sectionKey={`cmp-${title}-theirs`} /></div>
                  ) : (
                    <p>—</p>
                  )}
                </div>
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="cn-card cn-ai">
        <h2>Analysis with references</h2>
        <p className="np-small fa">
          دستیار نظر شما و استاد را با منابع Nephron مقایسه می‌کند و هر نکته را با ارجاع [S#] به فصل‌ها و داروها وصل می‌کند. قبل از ارسال، متن کیس را در پنجره‌ی دستیار می‌بینید.
        </p>
        <div className="cn-ai-actions">
          {saved?.aiConversationId ? (
            <>
              <button type="button" className="np-btn sm" onClick={() => void analyze(false)}>
                Open analysis
              </button>
              <button type="button" className="np-btn sm ghost" onClick={() => void analyze(true)} disabled={!canCompare}>
                Analyze again
              </button>
            </>
          ) : (
            <button type="button" className="np-btn sm" onClick={() => void analyze(true)} disabled={!canCompare || saving}>
              Analyze with references
            </button>
          )}
        </div>
        {!canCompare && <p className="np-small fa">اول «My opinion» را بنویسید.</p>}
      </section>

      <div className="cn-bar">
        {id && (
          <button type="button" className="np-btn sm ghost cn-del" onClick={() => void remove()}>
            Delete
          </button>
        )}
        <span className="np-small">{saving ? 'Saving…' : dirty ? 'Unsaved changes' : saved ? 'Saved' : ''}</span>
        <button type="button" className="np-btn sm" onClick={() => void save()} disabled={saving || (!dirty && !!saved)}>
          Save
        </button>
      </div>
    </div>
  )
}
