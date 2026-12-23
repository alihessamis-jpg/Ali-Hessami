import { useMemo, useState } from 'react'
import type { LusStudyEnrollment, LusStudyEnrollmentDraft, LusStudyGroup, Patient } from '../../types/domain'
import type { LusStudySessionWithPatient } from '../../lib/api/lusStudy'
import { ageBand, lusStratum, nextPairLabel, suggestMatchedPairs, type AllocationCandidate } from '../../lib/lusStudy'

// Allocation AFTER the baseline (day-1) measurement: children enrolled
// without a group are paired (baseline post-HD LUS >= 6 / < 6, age band, HD
// sessions per week); a sealed envelope opened by an independent person
// decides which child of the pair goes to Group 2 -- the other goes to
// Group 1. An odd child left over gets its own envelope (simple randomization).

const AGE_BAND_FA = ['زیر ۶ سال', '۶ تا ۱۱ سال', '۱۲ سال و بالاتر']

function today() {
  return new Date().toISOString().slice(0, 10)
}

function ageYearsOf(p: Patient | undefined): number | null {
  if (!p) return null
  if (p.age != null) return p.age
  if (p.dob) {
    const ms = Date.now() - new Date(p.dob).getTime()
    if (Number.isFinite(ms)) return ms / (365.25 * 864e5)
  }
  return null
}

