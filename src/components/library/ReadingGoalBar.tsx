import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { toPersianDigits as fa } from '../../lib/shamsi'
import { stopSectionIndex, estimatedPage } from '../../lib/readingGoal'
import type { ParsedSection } from '../../lib/libraryNote'

interface Props {
  chapterId: string
  startPage: number | null | undefined
  endPage: number | null | undefined
  pages: number | null | undefined
  sections: ParsedSection[]
  currentSectionIndex: number
  furthestSectionIndex: number
  /** pages logged today across all chapters (null until loaded) */
  todayPages: number | null
  target: number
}

/**
 * Sticky bar in the reader: where you are in the book (≈ page), today's page
 * goal, and the section to stop at. The stop section is fixed once per
 * chapter visit so it does not drift while reading; its heading gets a «🏁»
 * marker in the text (class rd-goal-stop, see index.css).
 */
export function ReadingGoalBar({
  chapterId,
  startPage,
  endPage,
  pages,
  sections,
  currentSectionIndex,
  furthestSectionIndex,
  todayPages,
  target,
}: Props) {
  const totalPages = pages ?? (startPage && endPage ? endPage - startPage + 1 : null)
  const [stopIdx, setStopIdx] = useState<number | null>(null)

  // freeze the stop point once everything it depends on is known
  useEffect(() => setStopIdx(null), [chapterId])
  useEffect(() => {
    if (stopIdx !== null || todayPages === null || !totalPages || sections.length === 0) return
    setStopIdx(stopSectionIndex(sections.length, totalPages, furthestSectionIndex, target - todayPages))
  }, [stopIdx, todayPages, totalPages, sections.length, furthestSectionIndex, target])

  // mark the heading after the stop section: «🏁 پایان مطالعهٔ امروز»
  const stopAfterAnchor = useMemo(() => {
    if (stopIdx === null || stopIdx < 0 || stopIdx >= sections.length - 1) return null
    return sections[stopIdx + 1].anchor
  }, [stopIdx, sections])
  useEffect(() => {
    if (!stopAfterAnchor) return
    const el = document.getElementById(stopAfterAnchor)
    el?.classList.add('rd-goal-stop')
    return () => el?.classList.remove('rd-goal-stop')
  })

  if (sections.length === 0) return null

  const here = Math.max(0, currentSectionIndex)
  const page = totalPages && startPage ? estimatedPage(startPage, totalPages, sections.length, here) : null
  const done = todayPages !== null && todayPages >= target
  const stopSection = stopIdx !== null && stopIdx >= 0 ? sections[stopIdx] : null
  const pastStop = stopIdx !== null && furthestSectionIndex >= stopIdx

  return (
    <div className={`rd-goal np-fa${done ? ' done' : ''}`} dir="rtl" role="status">
      <div className="rd-goal-row">
        <span>
          بخش {fa(here + 1)} از {fa(sections.length)}
          {page && endPage ? ` | ≈ صفحه ${fa(page)} از ${fa(endPage)}` : ''}
        </span>
        {todayPages !== null && (
          <b>
            امروز: {fa(Math.min(todayPages, target))} / {fa(target)} صفحه
          </b>
        )}
      </div>
      <div className="rd-goal-bar">
        <i style={{ width: `${todayPages === null ? 0 : Math.min(100, Math.round((todayPages / target) * 100))}%` }} />
      </div>
      {done || pastStop ? (
        <div className="rd-goal-row">
          <span>✓ هدف مطالعهٔ امروز انجام شد</span>
          <Link to={`/study?tab=boardQuestions&chapterId=${chapterId}`} className="rd-goal-next">
            برو سراغ سؤال‌ها ←
          </Link>
        </div>
      ) : stopSection ? (
        <div className="rd-goal-row">
          <span dir="rtl">
            🏁 تا آخر بخش {fa(stopIdx! + 1)}: <bdi>{stopSection.title}</bdi>
          </span>
        </div>
      ) : null}
    </div>
  )
}
