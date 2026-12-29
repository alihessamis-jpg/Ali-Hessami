import { useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import type { LusStudyEnrollment, LusStudyEnrollmentDraft } from '../../types/domain'
import { LUS_EXCLUSION_CRITERIA, LUS_INCLUSION_CRITERIA } from '../../lib/lusStudyEnrollment'
import { blockDir, isolateLatinRuns } from '../../lib/bidiText'

// One question per screen, big answer buttons — for the bedside, where the
// clinician asks the parent/child each item and taps the answer.

export interface OneByOneQuestion {
  id: string
  section: string
  text: string
  hint?: string
  kind: 'yesno' | 'number' | 'text' | 'date'
  yesLabel?: string
  noLabel?: string
  // which answer keeps the patient in / means "nothing to worry about"
  good?: 'yes' | 'no'
  value: boolean | string | null
  set: (v: boolean | string | null) => void
}

export function OneByOneQuiz({
  questions,
  startAt = 0,
  onDone,
}: {
  questions: OneByOneQuestion[]
  startAt?: number
  onDone: () => void
}) {
  const reduce = useReducedMotion()
  const [idx, setIdx] = useState(Math.min(startAt, questions.length - 1))
  const [dir, setDir] = useState(1)
  const q = questions[idx]

  function go(n: number) {
    if (n >= questions.length) {
      onDone()
      return
    }
    setDir(n >= idx ? 1 : -1)
    setIdx(Math.max(0, n))
  }

  function answer(v: boolean) {
    q.set(v)
    window.setTimeout(() => go(idx + 1), reduce ? 0 : 160)
  }

  const pct = Math.round((idx / questions.length) * 100)

  return (
    <div className="lusq" dir="rtl">
      <div className="lusq-top">
        <span className="lusq-section">{q.section}</span>
        <span className="lusq-count">
          {idx + 1} / {questions.length}
        </span>
      </div>
      <div className="lusq-bar">
        <motion.i initial={false} animate={{ width: `${pct}%` }} transition={{ duration: reduce ? 0 : 0.3 }} />
      </div>

      <AnimatePresence mode="wait" initial={false} custom={dir}>
        <motion.div
          key={q.id}
          className="lusq-card"
          initial={reduce ? { opacity: 0 } : { opacity: 0, x: dir * -32 }}
          animate={{ opacity: 1, x: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, x: dir * 32 }}
          transition={{ duration: reduce ? 0.1 : 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          <p className="lusq-text" dir={blockDir(q.text)}>
            {isolateLatinRuns(q.text)}
          </p>
          {q.hint && (
            <p className="lusq-hint" dir={blockDir(q.hint)}>
              {isolateLatinRuns(q.hint)}
            </p>
          )}

          {q.kind === 'yesno' ? (
            <div className="lusq-answers">
              {([true, false] as const).map((v) => {
                const label = v ? q.yesLabel ?? 'بله' : q.noLabel ?? 'خیر'
                const isGood = q.good ? (q.good === 'yes') === v : null
                const selected = q.value === v
                return (
                  <button
                    key={String(v)}
                    type="button"
                    className={`lusq-ans${selected ? ' lusq-ans--on' : ''}${
                      isGood === true ? ' lusq-ans--good' : isGood === false ? ' lusq-ans--bad' : ''
                    }`}
                    onClick={() => answer(v)}
                  >
                    {selected ? '✓ ' : ''}
                    {label}
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="lusq-input">
              <input
                type={q.kind === 'number' ? 'number' : q.kind === 'date' ? 'date' : 'text'}
                inputMode={q.kind === 'number' ? 'decimal' : undefined}
                step={q.kind === 'number' ? 'any' : undefined}
                value={typeof q.value === 'string' ? q.value : ''}
                onChange={(e) => q.set(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    go(idx + 1)
                  }
                }}
              />
              <button type="button" className="lusq-next" onClick={() => go(idx + 1)}>
                {q.value ? 'بعدی ←' : 'رد کردن ←'}
              </button>
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      <div className="lusq-nav">
        {idx > 0 && (
          <button type="button" className="button-secondary" onClick={() => go(idx - 1)}>
            → سؤال قبلی
          </button>
        )}
      </div>
    </div>
  )
}

// ---- Eligibility -----------------------------------------------------------

const INCLUSION_FA: Record<string, string> = {
  'Age < 20 years': 'سن کمتر از ۲۰ سال است؟',
  'CKD stage 5 (eGFR < 15) / ESKD': 'CKD stage 5 (eGFR < 15) / ESKD دارد؟',
  'Maintenance HD for ≥ 1 month': 'حداقل ۱ ماه است که همودیالیز نگهدارنده می‌شود؟',
  '≥ 2 HD sessions per week (regular schedule)': 'هفته‌ای حداقل ۲ جلسه HD با برنامه‌ی منظم دارد؟',
  'Written informed consent (parent / guardian; the patient if ≥ 18 years)':
    'رضایت‌نامه‌ی کتبی گرفته شد؟ (والدین / قیم؛ برای ۱۸ سال و بالاتر خود بیمار)',
}

const EXCLUSION_FA: Record<string, string> = {
  'Interstitial lung disease': 'بیماری بینابینی ریه (Interstitial lung disease) دارد؟',
  'Pneumonia in the last 4 weeks': 'در ۴ هفته‌ی اخیر pneumonia داشته؟',
  'History of lung surgery': 'سابقه‌ی جراحی ریه دارد؟',
  'Active malignancy': 'بدخیمی فعال دارد؟',
  'Active infection / severe concurrent illness': 'عفونت فعال یا بیماری همزمان شدید دارد؟',
  'Known severe psychiatric disorder': 'اختلال روان‌پزشکی شدید شناخته‌شده دارد؟',
  Pregnancy: 'باردار است؟',
  'Drug or alcohol misuse': 'سوءمصرف دارو یا الکل دارد؟',
  'Inadequate LUS image quality (obesity, chest deformity, non-cooperation)':
    'کیفیت تصویر LUS ناکافی است؟ (چاقی، دفورمیتی قفسه‌ی سینه، عدم همکاری)',
}

const CONSENT_ITEM = 'Written informed consent (parent / guardian; the patient if ≥ 18 years)'

function todayIso() {
  return new Date().toISOString().slice(0, 10)
}

function enrollmentEligibility(e: Partial<LusStudyEnrollment>) {
  const inc = e.inclusionCriteria ?? []
  const exc = e.exclusionCriteriaPresent ?? []
  const missingInc = LUS_INCLUSION_CRITERIA.filter((c) => !inc.includes(c))
  return {
    missingInc,
    exc,
    eligible: missingInc.length === 0 && exc.length === 0 && !!e.consentDate,
  }
}

export function LusEligibilityQuiz({
  enrollment,
  onSave,
  onClose,
}: {
  enrollment: LusStudyEnrollment
  onSave: (draft: LusStudyEnrollmentDraft) => Promise<boolean>
  onClose: () => void
}) {
  // explicit answers in this round (null = not asked yet)
  const [answers, setAnswers] = useState<Record<string, boolean | null>>(() => {
    const inc = enrollment.inclusionCriteria ?? []
    const exc = enrollment.exclusionCriteriaPresent ?? []
    const out: Record<string, boolean | null> = {}
    for (const c of LUS_INCLUSION_CRITERIA) out[`inc:${c}`] = inc.includes(c) ? true : null
    for (const c of LUS_EXCLUSION_CRITERIA) out[`exc:${c}`] = exc.includes(c) ? true : null
    out.assent = enrollment.childAssent ?? null
    return out
  })
  const [consentDate, setConsentDate] = useState(enrollment.consentDate ?? '')
  const [randomizationCode, setRandomizationCode] = useState(enrollment.randomizationCode ?? '')
  const [done, setDone] = useState(false)
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')

  const setA = (k: string) => (v: boolean | string | null) => setAnswers((p) => ({ ...p, [k]: v as boolean | null }))

  const questions: OneByOneQuestion[] = [
    ...LUS_INCLUSION_CRITERIA.map<OneByOneQuestion>((c) => ({
      id: `inc:${c}`,
      section: 'معیارهای ورود',
      text: INCLUSION_FA[c] ?? c,
      kind: 'yesno',
      good: 'yes',
      value: answers[`inc:${c}`],
      set: (v) => {
        setA(`inc:${c}`)(v)
        if (c === CONSENT_ITEM && v === true && !consentDate) setConsentDate(todayIso())
      },
    })),
    {
      id: 'consentDate',
      section: 'معیارهای ورود',
      text: 'تاریخ امضای رضایت‌نامه',
      kind: 'date',
      value: consentDate,
      set: (v) => setConsentDate(String(v ?? '')),
    },
    {
      id: 'assent',
      section: 'رضایت کودک',
      text: 'رضایت شفاهی خود کودک (assent) گرفته شد؟',
      hint: 'برای کودکان بزرگ‌تر که می‌توانند نظر بدهند؛ برای ۱۸ سال و بالاتر «بله» بزنید (رضایت‌نامه را خود بیمار امضا کرده).',
      kind: 'yesno',
      good: 'yes',
      value: answers.assent,
      set: setA('assent'),
    },
    ...LUS_EXCLUSION_CRITERIA.map<OneByOneQuestion>((c) => ({
      id: `exc:${c}`,
      section: 'معیارهای خروج',
      text: EXCLUSION_FA[c] ?? c,
      kind: 'yesno',
      yesLabel: 'دارد',
      noLabel: 'ندارد',
      good: 'no',
      value: answers[`exc:${c}`],
      set: setA(`exc:${c}`),
    })),
    {
      id: 'rand',
      section: 'تخصیص',
      text: 'کد تخصیص تصادفی / شماره‌ی جفت همسان (اگر دارد)',
      kind: 'text',
      value: randomizationCode,
      set: (v) => setRandomizationCode(String(v ?? '')),
    },
  ]

  const inclusionCriteria = LUS_INCLUSION_CRITERIA.filter((c) => answers[`inc:${c}`] === true)
  const exclusionCriteriaPresent = LUS_EXCLUSION_CRITERIA.filter((c) => answers[`exc:${c}`] === true)
  const unanswered = questions.filter((q) => q.kind === 'yesno' && q.value == null).length
  const result = enrollmentEligibility({
    inclusionCriteria,
    exclusionCriteriaPresent,
    consentDate: consentDate || null,
  })

  async function save() {
    setSaving('saving')
    const { id: _id, ...rest } = enrollment
    void _id
    const ok = await onSave({
      ...rest,
      inclusionCriteria,
      exclusionCriteriaPresent,
      childAssent: answers.assent ?? null,
      consentDate: consentDate || null,
      randomizationCode: randomizationCode.trim() || null,
    })
    setSaving(ok ? 'saved' : 'failed')
  }

  if (!done) {
    return (
      <div className="dash-card lusq-wrap">
        <div className="dash-card-header">
          <h3 className="dash-card-title">ورود به مطالعه — سؤال به سؤال</h3>
        </div>
        <OneByOneQuiz questions={questions} onDone={() => setDone(true)} />
      </div>
    )
  }

  return (
    <div className="dash-card lusq-wrap" dir="rtl">
      <div className="dash-card-header">
        <h3 className="dash-card-title">نتیجه‌ی بررسی ورود</h3>
      </div>
      <span className={result.eligible ? 'lusw-badge lusw-badge--ok' : 'lusw-badge lusw-badge--warn'}>
        {result.eligible ? 'واجد شرایط — وارد مطالعه می‌شود' : 'واجد شرایط نیست'}
      </span>
      <ul className="lusw-checks">
        <li className={result.missingInc.length === 0 ? 'ok' : 'bad'}>
          معیارهای ورود: {inclusionCriteria.length} از {LUS_INCLUSION_CRITERIA.length}
          {result.missingInc.length > 0 && ` — ندارد: ${result.missingInc.join('، ')}`}
        </li>
        <li className={consentDate ? 'ok' : 'bad'}>تاریخ رضایت‌نامه: {consentDate || 'ثبت نشده'}</li>
        <li className={answers.assent ? 'ok' : 'bad'}>رضایت کودک (assent): {answers.assent ? 'بله' : 'خیر / ثبت نشده'}</li>
        <li className={exclusionCriteriaPresent.length === 0 ? 'ok' : 'bad'}>
          معیار خروج: {exclusionCriteriaPresent.length === 0 ? 'ندارد' : exclusionCriteriaPresent.join('، ')}
        </li>
      </ul>
      {unanswered > 0 && <p className="patient-meta">{unanswered} سؤال بی‌جواب مانده (حساب نشده).</p>}
      {!result.eligible && (
        <p className="form-error">
          این بیمار نباید وارد مطالعه شود. اگر قبلاً ثبت‌نام شده، در Enrollment details وضعیتش را withdrawn بگذار.
        </p>
      )}
      {saving === 'saved' && <p className="lusw-saved">✓ در پرونده‌ی مطالعه‌ی بیمار ذخیره شد</p>}
      {saving === 'failed' && <p className="form-error">ذخیره نشد (اینترنت؟) — دوباره بزن.</p>}
      <div className="lusq-done-actions">
        <button type="button" className="button-secondary" onClick={() => setDone(false)}>
          → دوباره از اول
        </button>
        {saving === 'saved' ? (
          <button type="button" onClick={onClose}>
            ادامه: عوامل مخدوش‌کننده ←
          </button>
        ) : (
          <button type="button" onClick={() => void save()} disabled={saving === 'saving'}>
            {saving === 'saving' ? 'در حال ذخیره…' : 'ثبت در پرونده‌ی مطالعه'}
          </button>
        )}
      </div>
    </div>
  )
}
