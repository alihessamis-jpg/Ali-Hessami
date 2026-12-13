import { describe, expect, it } from 'vitest'
import { splitNoteBlocks } from './chapterNoteBlocks'

describe('splitNoteBlocks', () => {
  it('keeps a fenced mind map whole when a figure line sits inside it, and shows the figure after it', () => {
    const note = [
      '## بخش ۱ {#ch42-s1}',
      '```',
      'Mg physiology',
      '→ اختلالات (Table 1):',
      '![جدول ۱](figures/ch42-table1.jpg){#ch42-table1-img .figure}',
      '   TAL: FHHNC',
      '```',
      'بعد',
    ].join('\n')
    const blocks = splitNoteBlocks(note)
    expect(blocks.map((b) => b.kind)).toEqual(['prose', 'figure', 'prose'])
    const first = blocks[0] as { markdown: string }
    expect(first.markdown).toContain('TAL: FHHNC\n```')
    expect(first.markdown).not.toContain('figures/')
  })

  it('still turns a figure line outside code into a figure block', () => {
    const blocks = splitNoteBlocks('متن\n![شکل](figures/a.jpg){#a .figure}\nادامه')
    expect(blocks.map((b) => b.kind)).toEqual(['prose', 'figure', 'prose'])
  })
})