export function LusAllocationPanel({
  enrollments,
  patientsById,
  sessions,
  onUpdate,
}: {
  enrollments: LusStudyEnrollment[]
  patientsById: Map<string, Patient>
  sessions: LusStudySessionWithPatient[]
  onUpdate: (enrollment: LusStudyEnrollment, draft: LusStudyEnrollmentDraft) => Promise<boolean>
}) {
  const active = enrollments.filter((e) => (e.studyStatus ?? 'active') === 'active')
  const pending = active.filter((e) => e.studyGroup == null)
  // allocated before this workflow existed (no allocation date, no pair)
  const legacy = active.filter((e) => e.studyGroup != null && !e.allocationDate && !e.matchedPair)

  const baselineLus = useMemo(() => {
    const m = new Map<string, number>()
    for (const e of active) {
      const own = sessions
        .filter((s) => s.patientId === e.patientId && s.postLusTotal != null)
        .sort((a, b) => (a.studyDay ?? 99) - (b.studyDay ?? 99) || a.sessionDate.localeCompare(b.sessionDate))
      if (own[0]) m.set(e.patientId, own[0].postLusTotal as number)
    }
    return m
  }, [active, sessions])

  const candidates: AllocationCandidate[] = pending.map((e) => ({
    patientId: e.patientId,
    baselinePostLus: baselineLus.get(e.patientId) ?? null,
    ageYears: ageYearsOf(patientsById.get(e.patientId)),
    sessionsPerWeek: e.sessionsPerWeek ?? null,
  }))
  const { pairs, unpaired } = suggestMatchedPairs(candidates)
  const waiting = candidates.filter((c) => c.baselinePostLus == null)
  const byPatient = new Map(pending.map((e) => [e.patientId, e]))
  const usedLabels = enrollments.map((e) => e.matchedPair)

  const [envelope, setEnvelope] = useState<Record<string, string>>({})
  const [choice, setChoice] = useState<Record<string, string>>({}) // pairKey -> patientId sent to Group 2
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const name = (id: string) => patientsById.get(id)?.name ?? '—'

  function draftOf(e: LusStudyEnrollment, patch: Partial<LusStudyEnrollmentDraft>): LusStudyEnrollmentDraft {
    const { id: _id, ...rest } = e
    void _id
    return { ...rest, ...patch }
  }

  async function allocatePair(key: string, a: AllocationCandidate, b: AllocationCandidate) {
    const toG2 = choice[key]
    const env = (envelope[key] ?? '').trim()
    if (!toG2) return
    setBusy(key)
    setMsg(null)
    const label = nextPairLabel(usedLabels)
    const date = today()
    const ok = await Promise.all(
      [a, b].map((c) => {
        const e = byPatient.get(c.patientId)!
        const group: LusStudyGroup = c.patientId === toG2 ? 'group2_lus_guided' : 'group1_standard'
        return onUpdate(
          e,
          draftOf(e, {
            studyGroup: group,
            matchedPair: label,
            stratum: lusStratum(c.baselinePostLus),
            randomizationCode: env || null,
            allocationDate: date,
            allocatedBy: 'Sealed opaque envelope (matched pair)',
          })
        )
      })
    )
    setBusy(null)
    setMsg(ok.every(Boolean) ? `جفت ${label} تخصیص یافت.` : 'ذخیره نشد (اینترنت؟) — دوباره امتحان کن.')
  }

  async function allocateSingle(c: AllocationCandidate, group: LusStudyGroup) {
    const key = `single:${c.patientId}`
    const e = byPatient.get(c.patientId)!
    setBusy(key)
    setMsg(null)
    const ok = await onUpdate(
      e,
      draftOf(e, {
        studyGroup: group,
        stratum: lusStratum(c.baselinePostLus),
        randomizationCode: (envelope[key] ?? '').trim() || null,
        allocationDate: today(),
        allocatedBy: 'Sealed opaque envelope (simple randomization, unpaired)',
      })
    )
    setBusy(null)
    setMsg(ok ? `${name(c.patientId)} تخصیص یافت.` : 'ذخیره نشد (اینترنت؟) — دوباره امتحان کن.')
  }

  async function resetToPending(e: LusStudyEnrollment) {
    setBusy(`reset:${e.id}`)
    const ok = await onUpdate(e, draftOf(e, { studyGroup: null, allocationDate: null }))
    setBusy(null)
    setMsg(ok ? `${name(e.patientId)} به «منتظر تخصیص» برگشت.` : 'ذخیره نشد.')
  }

  const row = (c: AllocationCandidate) => {
    const band = ageBand(c.ageYears)
    return (
      <div className="lusa-person">
        <strong>{name(c.patientId)}</strong>
        <span className="lusa-tags">
          <span className={c.baselinePostLus != null && c.baselinePostLus >= 6 ? 'lusa-tag lusa-tag--hi' : 'lusa-tag'}>
            LUS پایه: <bdi>{c.baselinePostLus ?? '—'}</bdi>
          </span>
          {lusStratum(c.baselinePostLus) && (
            <span className="lusa-tag">
              لایه: <bdi dir="ltr">{lusStratum(c.baselinePostLus)}</bdi>
            </span>
          )}
          <span className="lusa-tag">{band == null ? 'سن نامشخص' : AGE_BAND_FA[band]}</span>
          <span className="lusa-tag">{c.sessionsPerWeek != null ? `${c.sessionsPerWeek} جلسه در هفته` : 'جلسه/هفته ثبت نشده'}</span>
        </span>
      </div>
    )
  }

  return (
    <section className="np-card np-fade lusa" dir="rtl" style={{ animationDelay: '.27s' }}>
      <div className="np-head">
        <h2>تخصیص گروه بعد از سنجش پایه</h2>
        <span className="np-small">جفت همسان ۱:۱ — پاکت مهروموم را فرد مستقل باز می‌کند</span>
      </div>
      {msg && <p className="lusw-saved">{msg}</p>}

      {pending.length === 0 && legacy.length === 0 && (
        <span className="np-small">بیماری منتظر تخصیص نیست.</span>
      )}

      {waiting.length > 0 && (
        <div className="lusa-block">
          <h3>منتظر سنجش پایه</h3>
          <p className="np-small">برای تخصیص، اول سونوی روز ۱ (قبل و بعد از دیالیز) کامل شود.</p>
          <div className="lusa-chips">
            {waiting.map((c) => (
              <span key={c.patientId} className="lusw-badge lusw-badge--warn">
                {name(c.patientId)}
              </span>
            ))}
          </div>
        </div>
      )}

      {pairs.map(([a, b]) => {
        const key = `${a.patientId}|${b.patientId}`
        const chosen = choice[key]
        return (
          <div key={key} className="lusa-block lusa-pair">
            <h3>جفت پیشنهادی</h3>
            {row(a)}
            {row(b)}
            <label className="lusa-env">
              شماره پاکت
              <input
                value={envelope[key] ?? ''}
                onChange={(e) => setEnvelope((p) => ({ ...p, [key]: e.target.value }))}
                placeholder="مثلاً E-07"
              />
            </label>
            <span className="np-small">طبق پاکت، چه کسی به گروه مداخله می‌رود؟</span>
            <div className="lusa-choices">
              {[a, b].map((c) => (
                <button
                  key={c.patientId}
                  type="button"
                  className={`lusq-phase${chosen === c.patientId ? ' lusq-phase--on' : ''}`}
                  onClick={() => setChoice((p) => ({ ...p, [key]: c.patientId }))}
                >
                  {name(c.patientId)} ← مداخله
                </button>
              ))}
            </div>
            {chosen && (
              <p className="np-small">
                مداخله: <b>{name(chosen)}</b> · شاهد: <b>{name(chosen === a.patientId ? b.patientId : a.patientId)}</b>
              </p>
            )}
            <button
              type="button"
              className="np-btn"
              disabled={!chosen || busy === key}
              onClick={() => void allocatePair(key, a, b)}
            >
              {busy === key ? 'در حال ثبت…' : 'ثبت تخصیص این جفت'}
            </button>
          </div>
        )
      })}

      {unpaired.map((c) => {
        const key = `single:${c.patientId}`
        return (
          <div key={key} className="lusa-block">
            <h3>بدون جفت (تعداد فرد) — تصادفی ساده</h3>
            {row(c)}
            <p className="np-small">
              اگر بیمار تازه‌ای در راه است، می‌توانی صبر کنی تا جفتش برسد؛ وگرنه با پاکت جداگانه تخصیص بده.
            </p>
            <label className="lusa-env">
              شماره پاکت
              <input value={envelope[key] ?? ''} onChange={(e) => setEnvelope((p) => ({ ...p, [key]: e.target.value }))} />
            </label>
            <div className="lusa-choices">
              <button type="button" className="lusq-phase" disabled={busy === key} onClick={() => void allocateSingle(c, 'group1_standard')}>
                پاکت: شاهد
              </button>
              <button type="button" className="lusq-phase" disabled={busy === key} onClick={() => void allocateSingle(c, 'group2_lus_guided')}>
                پاکت: مداخله
              </button>
            </div>
          </div>
        )
      })}

      {legacy.length > 0 && (
        <div className="lusa-block">
          <h3>تخصیص‌شده قبل از سنجش پایه</h3>
          <p className="np-small">
            این بیماران پیش از این روند، هنگام ثبت‌نام گروه گرفته‌اند. طبق پروتکل، به «منتظر تخصیص» برگردان تا بعد از سونوی روز ۱
            با جفت همسان تخصیص یابند (جلسات ثبت‌شده‌شان پاک نمی‌شود).
          </p>
          {legacy.map((e) => (
            <div key={e.id} className="lusa-legacy">
              <span>
                {name(e.patientId)} — {e.studyGroup === 'group2_lus_guided' ? 'مداخله' : 'شاهد'}
              </span>
              <button type="button" className="lusq-phase" disabled={busy === `reset:${e.id}`} onClick={() => void resetToPending(e)}>
                برگرداندن به انتظار تخصیص
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
