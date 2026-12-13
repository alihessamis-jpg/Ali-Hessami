// Weight, height and eGFR for one patient (latest growth row, latest creatinine),
// used to pre-fill the «پایگاه دانش اطفال» dose tool from the chart.
import { useEffect, useMemo, useState } from 'react'
import { listGrowthEntries } from '../../lib/api/growth'
import { listLabEntries } from '../../lib/api/labs'
import { egfrFor, normSex } from '../../lib/pedsKb'
import { ageAt, isCreatinine, latestHeight, latestWeight } from '../../lib/pedsKbForm'
import type { GrowthEntry, LabEntry, Patient } from '../../types/domain'

export function usePatientKbInputs(patient: Patient) {
  const [growth, setGrowth] = useState<GrowthEntry[]>([])
  const [labs, setLabs] = useState<LabEntry[]>([])
  useEffect(() => {
    let alive = true
    listGrowthEntries(patient.id).then((g) => alive && setGrowth(g)).catch(() => undefined)
    listLabEntries(patient.id).then((l) => alive && setLabs(l)).catch(() => undefined)
    return () => {
      alive = false
    }
  }, [patient.id])
  return useMemo(() => {
    const weight = latestWeight(growth, patient)
    const height = latestHeight(growth, patient)
    const cr = labs.filter((l) => isCreatinine(l.test) && l.value != null).sort((a, b) => b.date.localeCompare(a.date))[0]
    const e = cr ? egfrFor(ageAt(patient, cr.date), normSex(patient.sex), height, cr.value ?? null) : null
    return { weight, height, egfr: e?.ckid ?? null, growth, labs }
  }, [growth, labs, patient])
}

