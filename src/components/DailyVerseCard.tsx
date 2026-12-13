import { Link } from 'react-router-dom'
import { shamsiWeekdayLabel } from '../lib/dailyVerse'
import { toPersianDigits } from '../lib/shamsi'
import { motion } from 'framer-motion'
import { WordReveal } from './motion/primitives'

export function DailyVerseCard({
  date,
  poet,
  line1,
  line2,
  source,
  savedCount,
  notice,
}: {
  date: string
  poet: string
  line1: string
  line2: string
  source?: string | null
  savedCount: number
  notice?: string | null
}) {
  return (
    <section className="np-card np-fade vs-today" style={{ animationDelay: '0.05s' }} dir="rtl">
      <div className="np-head">
        <div className="np-head-l">
          <span className="vs-quill" aria-hidden="true">
            ❦
          </span>
          <h2 className="np-fa">بیت امروز</h2>
        </div>
        <span className="np-pill np-fa" style={{ color: '#7A4A0B', background: '#FBEFD9' }}>
          {shamsiWeekdayLabel(date)}
        </span>
      </div>

      <div className="vs-beyt">
        <p className="vs-mesra" dir="rtl">
          <WordReveal text={line1} delay={0.25} />
        </p>
        <p className="vs-mesra vs-mesra-2" dir="rtl">
          <WordReveal text={line2} delay={0.25 + line1.split(/\s+/).length * 0.07 + 0.15} />
        </p>
      </div>

      <motion.p
        className="vs-poet np-fa"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5, delay: 0.4 + (line1.split(/\s+/).length + line2.split(/\s+/).length) * 0.07 }}
      >
        — {poet}
        {source ? <span className="np-small"> · {source}</span> : null}
      </motion.p>

      {notice && <p className="np-small np-fa">{notice}</p>}

      <Link to="/verses" className="td-outline np-fa">
        دفتر ابیات{savedCount > 0 ? ` · ${toPersianDigits(savedCount)} بیت` : ''}
      </Link>
    </section>
  )
}
