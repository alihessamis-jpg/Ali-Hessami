import { describe, expect, it } from 'vitest'
import { extractClinicalSummary, parseChapterNoteForImport } from './chapterImport'

const frontMatter = `---
format: nephron-chapter-note/1.5
book: kidney-transplant-handbook
chapter: 14
title: پیوند و بیماری کبدی
language: fa
direction: rtl
---

`

describe('extractClinicalSummary', () => {
  it('pulls the JSON out and removes the block from the body', () => {
    const body = `متن فصل\n\n\`\`\`clinical-summary\n{"v":1,"title":"خلاصه"}\n\`\`\`\n`
    const result = extractClinicalSummary(body)
    expect(result.clinicalSummary).toEqual({ v: 1, title: 'خلاصه' })
    expect(result.body).toBe('متن فصل\n')
  })

  it('leaves a body without a block untouched', () => {
    const body = 'متن فصل\n'
    const result = extractClinicalSummary(body)
    expect(result.clinicalSummary).toBeUndefined()
    expect(result.body).toBe(body)
  })

  it('keeps invalid JSON in the body instead of failing', () => {
    const body = 'متن\n\n```clinical-summary\n{"v":1,\n```\n'
    const result = extractClinicalSummary(body)
    expect(result.clinicalSummary).toBeUndefined()
    expect(result.body).toBe(body)
  })

  it('ignores a block whose JSON is not an object', () => {
    const body = 'متن\n\n```clinical-summary\n[1,2]\n```\n'
    expect(extractClinicalSummary(body).clinicalSummary).toBeUndefined()
  })
})

describe('parseChapterNoteForImport with a clinical summary', () => {
  it('returns the summary and keeps it out of the imported note', () => {
    const raw = `${frontMatter}## بخش ۱: مقدمه {#ch14-s1}\n\nمتن.\n\n\`\`\`clinical-summary\n{"v":1,"title":"خلاصهٔ بالینی","bottomLine":"نکته"}\n\`\`\`\n`
    const parsed = parseChapterNoteForImport(raw)
    expect(parsed.clinicalSummary).toMatchObject({ title: 'خلاصهٔ بالینی' })
    expect(parsed.body).not.toContain('clinical-summary')
    expect(parsed.body).toContain('بخش ۱')
  })

  it('leaves clinicalSummary undefined for a note without a block', () => {
    const raw = `${frontMatter}## بخش ۱: مقدمه {#ch14-s1}\n\nمتن.\n`
    expect(parseChapterNoteForImport(raw).clinicalSummary).toBeUndefined()
  })
})
