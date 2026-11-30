// Conversation history as sent to the model — unchanged rules from index.ts:
// the last HISTORY_MESSAGES stored turns; a user turn is replayed as what the
// model saw then (meta.sent, already de-identified); history starts with a user turn.

import type { HistoryTurn } from '../_shared/ai/providerTypes.ts'

export const HISTORY_MESSAGES = 12

/** An ai_messages row as read back for the conversation history. */
export interface StoredMessage {
  role: 'user' | 'assistant'
  content: string
  meta?: { sent?: string } | null
}

export function buildHistory(prior: StoredMessage[], n = HISTORY_MESSAGES): HistoryTurn[] {
  const history: HistoryTurn[] = prior.slice(-n).map((m) => ({ role: m.role, text: String(m.role === 'user' ? (m.meta?.sent ?? m.content) : m.content) }))
  while (history.length && history[0].role !== 'user') history.shift()
  return history
}
