import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { loadMentorData, type MentorData } from '../../lib/api/mentor'
import { drillPromptForArea, drillPromptForGaps, groupGaps, pickWarmup, warmupDoneCount, weakAreas, type GapGroup, type WeakArea } from '../../lib/mentor'
import { isolateLatinRuns } from '../../lib/bidiText'
import { toPersianDigits as fa } from '../../lib/shamsi'
import { describeError } from '../../lib/debugError'
import { useAssistant } from '../assistant/AssistantProvider'
import { AcademyIcon } from '../icons'

/**
 * «استاد امروز» on the Today page: the user's weakest areas (from their own
 * board question answers), a 3-question warm-up from open mistakes, the open
 * knowledge gaps, and «امتحانم کن» buttons that open the assistant in tutor
 * mode (Socratic questions, grading, teaching — all library-cited) right here.
 * Loads on its own so a failure here never blanks the rest of Today.
 */
const rowBtn: CSSProperties = { minHeight: 44, width: '100%', border: 0, font: 'inherit', textAlign: 'start', cursor: 'pointer' }
const drillTag: CSSProperties = { flexShrink: 0, fontSize: 13, fontWeight: 700, color: '#1e5bd8' }

export function MentorCard({ today }: { today: string }) {
  const [data, setData] = useState<MentorData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { open: openAssistant } = useAssistant()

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
  const gapGroups = useMemo(() => groupGaps(data?.openGaps ?? []), [data])

  const drillArea = (w: WeakArea) =>
    openAssistant({ mode: w.chapterId ? 'study' : 'general', chapterId: w.chapterId, tutor: true, autoSend: true, prompt: drillPromptForArea(w), label: `🎓 امتحان · ${w.label}` })
  const drillGaps = (g: GapGroup) =>
    openAssistant({ mode: 'general', tutor: true, autoSend: true, prompt: drillPromptForGaps(g), label: `🎓 امتحان · ${g.label}` })
  const drillMain = () => {
    if (weak[0]) return drillArea(weak[0])
    if (gapGroups[0]) return drillGaps(gapGroups[0])
    openAssistant({ mode: 'general', tutor: true, prompt: 'امتحانم کن: ', label: '🎓 امتحان' })
  }

  if (error) return <p className="form-error np-fa">کارت استاد بارگذاری نشد — {error}</p>
  if (!data) return null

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

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        <button type="button" className="np-btn" onClick={drillMain}>
          🎓 امتحانم کن
        </button>
        {warmup.length > 0 && (
          <Link
            className="np-btn ghost"
            to={`/study?tab=boardQuestions&questionIds=${warmup.join(',')}&scope=${encodeURIComponent('گرم‌کردن استاد')}`}
          >
            {allDone ? 'گرم‌کردن: دوباره ببین' : `گرم‌کردن: ${fa(warmup.length)} سؤال`}
          </Link>
        )}
      </div>
      <p className="np-small np-fa" style={{ margin: '0 0 12px' }}>
        «امتحانم کن» همین‌جا سؤال‌به‌سؤال می‌پرسد، جوابت را ارزیابی می‌کند و با منبع آموزش می‌دهد. روی هر مبحث هم بزنی، همان را امتحان می‌گیرد.
      </p>

      {weak.length > 0 && (
        <>
          <p className="np-small np-fa" style={{ margin: '0 0 6px' }}>
            ضعیف‌ترین مباحثت (آخرین جوابِ هر سؤال):
          </p>
          <div className="td-cols" style={{ gap: 6, marginBottom: 12 }}>
            {weak.map((w) => (
              <button key={w.key} type="button" className="td-row" style={rowBtn} onClick={() => drillArea(w)}>
                <span className="td-dot" style={{ background: w.percent < 40 ? '#C2410C' : '#CA8A04' }} />
                <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <b dir="auto">{isolateLatinRuns(w.label)}</b>
                  <span className="np-small np-fa">
                    {fa(w.percent)}٪ درست · {fa(w.attempted)} سؤال
                  </span>
                </span>
                <span style={drillTag}>🎓 امتحان</span>
              </button>
            ))}
          </div>
        </>
      )}

      {gapGroups.length > 0 && (
        <>
          <p className="np-small np-fa" style={{ margin: '0 0 6px' }}>
            {fa(data.openGaps.length)} گپ دانشی باز:
          </p>
          <div className="td-cols" style={{ gap: 6 }}>
            {gapGroups.slice(0, 3).map((g) => (
              <button key={g.key} type="button" className="td-row" style={rowBtn} onClick={() => drillGaps(g)}>
                <span className="td-dot" style={{ background: '#7C3AED' }} />
                <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <b dir="auto">{isolateLatinRuns(g.label)}</b>
                  <span className="np-small np-fa">{fa(g.count)} گپ</span>
                </span>
                <span style={drillTag}>🎓 امتحان</span>
              </button>
            ))}
            {gapGroups.length > 3 && (
              <Link to="/" className="np-small np-fa" style={{ padding: '8px 4px', minHeight: 44, display: 'flex', alignItems: 'center' }}>
                همهٔ گپ‌ها در داشبورد ←
              </Link>
            )}
          </div>
        </>
      )}
    </div>
  )
}
