// Breadcrumb trail for the current route: «خانه › بیماران › <نام بیمار>».
// Pure: pages may supply a title for the last (dynamic) segment.

export interface Crumb {
  label: string
  to: string
}

const STATIC: Record<string, string> = {
  '/today': 'امروز',
  '/verses': 'دفتر ابیات',
  '/daily-case': 'کیس روز',
  '/patients': 'بیماران',
  '/patients/quick-aki': 'ثبت سریع AKI',
  '/patients/handoff': 'تحویل بیماران',
  '/rounds': 'راند',
  '/calendar': 'تقویم',
  '/consults': 'مشاوره‌ها',
  '/consults/new': 'مشاورهٔ جدید',
  '/case-log': 'Case Log',
  '/academic-activity': 'فعالیت علمی',
  '/peds-kb': 'Peds Knowledge Base',
  '/checklists': 'چک‌لیست‌ها',
  '/academy': 'آکادمی',
  '/academy/review': 'مرور کارت‌ها',
  '/academy/practice': 'تمرین',
  '/academy/mistakes': 'اشتباهات من',
  '/academy/weekly': 'گزارش هفتگی',
  '/academy/stats': 'آمار فصل‌ها',
  '/academy/exam-plan': 'برنامهٔ امتحان',
  '/academy/physiology': 'آزمایشگاه فیزیولوژی',
  '/study': 'Study Hub',
  '/study/personal-cases/new': 'کیس شخصی جدید',
  '/research': 'پژوهش',
  '/thesis-form': 'فرم پایان‌نامه',
  '/export': 'خروجی',
  '/cv': 'رزومهٔ علمی',
  '/settings': 'تنظیمات',
  '/assistant': 'دستیار',
}

// Label for an unknown (id) segment, by its parent path.
const DYNAMIC: Record<string, string> = {
  '/patients': 'پرونده بیمار',
  '/consults': 'مشاوره',
  '/daily-case': 'کیس',
  '/academy': 'مبحث',
  '/academy/reader': 'فصل',
  '/research': 'پروژه',
}

const LEAF: Record<string, string> = {
  discharge: 'خلاصهٔ ترخیص',
  history: 'شرح حال',
}

// Segments that have no page of their own (skipped in the trail).
const NO_PAGE = new Set(['/academy/reader', '/study/personal-cases'])

export function breadcrumbsFor(pathname: string, lastTitle?: string | null): Crumb[] {
  const clean = pathname.replace(/\/+$/, '') || '/'
  if (clean === '/' || clean === '/login') return []
  const parts = clean.split('/').filter(Boolean)
  const crumbs: Crumb[] = [{ label: 'خانه', to: '/' }]
  let path = ''
  parts.forEach((seg, i) => {
    const parent = path || '/'
    path += '/' + seg
    if (NO_PAGE.has(path)) return
    let label = STATIC[path]
    if (!label) label = LEAF[seg] && i > 0 ? LEAF[seg] : DYNAMIC[parent] ?? decodeURIComponent(seg)
    crumbs.push({ label, to: path })
  })
  // A page-supplied title replaces the generic label of the dynamic segment
  // (e.g. «پرونده بیمار» → patient name), even under /discharge or /history.
  if (lastTitle) {
    const idx = crumbs.findIndex((c, i) => i > 0 && !STATIC[c.to] && !LEAF[c.to.split('/').pop() ?? ''])
    if (idx > 0) crumbs[idx] = { ...crumbs[idx], label: lastTitle }
  }
  return crumbs
}
