// Nephron AI Multi-Engine — provider-neutral types.
//
// Everything in this folder except index.ts is plain TypeScript with no Deno
// globals or npm: imports at module level, so the same files run in the Edge
// Function (Deno) and in the vitest suite (Node) with mocked fetch / db.

export type ProviderId = 'gemini' | 'groq' | 'openrouter' | 'openai' | 'anthropic'
export type Mode = 'study' | 'patient' | 'general'
/** free = a free tier / free model (prompts may be used by the provider); paid = billed API. */
export type Tier = 'free' | 'paid'

export const PROVIDER_LABEL: Record<ProviderId, string> = {
  gemini: 'Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
}

/** JSON-schema tool, independent of any provider's wire format. */
export interface ToolDef {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface ToolCall {
  id: string
  name: string
  /** parsed arguments; `null` when the model produced unparseable JSON */
  args: Record<string, unknown> | null
  /** raw argument text (OpenAI-compatible providers) — echoed back verbatim */
  rawArgs?: string
}

export interface ToolResult {
  call: ToolCall
  output: unknown
  isError: boolean
}

export interface HistoryTurn {
  role: 'user' | 'assistant'
  text: string
}

export interface Usage {
  input: number
  output: number
  cacheRead: number
}
export const zeroUsage = (): Usage => ({ input: 0, output: 0, cacheRead: 0 })
export function addUsage(a: Usage, b: Partial<Usage>): Usage {
  return { input: a.input + (b.input ?? 0), output: a.output + (b.output ?? 0), cacheRead: a.cacheRead + (b.cacheRead ?? 0) }
}

/** What one model round produced. */
export interface RoundResult {
  text: string
  toolCalls: ToolCall[]
  /** '' = normal end, 'tool_calls', 'truncated', 'refusal' */
  stop: '' | 'tool_calls' | 'truncated' | 'refusal'
  usage: Partial<Usage>
}

export interface SessionInit {
  system: string
  history: HistoryTurn[]
  userTurn: string
  tools: ToolDef[]
  /** 'high' for patient mode (used by providers that support an effort knob) */
  effort: 'low' | 'medium' | 'high'
  maxOutputTokens: number
}

/**
 * One provider-native conversation. The provider-specific state (Gemini thought
 * signatures, OpenAI tool_call ids, Anthropic content blocks) never leaves the
 * session; a fallback always starts a brand-new session on the next provider
 * from the same SessionInit.
 */
export interface ChatSession {
  round(onDelta: (text: string) => void, signal: AbortSignal): Promise<RoundResult>
  submitToolResults(results: ToolResult[], note?: string): void
}

export interface JsonRequest {
  prompt: string
  schema: Record<string, unknown>
  maxOutputTokens: number
  /** optional system instruction */
  system?: string
  /** per-call timeout; non-streaming calls only return once the whole answer is ready */
  timeoutMs?: number
  /**
   * Short description of the expected JSON, sent INSTEAD of the full JSON
   * schema by providers that only take the schema as prompt text (Groq json
   * object mode). Native-schema providers ignore it.
   */
  schemaHint?: string
}
export interface TextRequest {
  prompt: string
  maxOutputTokens: number
  system?: string
  timeoutMs?: number
}

/** Non-streaming calls get at least this long (a long JSON answer arrives in one piece). */
export const ONE_SHOT_MIN_TIMEOUT_MS = 120_000
export interface OneShotResult {
  text: string
  usage: Partial<Usage>
}

/** A configured provider + one concrete model. */
export interface ProviderTarget {
  provider: ProviderId
  model: string
  tier: Tier
  /** chat with tools is possible (the assistant needs tools for grounding) */
  supportsTools: boolean
  /** how JSON output can be requested */
  jsonMode: 'schema' | 'object' | 'prompt'
  createSession(init: SessionInit): ChatSession
  generateJson(req: JsonRequest, signal: AbortSignal): Promise<OneShotResult>
  generateText(req: TextRequest, signal: AbortSignal): Promise<OneShotResult>
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

/** Reads a server-side setting (Deno.env.get in the function, a map in tests). */
export type EnvReader = (name: string) => string | undefined
