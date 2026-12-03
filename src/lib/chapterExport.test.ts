import { describe, expect, it } from 'vitest'
import { buildChapterExport, chapterExportFileName, cleanNoteForExport, clinicalSummaryToMarkdown } from './chapterExport'

describe('cleanNoteForExport', () => {
  it('rewrites Nephron note syntax into plain Markdown', () => {
    const note = [
      '## بخش ۱: مقدمه · Introduction {#ch74-s1}',
      '### ترجمه',
      'متن فارسی با eGFR {p.1756} و ادامه.',
      '> [!pearl] نکته‌ی مهم',
      '> [!flag] هشدار',
      '![نمای بیوپسی](figures/ch74-fig1.jpg){#ch74-fig1 .figure}',
      '### سؤال ۱ {#ch74-q1 .mcq}',
      '### توضیح ساده {.explain}',
      'ببینید [[#ch74-s1|بخش اول]].',
      '> [!answer] گزینه ب <a id="x"></a>',
    ].join('\n')
    const out = cleanNoteForExport(note)
    expect(out).toContain('## بخش ۱: مقدمه · Introduction\n')
    expect(out).not.toContain('ترجمه')
    expect(out).toContain('eGFR (p. 1756) و')
    expect(out).toContain('> **💎 Pearl:** نکته‌ی مهم')
    expect(out).toContain('> **🚩 Red flag:** هشدار')
    expect(out).toContain('*[Figure: نمای بیوپسی]*')
    expect(out).toContain('### سؤال ۱\n')
    expect(out).toContain('### توضیح ساده\n')
    expect(out).toContain('ببینید بخش اول.')
    expect(out).toContain('> **✅ پاسخ:** گزینه ب')
    expect(out).not.toContain('<a ')
    expect(out).not.toMatch(/\{[#.]/)
  })
})

describe('clinicalSummaryToMarkdown', () => {
  it('keeps the text and drops refs and tones', () => {
    const md = clinicalSummaryToMarkdown({ steps: [{ title: 'قدم ۱', tone: 'red', ref: 'x', items: [{ t: 'Check **K**', tag: 'red', ref: 'y' }] }] })
    expect(md).toContain('- قدم ۱')
    expect(md).toContain('🚩 Check **K**')
    expect(md).not.toContain('red')
  })
})

describe('buildChapterExport', () => {
  const chapter = { chapterNumber: 7, title: 'Nephrotic syndrome', startPage: 100, endPage: 130, partRoman: 'II', partTitle: 'Glomerular', note: 'متن فصل', clinicalSummary: null }
  it('uses the chapter note when there are no parts', () => {
    const md = buildChapterExport({ chapter, parts: [], bookTitle: 'Pediatric Nephrology · 8th' })
    expect(md).toMatch(/^# Pediatric Nephrology · 8th\n\n## Chapter 7: Nephrotic syndrome/)
    expect(md).toContain('pp. 100–130')
    expect(md).toContain('متن فصل')
  })
  it('includes every part in order', () => {
    const md = buildChapterExport({
      chapter: { ...chapter, note: null },
      parts: [
        { partNumber: 2, title: 'دوم', subtitle: null, note: 'B' },
        { partNumber: 1, title: 'اول', subtitle: null, note: 'A' },
      ],
      bookTitle: null,
    })
    expect(md.indexOf('بخش 1: اول')).toBeLessThan(md.indexOf('بخش 2: دوم'))
  })
})

describe('chapterExportFileName', () => {
  it('keeps only safe characters', () => {
    expect(chapterExportFileName('KDIGO 2025: Nephrotic/Children · 1st', 3, 'Steroid-sensitive (SSNS)')).toBe('KDIGO 2025 Nephrotic Children - Ch03 - Steroid-sensitive SSNS.md')
  })
})
