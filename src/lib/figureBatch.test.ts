import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { collectFigureFiles, matchFigureFiles } from './figureBatch'

describe('bulk figure upload', () => {
  it('keeps image bytes untouched and skips everything that is not an image', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71, 0, 1, 2, 255])
    const zip = new JSZip()
    zip.file('figures/ch24-info1.png', bytes)
    zip.file('note.md', '# x')
    zip.file('__MACOSX/figures/ch24-info1.png', 'junk')
    const packed = await zip.generateAsync({ type: 'arraybuffer' })
    const files = await collectFigureFiles([new File([packed], 'a.zip')])
    expect(files.map((f) => [f.name, f.type])).toEqual([['ch24-info1.png', 'image/png']])
    expect(new Uint8Array(await files[0].arrayBuffer())).toEqual(bytes)
  })

  it('matches by file name and never attaches an unrelated image', () => {
    const figs = [
      { id: 'ch24-info1-img', file: 'ch24-info1.png' },
      { id: 'ch24-info2-img', file: 'ch24-info2.png' },
    ]
    const pairs = matchFigureFiles(figs, [new File([], 'CH24-INFO2.PNG'), new File([], 'IMG_1.png')])
    expect(pairs.map((p) => p.figure.id)).toEqual(['ch24-info2-img'])
  })
})
