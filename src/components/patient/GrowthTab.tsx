import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { PendingSyncChip, usePendingIds } from '../PendingSync'
import { addGrowthEntry, deleteGrowthEntry, listGrowthEntries } from '../../lib/api/growth'
import { updatePatient } from '../../lib/api/patients'
import {
  ageInMonths,
  ageInYears,
  assessBloodPressure,
  detectGrowthFaltering,
  headCircumferenceForAgePercentile,
  heightForAgePercentile,
  normalizeSex,
  percentileLabel,
  weightForAgePercentile,
  GROWTH_REFERENCE_LABEL,
  type BpAssessment,
  type GrowthReference,
} from '../../lib/growth'
import { useGrowthReference } from '../../lib/growthReferencePref'
import { PaperGrowthCharts } from './PaperGrowthCharts'
import { toShamsi } from '../../lib/shamsi'
import { GrowthChart } from './GrowthChart'
import { BpChart } from './BpChart'
import type { GrowthEntry, Patient } from '../../types/domain'
import { WhoZScoreCard } from '../pedsKb/PatientKb'
import { NephronLoader } from '../NephronLoader'

interface Props {
  patientId: string
  patient: Patient
  onPatientUpdated: (patient: Patient) => void
}

function emptyDraft() {
  return {
    date: new Date().toISOString().slice(0, 10),
    heightCm: '',
    weightKg: '',
    headCircCm: '',
    bpSystolic: '',
    bpDiastolic: '',
  }
}

interface RowComputed {
  ageMonths: number | null
  heightPct: number | null
  weightPct: number | null
  hcPct: number | null
  bp: BpAssessment | null
}

