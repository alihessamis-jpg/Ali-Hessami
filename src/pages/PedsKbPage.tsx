// «پایگاه دانش اطفال» — calculators, drug finder (+ Iran Drug List), dose &
// prescription, protocol search and the admin tables. Every number comes from
// the same shared module the peds-kb-mcp server and the assistant run.
import { CalculatorsPage } from './CalculatorsPage'
import { ReferencePage } from './ReferencePage'
import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CalculatorsPanel } from '../components/pedsKb/CalculatorsPanel'
import { DrugFinderPanel } from '../components/pedsKb/DrugFinderPanel'
import { DosePanel, type DosePrefill } from '../components/pedsKb/DosePanel'
import { ProtocolSearchPanel } from '../components/pedsKb/ProtocolSearchPanel'
import { AdminPanel } from '../components/pedsKb/AdminPanel'

type Tab = 'calc' | 'neph' | 'drug' | 'ref' | 'dose' | 'search' | 'admin'
const TABS: { id: Tab; label: string }[] = [
  { id: 'calc', label: 'ماشین‌حساب‌ها' },
  { id: 'neph', label: 'محاسبه‌گرهای نفرو و دیالیز' },
  { id: 'drug', label: 'دارویاب (IDL)' },
  { id: 'ref', label: 'Harriet Lane' },
  { id: 'dose', label: 'دوز و نسخه' },
  { id: 'search', label: 'جستجو در پروتکل‌ها' },
  { id: 'admin', label: 'مدیریت' },
]

const numParam = (v: string | null) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null)

export function PedsKbPage() {
  const [params, setParams] = useSearchParams()
  const raw = params.get('tab') as Tab | null
  const tab: Tab = raw && TABS.some((t) => t.id === raw) ? raw : 'calc'
  const prefill = useMemo<DosePrefill>(
    () => ({ weight: numParam(params.get('weight')), egfr: numParam(params.get('egfr')), drug: params.get('drug') }),
    [params],
  )
  const go = (t: Tab, extra: Record<string, string> = {}) => setParams({ tab: t, ...extra }, { replace: true })

  return (
    <div className="kb" dir="rtl">
      <header className="kb-top">
        <h1>Pediatric Knowledge Base</h1>
        <p>محاسبه‌گرها، داروهای ایران (IDL)، دوز و نسخه، و جستجو در پروتکل‌ها — همه فقط محاسبه؛ تصمیم و امضا با پزشک.</p>
        {params.get('from') === 'patient' && <p className="kb-src">مقادیر از پروندهٔ بیمار پر شده است (وزن/eGFR)؛ پیش از استفاده بررسی کنید.</p>}
      </header>
      <nav className="kb-tabs" aria-label="بخش‌ها">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={tab === t.id ? 'on' : ''} onClick={() => go(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      {tab === 'calc' && <CalculatorsPanel />}
      {tab === 'neph' && <div dir="ltr"><CalculatorsPage embedded /></div>}
      {tab === 'ref' && <div dir="ltr"><ReferencePage embedded /></div>}
      {tab === 'drug' && <DrugFinderPanel initialDrug={params.get('drug') ?? undefined} onDose={(d) => go('dose', { drug: d })} />}
      {tab === 'dose' && <DosePanel prefill={prefill} />}
      {tab === 'search' && <ProtocolSearchPanel />}
      {tab === 'admin' && <AdminPanel />}
    </div>
  )
}
