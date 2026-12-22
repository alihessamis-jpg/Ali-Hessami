// Persian ↔ English terms for the global search. Chapter notes are Persian
// with the medical terms kept in English, guidelines and StatPearls are in
// English: when a Persian query finds little, the search is run again with
// the English terms (and the other way round).

const PAIRS: [string, string][] = [
  ['سندرم نفروتیک', 'nephrotic syndrome'],
  ['نفروتیک', 'nephrotic'],
  ['مقاوم به استروئید', 'steroid-resistant'],
  ['حساس به استروئید', 'steroid-sensitive'],
  ['نارسایی حاد کلیه', 'acute kidney injury'],
  ['آسیب حاد کلیه', 'AKI'],
  ['بیماری مزمن کلیه', 'CKD'],
  ['نارسایی مزمن کلیه', 'CKD'],
  ['پیوند کلیه', 'kidney transplantation'],
  ['رد پیوند', 'rejection'],
  ['دیالیز صفاقی', 'peritoneal dialysis'],
  ['همودیالیز', 'hemodialysis'],
  ['دیالیز', 'dialysis'],
  ['عفونت ادراری', 'urinary tract infection'],
  ['ریفلاکس', 'vesicoureteral reflux'],
  ['هیدرونفروز', 'hydronephrosis'],
  ['سنگ کلیه', 'nephrolithiasis'],
  ['هماچوری', 'hematuria'],
  ['پروتئینوری', 'proteinuria'],
  ['فشار خون بالا', 'hypertension'],
  ['پرفشاری خون', 'hypertension'],
  ['اسیدوز توبولی', 'renal tubular acidosis'],
  ['اسیدوز', 'acidosis'],
  ['آلکالوز', 'alkalosis'],
  ['هیپوناترمی', 'hyponatremia'],
  ['هیپرناترمی', 'hypernatremia'],
  ['هیپوکالمی', 'hypokalemia'],
  ['هیپرکالمی', 'hyperkalemia'],
  ['هیپوکلسمی', 'hypocalcemia'],
  ['هیپرکلسمی', 'hypercalcemia'],
  ['هیپومنیزیمی', 'hypomagnesemia'],
  ['هیپوفسفاتمی', 'hypophosphatemia'],
  ['ریکتز', 'rickets'],
  ['دیابت بی‌مزه', 'diabetes insipidus'],
  ['گلومرولونفریت', 'glomerulonephritis'],
  ['نفریت لوپوسی', 'lupus nephritis'],
  ['لوپوس', 'lupus'],
  ['واسکولیت', 'vasculitis'],
  ['سندرم همولیتیک اورمیک', 'hemolytic uremic syndrome'],
  ['کلیه پلی‌کیستیک', 'polycystic kidney disease'],
  ['سیستینوز', 'cystinosis'],
  ['انوریزیس', 'enuresis'],
  ['شب‌ادراری', 'enuresis'],
  ['مثانه نوروژنیک', 'neurogenic bladder'],
  ['دریچه پیشابراه خلفی', 'posterior urethral valves'],
  ['بیوپسی کلیه', 'kidney biopsy'],
  ['ادم', 'edema'],
  ['کم‌خونی', 'anemia'],
  ['آنمی', 'anemia'],
  ['نوزاد', 'neonate'],
  ['ژنتیک', 'genetic'],
]

/** The query with each known Persian term replaced by its English one (or English → Persian); null when nothing to translate. */
export function translateQuery(q: string): string | null {
  const low = q.toLowerCase()
  let out = q
  let changed = false
  // longest terms first so "سندرم نفروتیک" wins over "نفروتیک"
  const sorted = [...PAIRS].sort((a, b) => b[0].length - a[0].length)
  for (const [fa, en] of sorted) {
    if (out.includes(fa)) {
      out = out.split(fa).join(` ${en} `)
      changed = true
    }
  }
  if (!changed) {
    for (const [fa, en] of [...PAIRS].sort((a, b) => b[1].length - a[1].length)) {
      if (low.includes(en.toLowerCase())) {
        out = out.replace(new RegExp(en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), ` ${fa} `)
        changed = true
        break
      }
    }
  }
  return changed ? out.replace(/\s+/g, ' ').trim() : null
}

/** Topic chips shown before typing. */
export const QUICK_TOPICS = [
  'سندرم نفروتیک مقاوم به استروئید',
  'aHUS',
  'RTA',
  'VUR',
  'CKD-MBD',
  'Hyponatremia',
  'Lupus nephritis',
  'Cystinosis',
  'PD peritonitis',
  'Rejection',
  'Nephrogenic DI',
  'IgA nephropathy',
]
