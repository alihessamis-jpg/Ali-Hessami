// When do free-tier daily quotas come back? Gemini resets its per-day limits at
// midnight Pacific time (America/Los_Angeles): 08:00 UTC in winter (PST),
// 07:00 UTC in summer (PDT) — 11:30 / 10:30 in Tehran (no DST since 2022).
// Plain TypeScript (Intl only): used by the edge functions and the vitest suite.

const LA = 'America/Los_Angeles'

function laParts(ms: number) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: LA, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(ms))
  const get = (t: string) => Number(p.find((x) => x.type === t)?.value)
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour') }
}

/** Epoch ms of the next midnight in Los Angeles strictly after `now`. */
export function nextPacificMidnight(now = Date.now()): number {
  const { y, m, d } = laParts(now)
  // tomorrow's LA date; midnight there is 07:00 or 08:00 UTC
  const base = Date.UTC(y, m - 1, d + 1)
  for (const offH of [8, 7]) {
    const t = base + offH * 3600_000
    if (laParts(t).h === 0 && t > now) return t
  }
  return base + 8 * 3600_000
}

/** ms until the daily quota resets (never negative). */
export function msUntilQuotaReset(now = Date.now()): number {
  return Math.max(0, nextPacificMidnight(now) - now)
}
