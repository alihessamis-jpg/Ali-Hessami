import { describe, expect, it } from 'vitest'
import { parseQuickMeds } from './quickMeds'

const row = (name: string, dose = '', route = '', freq = '', notes = '') => ({ name, dose, route, freq, notes })

describe('parseQuickMeds', () => {
  it('reads a typed list separated by commas or new lines', () => {
    expect(parseQuickMeds('Prednisolone 40 mg PO daily, Enalapril 2.5 mg PO BID\nFurosemide 1 mg/kg IV q12h')).toEqual([
      row('Prednisolone', '40 mg', 'PO', 'daily'),
      row('Enalapril', '2.5 mg', 'PO', 'BID'),
      row('Furosemide', '1 mg/kg', 'IV', 'q12h'),
    ])
  })

  it('splits a dictation without commas at the next drug name followed by a dose', () => {
    expect(parseQuickMeds('Prednisolone 40 mg PO daily Enalapril 2.5 mg PO BID')).toEqual([
      row('Prednisolone', '40 mg', 'PO', 'daily'),
      row('Enalapril', '2.5 mg', 'PO', 'BID'),
    ])
  })

  it('understands glued units and different frequency spellings', () => {
    expect(parseQuickMeds('Amlodipine 2.5mg po qd; Cefixime 8 mg/kg/day PO every 12 hours; Calcium carbonate 250 mg three times daily')).toEqual([
      row('Amlodipine', '2.5 mg', 'PO', 'daily'),
      row('Cefixime', '8 mg/kg/day', 'PO', 'q12h'),
      row('Calcium carbonate', '250 mg', '', 'TID'),
    ])
  })

  it('reads Persian numbers, units, routes and frequencies', () => {
    expect(parseQuickMeds('Prednisolone چهل میلی‌گرم خوراکی روزی یک بار، Enalapril دو و نیم میلی گرم روزی دو بار')).toEqual([
      row('Prednisolone', '40 mg', 'PO', 'daily'),
      row('Enalapril', '2.5 mg', '', 'BID'),
    ])
    expect(parseQuickMeds('Ceftriaxone ۵۰ میلی‌گرم بر کیلوگرم وریدی هر ۲۴ ساعت')).toEqual([row('Ceftriaxone', '50 mg/kg', 'IV', 'q24h')])
  })

  it('keeps words it does not understand as notes, and never invents a dose', () => {
    expect(parseQuickMeds('Prednisolone 60 mg/m2 PO daily for 4 weeks')).toEqual([row('Prednisolone', '60 mg/m2', 'PO', 'daily', 'for 4 weeks')])
    expect(parseQuickMeds('Paracetamol PO PRN')).toEqual([row('Paracetamol', '', 'PO', 'PRN')])
    expect(parseQuickMeds('Ferrous sulfate 3 mg/kg PO daily PRN')).toEqual([row('Ferrous sulfate', '3 mg/kg', 'PO', 'daily PRN')])
  })

  it('returns nothing for empty input', () => {
    expect(parseQuickMeds('  ،  ')).toEqual([])
  })
})
