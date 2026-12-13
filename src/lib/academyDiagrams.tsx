import type { ComponentType } from 'react'
import { HusPathophysiologyDiagram } from '../components/academy/diagrams/HusPathophysiologyDiagram'
import { RtaDifferentiationDiagram } from '../components/academy/diagrams/RtaDifferentiationDiagram'
import { NephronLab } from '../components/academy/animations/NephronLab'
import { VurGrades } from '../components/academy/animations/VurGrades'
import { RaasFlow } from '../components/academy/animations/RaasFlow'
import { Countercurrent } from '../components/academy/animations/Countercurrent'
import type { AcademyTopic } from '../types/domain'

// Matched by name/category substring, the same way husWorkup.ts and
// examReadiness.ts match free-text topic names — there's no fixed taxonomy
// to key off of, so new diagrams just add an entry here.
const DIAGRAM_MATCHERS: Array<{ pattern: RegExp; component: ComponentType }> = [
  { pattern: /hemolytic uremic|\bHUS\b/i, component: HusPathophysiologyDiagram },
  { pattern: /renal tubular acidosis|\bRTA\b/i, component: RtaDifferentiationDiagram },
  // interactive animations (also in Academy → انیمیشن‌ها)
  { pattern: /vesicoureteral|vesico-ureteral|\bVUR\b|reflux/i, component: VurGrades },
  { pattern: /diuretic|bartter|gitelman|liddle|tubul(e|ar) (physiology|transport)/i, component: NephronLab },
  { pattern: /diabetes insipidus|concentrat|hyponatr|hypernatr|\bADH\b|vasopressin/i, component: Countercurrent },
  { pattern: /renin|angiotensin|\bRAAS\b|hypertension/i, component: RaasFlow },
]

export function getAcademyDiagram(topic: Pick<AcademyTopic, 'name' | 'category'>): ComponentType | null {
  const haystack = `${topic.name} ${topic.category ?? ''}`
  const match = DIAGRAM_MATCHERS.find((m) => m.pattern.test(haystack))
  return match?.component ?? null
}
