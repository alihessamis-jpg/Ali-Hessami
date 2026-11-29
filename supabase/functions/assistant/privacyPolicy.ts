// Nephron AI Multi-Engine — mode-aware provider eligibility and the
// identifier scrub (moved unchanged from index.ts).
//
// Study / General: free and paid targets (paid subject to costControl).
// Patient: de-identified case data is still sensitive health information, so
// a target is eligible ONLY when
//   - its provider is listed in AI_PATIENT_APPROVED_PROVIDERS (the deployment's
//     record that a data-processing arrangement exists with that provider), AND
//   - it is a paid/billed target (free tiers and ":free" OpenRouter models are
//     never eligible, whatever the list says).
// AI_PATIENT_APPROVED_PROVIDERS is empty by default, so Patient Mode is refused
// until someone deliberately approves a provider.

import type { EnvReader, Mode, ProviderId, ProviderTarget } from './providerTypes.ts'

export interface PrivacyPolicy {
  patientApproved: Set<ProviderId>
}

export function privacyPolicyFromEnv(env: EnvReader): PrivacyPolicy {
  const list = (env('AI_PATIENT_APPROVED_PROVIDERS') ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean) as ProviderId[]
  return { patientApproved: new Set(list) }
}

export type Exclusion = 'patient_not_approved' | 'patient_free_tier' | 'no_tools'

export function eligibleTargets(
  targets: ProviderTarget[],
  mode: Mode,
  policy: PrivacyPolicy,
  needTools: boolean,
): { eligible: ProviderTarget[]; excluded: { target: ProviderTarget; reason: Exclusion }[] } {
  const eligible: ProviderTarget[] = []
  const excluded: { target: ProviderTarget; reason: Exclusion }[] = []
  for (const t of targets) {
    if (needTools && !t.supportsTools) excluded.push({ target: t, reason: 'no_tools' })
    else if (mode === 'patient' && !policy.patientApproved.has(t.provider)) excluded.push({ target: t, reason: 'patient_not_approved' })
    else if (mode === 'patient' && t.tier !== 'paid') excluded.push({ target: t, reason: 'patient_free_tier' })
    else eligible.push(t)
  }
  return { eligible, excluded }
}

// ---- identifier scrubbing (mirror of patient_context's SQL scrub) — unchanged
function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
export function identifierTokens(p: { name?: string | null; code?: string | null; bed?: string | null; dob?: string | null }): string[] {
  const toks = [...String(p.name ?? '').trim().split(/\s+/), String(p.code ?? '').trim(), String(p.bed ?? '').trim()]
  const out = toks.filter((t) => t.length >= 2 && !(/^\d+$/.test(t) && t.length < 5))
  if (p.dob) out.push(p.dob) // ISO date as stored
  return [...new Set(out)]
}
export function scrub(text: string, tokens: string[]): { text: string; hits: number } {
  let hits = 0
  let out = text
  for (const t of tokens) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t)}(?![\\p{L}\\p{N}])`, 'gu')
    out = out.replace(re, () => {
      hits++
      return '[حذف‌شده]'
    })
  }
  return { text: out, hits }
}
export function leaks(text: string, tokens: string[]): string[] {
  return tokens.filter((t) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t)}(?![\\p{L}\\p{N}])`, 'u').test(text))
}
