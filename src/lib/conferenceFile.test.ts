import { describe, expect, it } from 'vitest'
import { parseConferenceMeta, slideFileKind, slideTitleFromFileName } from './conferenceFile'

const file = (head: string) => `---\n${head}\n---\n\n# x\n`

describe('parseConferenceMeta', () => {
  it('reads a conference header', () => {
    const m = parseConferenceMeta(
      file('book_id: conf-2026-ttp-slides\nchapter: 1\nconference_title: TTP — aHUS: TMA\nconference_date: کنفرانس 2026\nconference_year: 2026')
    )
    expect(m.slug).toBe('conf-2026-ttp-slides')
    expect(m.title).toBe('TTP — aHUS: TMA')
    expect(m.year).toBe(2026)
    expect(m.chapterTitle).toBe('TTP — aHUS: TMA')
  })

  it('never accepts a textbook, guideline or header-less file', () => {
    expect(() => parseConferenceMeta(file('book_id: pediatric-nephrology-8e\nchapter: 1'))).toThrow()
    expect(() => parseConferenceMeta(file('chapter: 24'))).toThrow()
    expect(() => parseConferenceMeta('# note')).toThrow()
  })

  it('rejects another chapter number or a chapter part', () => {
    expect(() => parseConferenceMeta(file('book_id: conf-x\nchapter: 2'))).toThrow()
    expect(() => parseConferenceMeta(file('book_id: conf-x\nchapter: 1\nchapter_part: 2'))).toThrow()
  })
})

describe('slide files', () => {
  it('accepts zip, pdf and pptx only', () => {
    expect(slideFileKind('HUS.PDF', 10)).toBe('pdf')
    expect(slideFileKind('talk.pptx', 10)).toBe('pptx')
    expect(slideFileKind('slides.zip', 90 * 1024 * 1024)).toBe('zip')
    expect(() => slideFileKind('photo.png', 10)).toThrow()
    expect(() => slideFileKind('talk.ppt', 10)).toThrow()
    expect(() => slideFileKind('big.pdf', 51 * 1024 * 1024)).toThrow()
  })

  it('makes a readable title from the file name', () => {
    expect(slideTitleFromFileName('Nephrotic_syndrome v2.pdf')).toBe('Nephrotic syndrome v2')
    expect(slideTitleFromFileName('.pdf')).toBe('اسلایدها')
  })
})