export function GrowthTab({ patientId, patient, onPatientUpdated }: Props) {
  const [entries, setEntries] = useState<GrowthEntry[]>([])
  const pending = usePendingIds()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState(emptyDraft)
  const [submitting, setSubmitting] = useState(false)
  const [growthRef, setGrowthRef] = useGrowthReference()

  useEffect(() => {
    refresh()
  }, [patientId])

  function refresh() {
    setLoading(true)
    listGrowthEntries(patientId)
      .then(setEntries)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load growth entries'))
      .finally(() => setLoading(false))
  }

  const sex = normalizeSex(patient.sex)
  const dob = patient.dob

  async function handleAdd(e: FormEvent) {
    e.preventDefault()
    if (
      draft.heightCm === '' &&
      draft.weightKg === '' &&
      draft.headCircCm === '' &&
      draft.bpSystolic === '' &&
      draft.bpDiastolic === ''
    ) {
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const entry = await addGrowthEntry({
        patientId,
        date: draft.date,
        heightCm: draft.heightCm === '' ? null : Number(draft.heightCm),
        weightKg: draft.weightKg === '' ? null : Number(draft.weightKg),
        headCircCm: draft.headCircCm === '' ? null : Number(draft.headCircCm),
        bpSystolic: draft.bpSystolic === '' ? null : Number(draft.bpSystolic),
        bpDiastolic: draft.bpDiastolic === '' ? null : Number(draft.bpDiastolic),
      })
      setEntries((prev) => [...prev, entry].sort((a, b) => a.date.localeCompare(b.date)))
      if (entry.heightCm != null || entry.weightKg != null) {
        // Keep the patient's own height/weight percentiles (shown and exported
        // with the rest of the record) in step with the newest measurement.
        const ageM = dob ? ageInMonths(dob, entry.date) : null
        const canPct = ageM != null && sex != null && ageM <= 240
        updatePatient(patientId, {
          ...(entry.heightCm != null
            ? { height: entry.heightCm, ...(canPct ? { heightPct: Math.round(heightForAgePercentile(entry.heightCm, ageM, sex, growthRef) * 10) / 10 } : {}) }
            : {}),
          ...(entry.weightKg != null
            ? { weight: entry.weightKg, ...(canPct ? { weightPct: Math.round(weightForAgePercentile(entry.weightKg, ageM, sex, growthRef) * 10) / 10 } : {}) }
            : {}),
        })
          .then(onPatientUpdated)
          .catch(() => undefined)
      }
      setDraft(emptyDraft())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add entry')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteGrowthEntry(id)
      setEntries((prev) => prev.filter((e) => e.id !== id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete')
    }
  }

  const computed = useMemo<Map<string, RowComputed>>(() => {
    const map = new Map<string, RowComputed>()
    if (!dob || !sex) return map
    for (const e of entries) {
      const ageMonths = ageInMonths(dob, e.date)
      const ageYears = ageInYears(dob, e.date)
      if (ageMonths == null || ageYears == null) {
        map.set(e.id, { ageMonths: null, heightPct: null, weightPct: null, hcPct: null, bp: null })
        continue
      }
      const heightPct = e.heightCm != null ? heightForAgePercentile(e.heightCm, ageMonths, sex, growthRef) : null
      const weightPct = e.weightKg != null ? weightForAgePercentile(e.weightKg, ageMonths, sex, growthRef) : null
      const hcPct = e.headCircCm != null ? headCircumferenceForAgePercentile(e.headCircCm, ageMonths, sex, growthRef) : null
      const bp =
        e.bpSystolic != null && e.bpDiastolic != null
          ? assessBloodPressure(e.bpSystolic, e.bpDiastolic, ageYears, sex, heightPct)
          : null
      map.set(e.id, { ageMonths, heightPct, weightPct, hcPct, bp })
    }
    return map
  }, [entries, dob, sex, growthRef])

  const falteringFlags = useMemo(() => {
    if (!dob || !sex) return []
    const points = entries
      .filter((e) => e.weightKg != null)
      .map((e) => ({ date: e.date, weightKg: e.weightKg as number, ageMonths: ageInMonths(dob, e.date) }))
      .filter((p): p is { date: string; weightKg: number; ageMonths: number } => p.ageMonths != null)
    return detectGrowthFaltering(points, sex, growthRef)
  }, [entries, dob, sex, growthRef])

  const latest = entries.length > 0 ? entries[entries.length - 1] : null
  const latestComputed = latest ? computed.get(latest.id) : undefined
  const latestBpFlag = latestComputed?.bp && latestComputed.bp.category !== 'normal' && latestComputed.bp.category !== 'indeterminate'

  const chartPoints = useMemo(() => {
    const height: Array<{ ageMonths: number; value: number; date: string }> = []
    const weight: Array<{ ageMonths: number; value: number; date: string }> = []
    const headCirc: Array<{ ageMonths: number; value: number; date: string }> = []
    if (!dob) return { height, weight, headCirc }
    for (const e of entries) {
      const ageMonths = ageInMonths(dob, e.date)
      if (ageMonths == null) continue
      if (e.heightCm != null) height.push({ ageMonths, value: e.heightCm, date: e.date })
      if (e.weightKg != null) weight.push({ ageMonths, value: e.weightKg, date: e.date })
      if (e.headCircCm != null) headCirc.push({ ageMonths, value: e.headCircCm, date: e.date })
    }
    return { height, weight, headCirc }
  }, [entries, dob])

  const bpChartPoints = useMemo(() => {
    const points: Array<{ ageYears: number; sbp: number; dbp: number; date: string }> = []
    if (!dob) return points
    for (const e of entries) {
      if (e.bpSystolic == null || e.bpDiastolic == null) continue
      const ageYears = ageInYears(dob, e.date)
      if (ageYears == null || ageYears < 1) continue
      points.push({ ageYears, sbp: e.bpSystolic, dbp: e.bpDiastolic, date: e.date })
    }
    return points
  }, [entries, dob])

  const latestHeightPercentile = useMemo(() => {
    for (let i = entries.length - 1; i >= 0; i--) {
      const c = computed.get(entries[i].id)
      if (c?.heightPct != null) return c.heightPct
    }
    return 50
  }, [entries, computed])

  return (
    <div>
      {(!dob || !sex) && (
        <p className="empty-state">
          Add the patient's date of birth and sex in Assessment to calculate growth and blood pressure percentiles.
        </p>
      )}

      <div className="growth-ref" dir="rtl">
        <span>مرجع صدک زیر ۲ سال:</span>
        <div className="np-seg" role="group" aria-label="Growth reference">
          {(['who', 'cdc'] as GrowthReference[]).map((r) => (
            <button key={r} type="button" className={growthRef === r ? 'on' : ''} onClick={() => setGrowthRef(r)}>
              {GROWTH_REFERENCE_LABEL[r]}
            </button>
          ))}
        </div>
        <small>از ۲ سالگی هر دو CDC 2000 هستند.</small>
      </div>

      <WhoZScoreCard patient={patient} entries={entries} />

      {latestComputed && (latestComputed.heightPct != null || latestComputed.weightPct != null || latestComputed.hcPct != null) && (
        <div className="dash-card">
          <div className="dash-card-header">
            <h2 className="dash-card-title">
              Latest percentiles ({toShamsi(latest!.date)}) · {growthRef === 'cdc' ? 'CDC 2000' : 'WHO/CDC'}
            </h2>
          </div>
          <ul className="study-link-list">
            {latestComputed.weightPct != null && (
              <li>Weight-for-age: {percentileLabel(latestComputed.weightPct)}</li>
            )}
            {latestComputed.heightPct != null && (
              <li>Height/length-for-age: {percentileLabel(latestComputed.heightPct)}</li>
            )}
            {latestComputed.hcPct != null && (
              <li>Head circumference-for-age: {percentileLabel(latestComputed.hcPct)}</li>
            )}
          </ul>
        </div>
      )}

      {falteringFlags.map((f) => (
        <div key={f.reason} className="aki-banner aki-banner--warning">
          <strong>Growth faltering watch</strong>
          <span className="patient-meta">{f.message}</span>
        </div>
      ))}

      {latestComputed?.bp && (
        <div className={`aki-banner ${latestBpFlag ? 'aki-banner--warning' : ''}`}>
          <strong>{latestComputed.bp.label}</strong>
          <span className="patient-meta">{latestComputed.bp.note}</span>
        </div>
      )}

      {sex && (chartPoints.weight.length > 0 || chartPoints.height.length > 0 || chartPoints.headCirc.length > 0) && (
        <>
          {chartPoints.weight.length > 0 && (
            <GrowthChart measurement="weight" sex={sex} growthRef={growthRef} unit="kg" title="Weight-for-age" patientPoints={chartPoints.weight} />
          )}
          {chartPoints.height.length > 0 && (
            <GrowthChart measurement="height" sex={sex} growthRef={growthRef} unit="cm" title="Height/length-for-age" patientPoints={chartPoints.height} />
          )}
          {chartPoints.headCirc.length > 0 && (
            <GrowthChart
              measurement="headCirc"
              sex={sex}
              growthRef={growthRef}
              unit="cm"
              title="Head circumference-for-age"
              patientPoints={chartPoints.headCirc}
            />
          )}
        </>
      )}

      <PaperGrowthCharts sex={sex} />

      {sex && bpChartPoints.length > 0 && (
        <BpChart sex={sex} heightPercentile={latestHeightPercentile} patientPoints={bpChartPoints} />
      )}

      <form className="lab-form" onSubmit={(e) => void handleAdd(e)}>
        <input
          type="date"
          value={draft.date}
          onChange={(e) => setDraft({ ...draft, date: e.target.value || new Date().toISOString().slice(0, 10) })}
          required
        />
        <input
          placeholder="Height/length (cm)"
          type="number"
          step="any"
          value={draft.heightCm}
          onChange={(e) => setDraft({ ...draft, heightCm: e.target.value })}
        />
        <input
          placeholder="Weight (kg)"
          type="number"
          step="any"
          value={draft.weightKg}
          onChange={(e) => setDraft({ ...draft, weightKg: e.target.value })}
        />
        <input
          placeholder="Head circumference (cm)"
          type="number"
          step="any"
          value={draft.headCircCm}
          onChange={(e) => setDraft({ ...draft, headCircCm: e.target.value })}
        />
        <input
          placeholder="BP systolic"
          type="number"
          step="any"
          value={draft.bpSystolic}
          onChange={(e) => setDraft({ ...draft, bpSystolic: e.target.value })}
        />
        <input
          placeholder="BP diastolic"
          type="number"
          step="any"
          value={draft.bpDiastolic}
          onChange={(e) => setDraft({ ...draft, bpDiastolic: e.target.value })}
        />
        <button type="submit" disabled={submitting}>
          Add
        </button>
      </form>

      {error && <p className="form-error">{error}</p>}
      {loading ? (
        <NephronLoader compact />
      ) : entries.length === 0 ? (
        <p className="empty-state">No growth measurements recorded yet.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Height</th>
              <th>Weight</th>
              <th>Head circ.</th>
              <th>BP</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {[...entries].reverse().map((e) => {
              const c = computed.get(e.id)
              const bpAbnormal = c?.bp && c.bp.category !== 'normal' && c.bp.category !== 'indeterminate'
              return (
                <tr key={e.id}>
                  <td>
                    {toShamsi(e.date)}
                    {pending.has(e.id) && <PendingSyncChip />}
                  </td>
                  <td className={c?.heightPct != null && (c.heightPct < 3 || c.heightPct > 97) ? 'value-abnormal' : ''}>
                    {e.heightCm != null ? `${e.heightCm} cm` : '—'}
                    {c?.heightPct != null ? ` (${percentileLabel(c.heightPct)})` : ''}
                  </td>
                  <td className={c?.weightPct != null && (c.weightPct < 3 || c.weightPct > 97) ? 'value-abnormal' : ''}>
                    {e.weightKg != null ? `${e.weightKg} kg` : '—'}
                    {c?.weightPct != null ? ` (${percentileLabel(c.weightPct)})` : ''}
                  </td>
                  <td className={c?.hcPct != null && (c.hcPct < 3 || c.hcPct > 97) ? 'value-abnormal' : ''}>
                    {e.headCircCm != null ? `${e.headCircCm} cm` : '—'}
                    {c?.hcPct != null ? ` (${percentileLabel(c.hcPct)})` : ''}
                  </td>
                  <td className={bpAbnormal ? 'value-abnormal' : ''}>
                    {e.bpSystolic != null && e.bpDiastolic != null ? `${e.bpSystolic}/${e.bpDiastolic}` : '—'}
                    {c?.bp && c.bp.category !== 'indeterminate' ? ` (${c.bp.label})` : ''}
                  </td>
                  <td>
                    <button className="link-button" onClick={() => void handleDelete(e.id)}>
                      Delete
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}
