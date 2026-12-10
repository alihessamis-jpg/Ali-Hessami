// «مشاوره‌ی بیماران بستری» (Consults section): pure helpers.
//
// A consult holds the case as the clinician entered it, their own opinion,
// the attending's opinion and the outcome. For the AI analysis it is turned
// into a de-identified case text: the patient's name, file number and the
// attending's name are never put in it (and the assistant function scrubs
// them again server-side). No clinical content is added here.

import type { AttendingConsult } from '../types/domain'

export type ConsultStage = 'draft' | 'awaiting_attending' | 'complete'

const has = (s: string | null | undefined) => !!s && s.trim().length > 0

/** draft: your opinion not written yet; awaiting: yours written, attending's not; complete: both. */
export function consultStage(c: AttendingConsult): ConsultStage {
  const mine = has(c.yourAssessment) || has(c.yourPlan)
  const theirs = has(c.attendingApproach) || has(c.attendingPlan)
  if (mine && theirs) return 'complete'
  if (mine) return 'awaiting_attending'
  return 'draft'
}

export const STAGE_LABEL: Record<ConsultStage, string> = {
  draft: 'Draft',
  awaiting_attending: 'Awaiting attending',
  complete: 'Ready to compare',
}

/** What identifies the patient on this consult (scrubbed by the assistant, never sent). */
export function consultIdentifiers(c: AttendingConsult): string[] {
  return [c.patientName, c.fileNo].map((s) => (s ?? '').trim()).filter(Boolean)
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Removes the consult's own identifiers (name words, file number, attending's name) from free text. */
export function stripIdentifiers(text: string, c: AttendingConsult): string {
  const tokens = [
    ...(c.patientName ?? '').trim().split(/\s+/),
    (c.fileNo ?? '').trim(),
    ...(c.attendingName ?? '').trim().split(/\s+/),
  ].filter((t) => t.length >= 2 && !/^(dr\.?|دکتر)$/i.test(t))
  let out = text
  for (const t of [...new Set(tokens)]) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t)}(?![\\p{L}\\p{N}])`, 'gu'), '[حذف‌شده]')
  }
  return out
}

/** The consult as a de-identified case for the assistant (patient mode). */
export function consultCaseText(c: AttendingConsult): string {
  const demo = [c.patientAge && `Age: ${c.patientAge.trim()}`, c.patientSex && `Sex: ${c.patientSex.trim()}`, c.ward && `Consulting ward: ${c.ward.trim()}`]
    .filter(Boolean)
    .join(' · ')
  const sections: [string, string | null | undefined][] = [
    ['Consult question', c.consultQuestion],
    ['Chief complaint', c.chiefComplaint],
    ['History', c.historySummary],
    ['Exam', c.examSummary],
    ['Labs / imaging', c.labsSummary],
    ['MY ASSESSMENT (the physician asking you)', c.yourAssessment],
    ['MY PLAN', c.yourPlan],
    ["ATTENDING'S ASSESSMENT", c.attendingApproach],
    ["ATTENDING'S PLAN", c.attendingPlan],
    ['Final diagnosis / outcome', c.diagnosisFinal],
    ['Notes', c.notes],
  ]
  const body = sections
    .filter(([, v]) => has(v))
    .map(([k, v]) => `${k}:\n${(v as string).trim()}`)
    .join('\n\n')
  return stripIdentifiers([demo, body].filter(Boolean).join('\n\n'), c)
}

/** What the analysis is asked to do. The case itself goes separately, de-identified. */
export const CONSULT_ANALYSIS_PROMPT = [
  'این مشاوره را تحلیل کن و «نظر من» را با «نظر استاد» مقایسه کن:',
  '۱) جمع‌بندی کوتاه مسئله‌ی بالینی.',
  '۲) جدول مقایسه: ارزیابی و تشخیص‌های افتراقی، work-up، درمان — نظر من در برابر نظر استاد.',
  '۳) برای هر نکته‌ی مهم بگو منابع Nephron چه می‌گویند، با ارجاع [S#]. اگر در منابع نبود صریح بگو «در منابع Nephron یافت نشد» و حدس نزن.',
  '۴) چه چیزی را من از قلم انداختم یا متفاوت دیدم، و چرا رویکرد استاد (یا من) با منابع سازگارتر است.',
  '۵) سه درس کلیدی برای مشاوره‌ی بعدی.',
  'دوز دارو را فقط از منابع و با ارجاع بیاور.',
].join('\n')
