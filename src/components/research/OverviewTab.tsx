import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { listResearchRecords, updateResearchProject } from '../../lib/api/research'
import { CASE_REPORT_DESIGN } from '../../lib/caseReport'
import type { ResearchProject } from '../../types/domain'

const FIELDS: Array<{ key: keyof ResearchProject; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'researchQuestion', label: 'Research question' },
  { key: 'objectives', label: 'Objectives' },
  { key: 'studyDesign', label: 'Study design' },
  { key: 'inclusion', label: 'Inclusion criteria' },
  { key: 'exclusion', label: 'Exclusion criteria' },
  { key: 'literature', label: 'Literature' },
  { key: 'progress', label: 'Progress' },
  { key: 'notes', label: 'Notes' },
]

interface Props {
  project: ResearchProject
  onUpdated: (project: ResearchProject) => void
}

export function OverviewTab({ project, onUpdated }: Props) {
  const [form, setForm] = useState(project)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [patientId, setPatientId] = useState<string | null>(null)
  const isCaseReport = project.studyDesign === CASE_REPORT_DESIGN

  useEffect(() => {
    if (!isCaseReport) return
    listResearchRecords(project.id)
      .then((r) => setPatientId(r.find((x) => x.patientId)?.patientId ?? null))
      .catch(() => undefined)
  }, [project.id, isCaseReport])

  // «☐ step» / «☑ step» lines of Progress, ticked with one tap and saved
  const checklist = (form.progress ?? '').split('\n').map((line, i) => ({ i, line })).filter((x) => /^[☐☑]/.test(x.line))
  async function toggleStep(i: number) {
    const lines = (form.progress ?? '').split('\n')
    lines[i] = lines[i].startsWith('☑') ? `☐${lines[i].slice(1)}` : `☑${lines[i].slice(1)}`
    const next = { ...form, progress: lines.join('\n') }
    setForm(next)
    try {
      onUpdated(await updateResearchProject(project.id, { progress: next.progress }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save')
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const updated = await updateResearchProject(project.id, form)
      onUpdated(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="soap-form" onSubmit={(e) => void handleSave(e)}>
      {isCaseReport && patientId && (
        <Link to={`/patients/${patientId}`} className="np-btn ghost sm" style={{ alignSelf: 'flex-start' }}>
          پروندهٔ بیمار ←
        </Link>
      )}
      {checklist.length > 0 && (
        <div className="cr-checklist">
          <b>
            Writing checklist · {checklist.filter((c) => c.line.startsWith('☑')).length}/{checklist.length}
          </b>
          {checklist.map(({ i, line }) => (
            <button key={i} type="button" className={line.startsWith('☑') ? 'cr-step done' : 'cr-step'} onClick={() => void toggleStep(i)}>
              <span aria-hidden="true">{line.startsWith('☑') ? '✓' : ''}</span>
              {line.slice(1).trim()}
            </button>
          ))}
        </div>
      )}
      {FIELDS.map(({ key, label }) => (
        <label key={key}>
          {label}
          <textarea
            value={(form[key] as string) ?? ''}
            onChange={(e) => setForm({ ...form, [key]: e.target.value })}
          />
        </label>
      ))}
      {error && <p className="form-error">{error}</p>}
      <div className="form-actions">
        <button type="submit" disabled={saving}>
          Save
        </button>
      </div>
    </form>
  )
}
