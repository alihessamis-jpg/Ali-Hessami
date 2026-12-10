import { describe, expect, it } from 'vitest'
import { looksLikeAsciiTree, parseAsciiTree } from './asciiTree'

const VASCULAR = [
  '                   بیماری عروقی کلیه',
  '                         │',
  '   ┌─────────────────────┼──────────────────────────┐',
  '   │                     │                          │',
  ' متابولیک/            آسیب اندوتلیال            سایر عروقی',
  ' گلومرولواسکولر       (TMA spectrum)',
  '   │                     │',
  ' Diabetic            ┌───┴────────────────┐    ┌───────┴────────┐',
  ' nephropathy         HUS/TTP            سایر TMA  Arterionephro-   Atheroembolic',
  ' (nodular KW)        (ADAMTS13,        Scleroderma  sclerosis      (cholesterol',
  '                     complement/        renal crisis (HTN)          emboli)',
].join('\n')

describe('parseAsciiTree', () => {
  it('reads which item hangs under which branch', () => {
    const map = parseAsciiTree(VASCULAR)
    expect(map).not.toBeNull()
    const root = map!.root
    expect(root.title).toBe('بیماری عروقی کلیه')
    expect(root.children.map((c) => c.title)).toEqual(['متابولیک/ گلومرولواسکولر', 'آسیب اندوتلیال (TMA spectrum)', 'سایر عروقی'])
    expect(root.children[0].body).toContain('Diabetic nephropathy')
    expect(root.children[1].children.map((c) => c.title)).toEqual(['HUS/TTP', 'سایر TMA'])
    const others = root.children[2].children.map((c) => c.title)
    expect(others).toHaveLength(2)
    expect(others[0].startsWith('Arterionephrosclerosis')).toBe(true)
    expect(others[1]).toBe('Atheroembolic (cholesterol emboli)')
  })

  it('keeps full-width lines under the tree as notes', () => {
    const text = [
      '        ریشه',
      '   ┌──────┴──────┐',
      '  الف           ب',
      '  یک            دو',
      '   │',
      '  تشخیص: این یک خط طولانی است که زیر همه می‌آید',
    ].join('\n')
    const map = parseAsciiTree(text)!
    expect(map.root.children.map((c) => c.title)).toEqual(['الف', 'ب'])
    expect(map.notes).toEqual(['تشخیص: این یک خط طولانی است که زیر همه می‌آید'])
  })

  it('returns null for code that is not a branching tree', () => {
    expect(looksLikeAsciiTree('const a = 1')).toBe(false)
    expect(parseAsciiTree('a │ b')).toBeNull()
  })
})
