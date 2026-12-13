import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { NephronLab } from '../components/academy/animations/NephronLab'
import { RaasFlow } from '../components/academy/animations/RaasFlow'
import { TgfLoop } from '../components/academy/animations/TgfLoop'
import { Countercurrent } from '../components/academy/animations/Countercurrent'
import { VurGrades } from '../components/academy/animations/VurGrades'
import { EASE_OUT } from '../components/motion/primitives'

const LABS = [
  { key: 'nephron', title: 'Nephron & diuretics', fa: 'نفرون و دیورتیک‌ها', C: NephronLab },
  { key: 'raas', title: 'RAAS', fa: 'سیستم رنین–آنژیوتانسین', C: RaasFlow },
  { key: 'tgf', title: 'TG feedback', fa: 'فیدبک توبولوگلومرولار', C: TgfLoop },
  { key: 'cc', title: 'Countercurrent', fa: 'تغلیظ ادرار و ADH', C: Countercurrent },
  { key: 'vur', title: 'VUR grades', fa: 'درجه‌بندی ریفلاکس', C: VurGrades },
] as const

type LabKey = (typeof LABS)[number]['key']

/** Academy → interactive physiology animations. */
export function PhysiologyLabPage() {
  const [params, setParams] = useSearchParams()
  const key = (LABS.find((l) => l.key === params.get('lab'))?.key ?? 'nephron') as LabKey
  const lab = LABS.find((l) => l.key === key)!
  const tabsRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = tabsRef.current?.querySelector<HTMLElement>('.plab-tab.on')
    el?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
  }, [key])

  return (
    <div className="np-page plab" dir="rtl">
      <header className="plab-head">
        <div>
          <h1 className="np-fa">آزمایشگاه فیزیولوژی</h1>
          <p className="np-small np-fa">انیمیشن‌های تعاملی برای مرور سریع مکانیسم‌ها — بزن، بکش، ببین.</p>
        </div>
        <Link to="/academy" className="td-outline np-fa">
          Academy ←
        </Link>
      </header>

      <nav ref={tabsRef} className="plab-tabs" aria-label="Animations">
        {LABS.map((l) => (
          <button
            key={l.key}
            type="button"
            className={`plab-tab${l.key === key ? ' on' : ''}`}
            onClick={() => setParams({ lab: l.key }, { replace: true })}
            aria-current={l.key === key ? 'page' : undefined}
          >
            {l.key === key && <motion.span layoutId="plab-tab-bg" className="plab-tab-bg" transition={{ type: 'spring', stiffness: 480, damping: 36 }} />}
            <span className="plab-tab-t" dir="ltr">
              {l.title}
            </span>
          </button>
        ))}
      </nav>

      <AnimatePresence mode="wait">
        <motion.section
          key={key}
          className="np-card plab-card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.28, ease: EASE_OUT }}
        >
          <h2 className="np-fa plab-title">{lab.fa}</h2>
          <lab.C />
        </motion.section>
      </AnimatePresence>

      <p className="np-small np-fa plab-note">
        محتوای این انیمیشن‌ها فیزیولوژی پایه کتاب‌های مرجع است و دوز دارویی ندارد. اگر جایی با منبع شما فرق دارد بگویید تا اصلاح شود.
      </p>
    </div>
  )
}
