import { describe, expect, it } from 'vitest'
import { breadcrumbsFor } from './breadcrumbs'

const labels = (p: string, t?: string) => breadcrumbsFor(p, t).map((c) => c.label)

describe('breadcrumbsFor', () => {
  it('is empty on home', () => {
    expect(breadcrumbsFor('/')).toEqual([])
  })
  it('builds static trails', () => {
    expect(labels('/academy/review')).toEqual(['خانه', 'آکادمی', 'مرور کارت‌ها'])
    expect(labels('/consults/new')).toEqual(['خانه', 'مشاوره‌ها', 'مشاورهٔ جدید'])
  })
  it('labels ids and uses a page title', () => {
    expect(labels('/patients/abc')).toEqual(['خانه', 'بیماران', 'پرونده بیمار'])
    expect(labels('/patients/abc/discharge', 'Sara')).toEqual(['خانه', 'بیماران', 'Sara', 'خلاصهٔ ترخیص'])
    expect(labels('/academy/reader/x1', 'Nephrotic syndrome')).toEqual(['خانه', 'آکادمی', 'Nephrotic syndrome'])
  })
  it('links every crumb to its own path', () => {
    expect(breadcrumbsFor('/patients/abc/history').map((c) => c.to)).toEqual(['/', '/patients', '/patients/abc', '/patients/abc/history'])
  })
})
