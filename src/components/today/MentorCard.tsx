import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { loadMentorData, type MentorData } from '../../lib/api/mentor'
import { pickWarmup, warmupDoneCount, weakAreas } from '../../lib/mentor'
import { isolateLatinRuns } from '../../lib/bidiText'
import { toPersianDigits as fa } from '../../lib/shamsi'
import { describeError } from '../../lib/debugError'
import { AcademyIcon } from '../icons'

/**
 * «استاد» on the Today page: the user's weakest areas (from their own board
 * question answers), a 3-question warm-up from open mistakes in those areas,
 * and the open knowledge gaps. Loads on its own so a failure here never
 * blanks the rest of Today.
 */
export function MentorCard({ today }: { today: string }) {
  const [data, setData] = useState<MentorData | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const load = () =>
      loadMentorData()
        .then((d) => alive && setData(d))
        .catch((e) => alive && setError(describeError(e)))
    load()
    // back from answering the warm-up: refresh so the tick appears by itself
    const onVisible = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const weak = useMemo(() => (data ? weakAreas(data.attempts, data.questions) : []), [data])
  const warmup = useMemo(() => (data ? pickWarmup(data.attempts, data.questions, today) : []), [data, today])
  const warmDone = data ? warmupDoneCount(data.attempts, warmup, today) : 0
  const gapTopics = useMemo(() => {
    const m = new Map<string, number>()
    for (const g of data?.openGaps ?? []) m.set(g.topic, (m.get(g.topic) ?? 0) + 1)
    return [...m].slice(0, 3)
  }, [data])

  if (error) return <p className="form-error np-fa">کارت استاد بارگذاری نشد — {error}</p>
  if (!data) return null
  if (!weak.length && !warmup.length && !data.openGaps.length) return null

  const allDone = warmup.length > 0 && warmDone >= warmup.length

  return (
    <div className="np-card np-fade" dir="rtl" style={{ animationDelay: '0.06s' }}>
      <div className="np-head">
        <div className="np-head-l">
          <span className="np-ic">
            <AcademyIcon />
          </span>
          <h2 className="np-fa">استاد امروز</h2>
        </div>
        {warmup.length > 0 && (
          <span className="np-pill" style={allDone ? { color: '#15803D', background: '#DCFCE7' } : { color: '#9A3412', background: '#FDEBDD' }}>
            {allDone ? '✓ گرم‌کردن انجام شد' : `گرم‌کردن ${fa(warmDone)}/${fa(warmup.length)}`}
          </span>
        )}
      </div>

      {warmup.length > 0 && (
        <Link
          className="np-btn"
          style={{ alignSelf: 'flex-start', minHeight: 44, marginBottom: 12 }}
          to={`/study?tab=boardQuestions&questionIds=${warmup.join(',')}&scope=${encodeURIComponent('گرم‌کردن استاد')}`}
        >
          {allDone ? 'دوباره ببین ←' : `گرم‌کردن: ${fa(warmup.length)} سؤال از نقطه‌ضعف‌هایت ←`}
        </Link>
      )}

      {weak.length > 0 && (
        <>
          <p className="np-small np-fa" style={{ margin: '0 0 6px' }}>
            ضعیف‌ترین مباحثت (آخرین جوابِ هر سؤال):
          </p>
          <div className="td-cols" style={{ gap: 6, marginBottom: 12 }}>
            {weak.map((w) => (
              <div key={w.key} className="td-row" style={{ minHeight: 44 }}>
                <span className="td-dot" style={{ background: w.percent < 40 ? '#C2410C' : '#CA8A04' }} />
                <span style={{ flex: 1, minWidth: 0 }} dir="auto">
                  <b>{isolateLatinRuns(w.label)}</b>
                </span>
                <span className="np-small np-fa">
                  {fa(w.percent)}٪ درست · {fa(w.attempted)} سؤال
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      {data.openGaps.length > 0 && (
        <Link to="/" className="td-row" style={{ minHeight: 44 }}>
          <span className="td-dot" style={{ background: '#7C3AED' }} />
          <span style={{ flex: 1, minWidth: 0 }} className="np-fa">
            <b>{fa(data.openGaps.length)} گپ دانشی باز</b>
            <span className="np-small" style={{ display: 'block' }} dir="auto">
              {gapTopics.map(([t, n]) => `${isolateLatinRuns(t)} (${fa(n)})`).join(' · ')}
            </span>
          </span>
        </Link>
      )}
    </div>
  )
}
