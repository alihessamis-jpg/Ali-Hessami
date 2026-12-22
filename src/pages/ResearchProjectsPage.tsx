import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { addResearchProject, addResearchRecord, listResearchProjects } from '../lib/api/research'
import { listPatients } from '../lib/api/patients'
import { CASE_REPORT_DESIGN, caseReportDraft } from '../lib/caseReport'
import { localIsoDate } from '../lib/dailyVerse'
import { listLusStudyEnrollments } from '../lib/api/lusStudy'
import { matchesSearch } from '../lib/textFilter'
import { ResearchIcon } from '../components/icons'
import type { Patient, ResearchProject } from '../types/domain'
import { HeroScene } from '../components/hero/HeroScene'
import { NephronLoader } from '../components/NephronLoader'

const STAGES = [
  { label: 'Proposal', detail: 'Question, design, sample size' },
  { label: 'Ethics', detail: 'Approval code and consent forms' },
  { label: 'Data collection', detail: 'Enroll patients and log sessions' },
  { label: 'Analysis', detail: 'Export to Excel / SPSS' },
  { label: 'Writing', detail: 'Manuscript and submission' },
]

export function ResearchProjectsPage() {
  const navigate = useNavigate()
  const [projects, setProjects] = useState<ResearchProject[]>([])
  const [enrolledCount, setEnrolledCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [name, setName] = useState('')
  const [search, setSearch] = useState('')
  const [crOpen, setCrOpen] = useState(false)
  const [crPatients, setCrPatients] = useState<Patient[] | null>(null)
  const [crPatientId, setCrPatientId] = useState('')
  const [crTitle, setCrTitle] = useState('')
  const [crBusy, setCrBusy] = useState(false)

  function openCaseReport() {
    setCrOpen((v) => !v)
    setShowForm(false)
    if (!crPatients)
      listPatients()
        .then((ps) => setCrPatients([...ps].sort((a, b) => a.name.localeCompare(b.name, 'fa'))))
        .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load patients'))
  }

  // a case-report project: shell from the chart + the patient linked as its one record
  async function handleCreateCaseReport(e: FormEvent) {
    e.preventDefault()
    const patient = crPatients?.find((p) => p.id === crPatientId)
    if (!patient) return
    setCrBusy(true)
    try {
      const today = localIsoDate()
      const project = await addResearchProject(caseReportDraft(patient, today, crTitle))
      await addResearchRecord({ projectId: project.id, date: today, values: {}, patientId: patient.id })
      navigate(`/research/${project.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create case report')
    } finally {
      setCrBusy(false)
    }
  }

  useEffect(() => {
    Promise.all([listResearchProjects(), listLusStudyEnrollments()])
      .then(([p, enrollments]) => {
        setProjects(p)
        setEnrolledCount(enrollments.length)
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load projects'))
      .finally(() => setLoading(false))
  }, [])

  const isCaseReport = (p: ResearchProject) => p.studyDesign === CASE_REPORT_DESIGN
  const filtered = useMemo(
    () => projects.filter((p) => matchesSearch([p.name, p.researchQuestion, p.overview, p.studyDesign], search)),
    [projects, search],
  )

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    try {
      const project = await addResearchProject({
        name: name.trim(),
        createdDate: new Date().toISOString().slice(0, 10),
        overview: null,
        researchQuestion: null,
        objectives: null,
        studyDesign: null,
        inclusion: null,
        exclusion: null,
        notes: null,
        literature: null,
        progress: null,
      })
      navigate(`/research/${project.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project')
    }
  }

  return (
    <div className="np-page">
      <button type="button" className="np-backlink" onClick={() => navigate(-1)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
          <path d="m15 6-6 6 6 6" />
        </svg>
        Back
      </button>

      <section className="np-hero np-fade">
        <HeroScene scene="podocyte" page="research" className="hero-scene" />
        <div className="hero-scrim" />
        <div className="np-hrow">
          <div className="np-txt">
            <h1>Research &amp; Thesis Center</h1>
            <p className="np-sub">Track every project from idea to publication.</p>
          </div>
        </div>
      </section>

      <div className="np-toolbar np-fade" style={{ animationDelay: '.08s' }}>
        <div className="np-search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <label className="np-sr" htmlFor="rsc-search">
            Search projects
          </label>
          <input id="rsc-search" placeholder="Search projects" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <button type="button" className="np-btn" onClick={() => setShowForm((v) => !v)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          {showForm ? 'Cancel' : 'New project'}
        </button>
        <button type="button" className="np-btn ghost" onClick={openCaseReport}>
          {crOpen ? 'Cancel' : '＋ Case report'}
        </button>
      </div>

      {crOpen && (
        <form className="np-card np-fade" onSubmit={(e) => void handleCreateCaseReport(e)} dir="rtl">
          <p className="np-sub np-fa" style={{ margin: 0 }}>
            بیمار را انتخاب کن؛ تشخیص و بیماری زمینه‌ای از پرونده برداشته می‌شود و چک‌لیست CARE برای نوشتن ساخته می‌شود.
          </p>
          <div className="np-field">
            <label htmlFor="cr-patient">بیمار</label>
            <select id="cr-patient" value={crPatientId} onChange={(e) => setCrPatientId(e.target.value)} required>
              <option value="">{crPatients ? '— انتخاب بیمار —' : 'در حال بارگذاری…'}</option>
              {(crPatients ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.diagnosis ? ` — ${p.diagnosis.slice(0, 40)}` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="np-field">
            <label htmlFor="cr-title">عنوان (اختیاری)</label>
            <input id="cr-title" dir="auto" value={crTitle} onChange={(e) => setCrTitle(e.target.value)} placeholder="Case report: …" />
          </div>
          <button type="submit" className="np-btn" disabled={!crPatientId || crBusy}>
            {crBusy ? '…' : 'ساخت case report'}
          </button>
        </form>
      )}

      {showForm && (
        <form className="np-card np-fade" onSubmit={(e) => void handleCreate(e)}>
          <div className="np-field">
            <label htmlFor="rsc-name">Project name</label>
            <input id="rsc-name" placeholder="Project name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </div>
          <button type="submit" className="np-btn">
            Create
          </button>
        </form>
      )}

      {error && <p className="form-error">{error}</p>}

      <div className="np-grid2">
        {loading ? (
          <NephronLoader compact />
        ) : filtered.length === 0 ? (
          <section
            className="np-card np-fade"
            style={{ animationDelay: '.14s', alignItems: 'center', textAlign: 'center', padding: '28px 20px' }}
          >
            <svg width="150" height="150" viewBox="0 0 150 150" fill="none" aria-hidden="true">
              <circle cx="75" cy="80" r="62" fill="#EEF4FD" />
              <defs>
                <clipPath id="rsc-flask">
                  <path d="M62 30v30L36 112a8 8 0 0 0 7 12h64a8 8 0 0 0 7-12L88 60V30z" />
                </clipPath>
              </defs>
              <g clipPath="url(#rsc-flask)">
                <g className="rsc-slosh">
                  <path d="M20 92c14-6 28 6 42 0s28-6 42 0 28 6 42 0v60H20z" fill="#7FB2FF" />
                </g>
                <circle cx="66" cy="118" r="4" fill="#fff" className="rsc-bubble" />
                <circle cx="80" cy="120" r="3" fill="#fff" className="rsc-bubble" style={{ animationDelay: '.9s' }} />
                <circle cx="90" cy="116" r="2.5" fill="#fff" className="rsc-bubble" style={{ animationDelay: '1.6s' }} />
              </g>
              <path
                d="M62 30v30L36 112a8 8 0 0 0 7 12h64a8 8 0 0 0 7-12L88 60V30"
                stroke="#12357A"
                strokeWidth={3}
                strokeLinejoin="round"
              />
              <path d="M56 30h38" stroke="#12357A" strokeWidth={3} strokeLinecap="round" />
            </svg>
            <h2 style={{ fontSize: 18 }}>{search ? 'No projects match' : 'No research projects yet'}</h2>
            <span className="np-small" style={{ maxWidth: 340, lineHeight: 1.5 }}>
              Create a project to track it through proposal, ethics, data collection, analysis and writing.
            </span>
            {!search && (
              <button type="button" className="np-btn" style={{ marginTop: 6 }} onClick={() => setShowForm(true)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                New project
              </button>
            )}
          </section>
        ) : (
          <section className="np-card np-fade" style={{ animationDelay: '.14s' }}>
            <div className="np-head-l">
              <h2>Projects</h2>
              <span className="np-small">{filtered.length}</span>
            </div>
            <div className="np-stack" style={{ gap: 10 }}>
              {filtered.map((p) => (
                <Link key={p.id} to={`/research/${p.id}`} className="rsc-link">
                  <span className="np-ic">
                    <ResearchIcon />
                  </span>
                  <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                    <b style={{ fontSize: 14 }}>{p.name}</b>
                    <span className="np-small">
                      {isCaseReport(p)
                        ? `Case report · ${(p.progress ?? '').split('\n').filter((l) => l.startsWith('☑')).length}/${(p.progress ?? '').split('\n').filter((l) => /^[☐☑]/.test(l)).length} CARE`
                        : p.researchQuestion || 'No research question yet'}
                    </span>
                  </span>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#6B7A90" strokeWidth={2} strokeLinecap="round">
                    <path d="m9 6 6 6-6 6" />
                  </svg>
                </Link>
              ))}
            </div>
          </section>
        )}

        <div className="np-stack">
          <Link to="/thesis-form" className="rsc-link np-fade" style={{ animationDelay: '.2s' }}>
            <span className="np-ic" style={{ width: 42, height: 42 }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" />
                <circle cx="16" cy="6" r="2" />
                <circle cx="10" cy="12" r="2" />
                <circle cx="18" cy="18" r="2" />
              </svg>
            </span>
            <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <b style={{ fontSize: 14 }}>Thesis data collection</b>
              <span className="np-small">LUS Volume-Assessment Study · {enrolledCount} enrolled</span>
            </span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#6B7A90" strokeWidth={2} strokeLinecap="round">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </Link>

          <section className="np-card np-fade" style={{ animationDelay: '.26s' }}>
            <h2>Project stages</h2>
            <div className="rsc-steps">
              {STAGES.map((s, i) => (
                <div key={s.label} className="rsc-step">
                  <span className="rsc-dot">{i + 1}</span>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <b style={{ fontSize: 14 }}>{s.label}</b>
                    <span className="np-small">{s.detail}</span>
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
