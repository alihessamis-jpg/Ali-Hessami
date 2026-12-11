// دستیار Nephron — the library-grounded assistant, on the Nephron AI Multi-Engine.
//
// Engines: provider-independent router (aiRouter.ts) over Gemini → Groq →
// OpenRouter → OpenAI by default (AI_PROVIDER_ORDER), with automatic fallback
// on rate limits / quota / 5xx / network errors / timeouts, cooldowns persisted
// in ai_provider_health, and paid usage guarded by costControl.ts. Anthropic
// is optional and only used when explicitly listed in AI_PROVIDER_ORDER.
// See docs/ai-multi-engine.md.
//
// POST (SSE stream) { conversationId?, mode, patientId?, chapterId?, topicId?, message, caseText?, debug? }
//   topicId: a Topic Hub topic — its linked chapters (chapter_topics) are searched first
//   events: meta · provider · step · delta · reset · final · sources · done · error
//   (`provider` is new and optional for clients: which engine is answering, and a
//    fallback notice when the previous one was limited)
// POST (JSON)       { action: 'flashcards', messageId }
// POST (JSON)       { action: 'transcribe', audio: <base64 WAV>, mimeType } -> { text }  (Gemini only)
// POST (JSON)       { action: 'translate', chapterId, partNumber?, sectionIdx, subIdx } -> { content, cached }
//
// Runs as the signed-in user (anon key + their JWT): every tool goes through
// the SECURITY INVOKER SQL functions from assistant_phase1_retrieval_migration.sql,
// so RLS keeps it inside the user's own library. All API keys are Supabase
// secrets and never reach the browser. The service-role key is used ONLY for
// the server-side bookkeeping tables (ai_provider_health, ai_usage_events).
//
// Privacy: the patient's name, code, bed and DOB are never sent to any model.
// The case summary comes from patient_context() (already de-identified) or from
// the physician's edited text; either way it is scrubbed here against the
// patient's real identifiers, then checked again right before any provider is
// called — if anything is still there the request is refused. Patient Mode is
// only routed to providers approved in AI_PATIENT_APPROVED_PROVIDERS that are
// paid (never a free tier); otherwise the request is stopped (privacyPolicy.ts).

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4'
import { buildTargets, failureMessage, routeChat, routeOneShot, routerConfigFromEnv, type RouterDeps } from '../_shared/ai/aiRouter.ts'
import { budgetConfigFromEnv, BudgetGuard, supabaseUsageStore } from '../_shared/ai/costControl.ts'
import { buildHistory, type StoredMessage } from './conversation.ts'
import { FLASHCARD_SCHEMA, flashcardPrompt, flashcardRows, parseFlashcards } from './flashcards.ts'
import { HealthStore, supabaseHealthBackend } from '../_shared/ai/providerHealth.ts'
import { PROVIDER_LABEL, type EnvReader, type FetchLike, type Mode, type ProviderTarget } from '../_shared/ai/providerTypes.ts'
import { eligibleTargets, extraIdentifierTokens, identifierTokens, leaks, maskFreeText, privacyPolicyFromEnv, scrub } from '../_shared/ai/privacyPolicy.ts'
import { SYSTEM_PROMPT, TUTOR_INSTRUCTIONS } from './prompt.ts'
import { geminiModels } from '../_shared/ai/providers/gemini.ts'
import { TOOL_NAMES, TOOLS } from '../_shared/ai/toolDefinitions.ts'
import { caseFromContext, citedSources, isUuid, NOT_FOUND, Registry, runTool, validateCitations, type Source } from './tools.ts'
import { transcribe } from './transcribe.ts'
import { defaultsLine, KB_TOOL_DEFS, KB_TOOL_NAMES, loadPatientDefaults, runPedsKbTool, type PatientDefaults } from './pedsKb.ts'

const env: EnvReader = (n) => Deno.env.get(n)
const fetchImpl: FetchLike = (u, i) => fetch(u, i)
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
// Server-side only: bookkeeping tables (no RLS policies → no client access).
const admin = SERVICE_ROLE_KEY ? createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } }) : null

const MAX_TOOL_ROUNDS = 10

// Library tools + the 12 Pediatric Knowledge Base tools (same code as peds-kb-mcp, run in-process)
const ALL_TOOLS = [...TOOLS, ...KB_TOOL_DEFS]
const ALL_TOOL_NAMES = new Set([...TOOL_NAMES, ...KB_TOOL_NAMES])

function log(msg: string, data?: unknown) {
  console.log(`[assistant] ${msg}`, data === undefined ? '' : JSON.stringify(data))
}

// ------------------------------------------------------------------ router setup
const ROUTER_CONFIG = routerConfigFromEnv(env)
const POLICY = privacyPolicyFromEnv(env)
let targetsCache: { at: number; targets: ProviderTarget[] } | null = null

async function routerDeps(): Promise<RouterDeps> {
  if (!targetsCache || Date.now() - targetsCache.at > 10 * 60_000) {
    const targets = await buildTargets(ROUTER_CONFIG, { env, fetch: fetchImpl, timeoutMs: ROUTER_CONFIG.timeoutMs, log })
    targetsCache = { at: Date.now(), targets }
    log('targets', targets.map((t) => ({ provider: t.provider, model: t.model, tier: t.tier, tools: t.supportsTools })))
  }
  return {
    targets: targetsCache.targets,
    config: ROUTER_CONFIG,
    policy: POLICY,
    health: new HealthStore(admin ? supabaseHealthBackend(admin) : null, Date.now, log),
    budget: new BudgetGuard(budgetConfigFromEnv(env), admin ? supabaseUsageStore(admin) : null, log),
    log,
  }
}

// ------------------------------------------------------------------ types
interface ChatBody {
  action?: undefined
  conversationId?: string | null
  mode?: Mode
  patientId?: string | null
  chapterId?: string | null
  topicId?: string | null
  message: string
  caseText?: string | null
  /** names / file numbers of a patient not in the patient list (a consult):
   *  scrubbed out before anything is sent, never stored or forwarded */
  identifiers?: string[]
  /** «حالت استاد»: Socratic teaching (study / general chats only) */
  tutor?: boolean
  debug?: boolean
}
interface FlashcardBody {
  action: 'flashcards'
  messageId: string
}
interface TranslateBody {
  action: 'translate'
  chapterId: string
  partNumber?: number | null
  sectionIdx: number
  subIdx: number
}
interface TranscribeBody {
  action: 'transcribe'
  audio: string
  mimeType?: string
}

function cors(): HeadersInit {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  }
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(), 'Content-Type': 'application/json' } })
}

// ------------------------------------------------------------------ chat (SSE)
async function handleChat(body: ChatBody, db: SupabaseClient, userId: string): Promise<Response> {
  const message = String(body.message ?? '').trim()
  if (!message) return json({ error: 'message is required' }, 400)
  if (message.length > 8000) return json({ error: 'message too long' }, 400)

  // ---- conversation (looked up first; a new one is created only once routing is possible)
  type Conv = { id: string; mode: Mode; patient_id: string | null; chapter_id: string | null; topic_id: string | null }
  let existing: Conv | null = null
  if (isUuid(body.conversationId)) {
    const { data, error } = await db.from('ai_conversations').select('id, mode, patient_id, chapter_id, topic_id').eq('id', body.conversationId).maybeSingle()
    if (error) return json({ error: error.message }, 500)
    if (!data) return json({ error: 'conversation not found' }, 404)
    existing = data
  }
  const mode: Mode = existing?.mode ?? (body.mode === 'patient' || body.mode === 'study' ? body.mode : 'general')

  // ---- engine eligibility for this mode (Patient Mode: approved paid providers only)
  const deps = await routerDeps()
  const { eligible } = eligibleTargets(deps.targets, mode, deps.policy, true)
  if (!eligible.length) {
    const code = mode === 'patient' && deps.targets.length ? 'patient_no_provider' : 'no_provider'
    log('no eligible engine', { mode, code })
    return json({ error: failureMessage(code, undefined, mode), code }, 503)
  }

  let conv: Conv
  if (existing) conv = existing
  else {
    const { data, error } = await db
      .from('ai_conversations')
      .insert({
        owner_id: userId,
        mode,
        patient_id: mode === 'patient' && isUuid(body.patientId) ? body.patientId : null,
        chapter_id: isUuid(body.chapterId) ? body.chapterId : null,
        topic_id: isUuid(body.topicId) ? body.topicId : null,
        title: message.replace(/\s+/g, ' ').slice(0, 70),
      })
      .select('id, mode, patient_id, chapter_id, topic_id')
      .single()
    if (error) return json({ error: error.message }, 500)
    conv = data
  }

  // ---- history + source registry
  const { data: prior, error: priorErr } = await db
    .from('ai_messages')
    .select('role, content, sources, meta')
    .eq('conversation_id', conv.id)
    .order('created_at', { ascending: true })
  if (priorErr) return json({ error: priorErr.message }, 500)
  const priorSources: Record<string, Source> = {}
  for (const m of prior ?? []) Object.assign(priorSources, m.sources ?? {})
  const reg = new Registry(priorSources)

  // ---- patient identifiers (only used to scrub; never sent anywhere)
  let idTokens: string[] = []
  let caseText = ''
  let redactions = 0
  if (conv.mode === 'patient' && conv.patient_id) {
    const { data: p } = await db.from('patients').select('name, code, bed, dob').eq('id', conv.patient_id).maybeSingle()
    if (p) idTokens = identifierTokens(p)
    if (typeof body.caseText === 'string' && body.caseText.trim()) {
      caseText = body.caseText.trim().slice(0, 12000)
    } else if ((prior ?? []).length === 0) {
      const { data: ctx } = await db.rpc('patient_context', { patient: conv.patient_id })
      caseText = caseFromContext(ctx)
    }
  } else if (typeof body.caseText === 'string' && body.caseText.trim()) {
    caseText = body.caseText.trim().slice(0, 12000)
  }
  // a consult patient who is not in the patient list: scrub what the browser
  // says identifies them too (added to, never replacing, the chart's tokens)
  const extraIds = extraIdentifierTokens(body.identifiers)
  if (extraIds.length) idTokens = [...new Set([...idTokens, ...extraIds])]

  // patient mode: chart numbers that pre-fill the peds-KB calculators (no identifiers)
  let kbDefaults: PatientDefaults | null = null
  if (conv.mode === 'patient' && conv.patient_id) {
    try {
      kbDefaults = await loadPatientDefaults(db, conv.patient_id)
    } catch (e) {
      log('patient defaults failed', { message: (e as Error).message })
    }
  }

  // chapter context
  let chapterLine = ''
  if (conv.chapter_id) {
    const { data: ch } = await db.from('library_chapters').select('chapter_number, title, library_books(title)').eq('id', conv.chapter_id).maybeSingle()
    if (ch) {
      const book = (ch as { library_books?: { title?: string | null } | null }).library_books?.title ?? ''
      chapterLine = `ATTACHED CHAPTER: ${book} · Ch ${ch.chapter_number} — ${ch.title}. Use chapter_outline / read_section for it (no chapter_id needed), plus search_library for wider context.`
    }
  }

  // Topic Hub topic context: name + its linked chapters (searched first)
  let topicLine = ''
  let topicChapterIds: string[] = []
  if (conv.topic_id) {
    const { data: t } = await db.from('academy_topics').select('name, category').eq('id', conv.topic_id).maybeSingle()
    const { data: links } = await db
      .from('chapter_topics')
      .select('chapter_id, library_chapters(chapter_number, title, library_books(title))')
      .eq('topic_id', conv.topic_id)
    const rows = (links ?? []) as unknown as {
      chapter_id: string
      library_chapters: { chapter_number: number; title: string; library_books: { title: string } | null } | null
    }[]
    topicChapterIds = rows.map((r) => r.chapter_id)
    if (t) {
      const list = rows
        .map((r) => `${r.library_chapters?.library_books?.title ?? ''} · Ch ${r.library_chapters?.chapter_number ?? '?'} — ${r.library_chapters?.title ?? ''} [chapter_id ${r.chapter_id}]`)
        .join('\n')
      topicLine = `TOPIC (Topic Hub): ${t.name}${t.category ? ` — ${t.category}` : ''}. Answer in the context of this topic. search_library already returns passages from its linked chapters first; use chapter_outline / read_section with these chapter_ids for depth:\n${list || '(no chapters linked)'}`
    }
  }

  const contextParts: string[] = []
  if (conv.mode === 'patient') {
    contextParts.push(
      caseText
        ? `PATIENT CASE (de-identified, reviewed by the physician):\n${caseText}`
        : (prior ?? []).length
          ? 'PATIENT CASE: as given earlier in this conversation.'
          : 'PATIENT CASE: (none given — ask for the case details if needed)',
    )
  }
  if (kbDefaults) {
    const line = defaultsLine(kbDefaults)
    if (line) contextParts.push(line)
  }
  if (topicLine) contextParts.push(topicLine)
  if (chapterLine) contextParts.push(chapterLine)
  if (!contextParts.length) contextParts.push('No chapter attached: search the whole library.')
  contextParts.push(`MODE: ${conv.mode}`)
  // tutor instructions go only on the current turn (history replays meta.sent without them)
  const tutor = body.tutor === true && conv.mode !== 'patient'

  const s1 = scrub(`${contextParts.join('\n\n')}\n\nUSER: ${message}`, idTokens)
  redactions += s1.hits
  if (conv.mode === 'patient') {
    const m1 = maskFreeText(s1.text)
    s1.text = m1.text
    redactions += m1.hits
  }
  const userTurn = s1.text

  const history = buildHistory((prior ?? []) as StoredMessage[])

  // ---- last-line privacy check over everything that will leave the server
  // (the same payload goes to whichever provider ends up answering)
  const outgoing = JSON.stringify({ history, userTurn })
  const leaked = leaks(outgoing, idTokens)
  const privacy = { identifiers_checked: idTokens.length, redactions, leaked: leaked.length }
  log('privacy check', { conversation: conv.id, ...privacy })
  if (leaked.length) return json({ error: 'privacy check failed: identifiers still present; request not sent' }, 422)

  // store the user turn now (display text = the question; meta.sent = what the model saw)
  await db.from('ai_messages').insert({
    conversation_id: conv.id,
    role: 'user',
    content: message,
    meta: { sent: userTurn, case: caseText ? scrub(caseText, idTokens).text : undefined, tutor: tutor || undefined },
  })

  const enc = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
      const steps: string[] = []
      const step = (t: string) => {
        steps.push(t)
        send('step', { text: t })
      }
      send('meta', {
        conversationId: conv.id,
        mode: conv.mode,
        model: eligible[0].model,
        provider: eligible[0].provider,
        privacy,
        ...(body.debug ? { payloadPreview: userTurn.slice(0, 4000) } : {}),
      })

      try {
        const ctx = { db, reg, chapterId: conv.chapter_id, topicChapterIds, step }
        const out = await routeChat(deps, {
          mode: conv.mode,
          init: {
            system: SYSTEM_PROMPT,
            history,
            userTurn: tutor ? `${TUTOR_INSTRUCTIONS}\n\n${userTurn}` : userTurn,
            tools: ALL_TOOLS,
            effort: conv.mode === 'patient' ? 'high' : 'medium',
            maxOutputTokens: 16000,
          },
          maxToolRounds: MAX_TOOL_ROUNDS,
          runTool: (name, args) =>
            KB_TOOL_NAMES.has(name)
              ? runPedsKbTool(name, args, { db, owner: userId, reg, defaults: kbDefaults, step, scrub: (t) => scrub(t, idTokens).text })
              : runTool(name, args, ctx),
          toolNames: ALL_TOOL_NAMES,
          send,
          step,
          ownerId: userId,
          conversationId: conv.id,
        })
        if (!out.ok) {
          log('route failed', { conversation: conv.id, code: out.code, attempts: out.attempts })
          send('error', { message: out.message })
          return
        }

        // drop citation ids the model invented; keep only registered ones
        let finalText = validateCitations(out.text, reg)
        if (!finalText.trim()) finalText = out.stop === 'refusal' ? 'این درخواست پاسخ داده نشد.' : NOT_FOUND
        const sources = citedSources(finalText, reg)
        const engine = { provider: out.target.provider, label: PROVIDER_LABEL[out.target.provider], model: out.target.model, fallback: out.fellBack }

        const { data: saved } = await db
          .from('ai_messages')
          .insert({
            conversation_id: conv.id,
            role: 'assistant',
            content: finalText,
            sources,
            meta: {
              model: out.target.model,
              provider: out.target.provider,
              fallback: out.fellBack || undefined,
              attempts: out.attempts,
              steps,
              usage: out.usage,
              cost_usd: out.costUsd || undefined,
              stop: out.stop || undefined,
            },
          })
          .select('id')
          .single()
        await db.from('ai_conversations').update({ updated_at: new Date().toISOString() }).eq('id', conv.id)

        send('final', { text: finalText })
        send('sources', { sources })
        send('done', { messageId: saved?.id ?? null, conversationId: conv.id, stop: out.stop || null, ...engine })
      } catch (e) {
        console.error('[assistant] error', e)
        send('error', { message: 'خطای داخلی سرور؛ دوباره امتحان کنید.' })
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: { ...cors(), 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' },
  })
}

// ------------------------------------------------------------------ translate
const TRANSLATE_PROMPT = `Translate the following passage from a clinical practice guideline into fluent, precise Persian for a pediatric nephrology fellow.
Rules:
- Keep in English, exactly as written: medical terms and disease names, drug and gene names, abbreviations, lab tests, numbers, units, doses, statement labels (e.g. "Recommendation 2.6.1", "Practice Point 5.12.3.1", "Key Action Statement 3B"), evidence grades such as (1B) or (2C), and trial or score names.
- Keep the Markdown structure (headings, **bold**, lists, tables, > blockquotes) and keep every {p.N} page marker where it is.
- Translate everything else; do not summarize, omit, add or comment.
- Output only the translation.

PASSAGE:
`

async function sha1(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function handleTranslate(body: TranslateBody, db: SupabaseClient, userId: string): Promise<Response> {
  if (!isUuid(body.chapterId) || !Number.isInteger(body.sectionIdx) || !Number.isInteger(body.subIdx)) {
    return json({ error: 'chapterId, sectionIdx and subIdx required' }, 400)
  }
  const part = Number.isInteger(body.partNumber) ? (body.partNumber as number) : 0
  let q = db.from('library_chunks').select('content').eq('chapter_id', body.chapterId).eq('section_idx', body.sectionIdx).eq('sub_idx', body.subIdx)
  q = part ? q.eq('part_number', part) : q.is('part_number', null)
  const { data: chunk, error } = await q.maybeSingle()
  if (error) return json({ error: error.message }, 500)
  if (!chunk) return json({ error: 'passage not found' }, 404)
  const source = String(chunk.content)
  const hash = await sha1(source)

  const { data: existing } = await db
    .from('library_chunk_translations')
    .select('content, source_hash')
    .eq('chapter_id', body.chapterId)
    .eq('part_number', part)
    .eq('section_idx', body.sectionIdx)
    .eq('sub_idx', body.subIdx)
    .maybeSingle()
  if (existing && existing.source_hash === hash) return json({ content: existing.content, cached: true })

  // library text only (no patient data) → study-mode routing
  const prompt = TRANSLATE_PROMPT + source
  const r = await routeOneShot(await routerDeps(), {
    mode: 'study',
    action: 'translate',
    run: (t, signal) => t.generateText({ prompt, maxOutputTokens: 8000 }, signal),
    validate: (text) => text.trim() || null,
    ownerId: userId,
    conversationId: null,
  })
  if (!r.ok) return json({ error: r.message }, 502)
  const text = r.value.trim()
  const { error: saveError } = await db.from('library_chunk_translations').upsert(
    {
      owner_id: userId,
      chapter_id: body.chapterId,
      part_number: part,
      section_idx: body.sectionIdx,
      sub_idx: body.subIdx,
      source_hash: hash,
      content: text,
      model: r.target.model,
    },
    { onConflict: 'chapter_id,part_number,section_idx,sub_idx' },
  )
  if (saveError) return json({ error: saveError.message }, 500)
  return json({ content: text, cached: false })
}

// ------------------------------------------------------------------ flashcards
async function handleFlashcards(body: FlashcardBody, db: SupabaseClient, userId: string): Promise<Response> {
  if (!isUuid(body.messageId)) return json({ error: 'messageId required' }, 400)
  const { data: m, error } = await db.from('ai_messages').select('content, sources, role, conversation_id').eq('id', body.messageId).maybeSingle()
  if (error) return json({ error: error.message }, 500)
  if (!m || m.role !== 'assistant') return json({ error: 'message not found' }, 404)
  const sources = Object.values((m.sources ?? {}) as Record<string, Source>).filter((s) => s.chapterId)
  if (!sources.length) return json({ error: 'این پاسخ منبعی از فصل‌های کتاب ندارد؛ کارت ساخته نشد.' }, 422)

  // the answer may come from a patient conversation → same routing policy as that conversation
  const { data: conv } = await db.from('ai_conversations').select('mode').eq('id', m.conversation_id).maybeSingle()
  const mode: Mode = conv?.mode === 'patient' || conv?.mode === 'study' ? conv.mode : 'general'

  const prompt = flashcardPrompt(m.content, sources)
  const r = await routeOneShot(await routerDeps(), {
    mode,
    action: 'flashcards',
    run: (t, signal) => t.generateJson({ prompt, schema: FLASHCARD_SCHEMA, maxOutputTokens: 8000 }, signal),
    validate: parseFlashcards,
    ownerId: userId,
    conversationId: m.conversation_id,
  })
  if (!r.ok) return json({ error: r.message }, 502)
  const rows = flashcardRows(r.value, sources, userId)
  if (!rows.length) return json({ error: 'کارتی ساخته نشد.' }, 422)
  const { error: insErr } = await db.from('library_cards').insert(rows)
  if (insErr) return json({ error: insErr.message }, 500)
  return json({ created: rows.length, provider: r.target.provider, model: r.target.model })
}

// ------------------------------------------------------------------ entry
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors() })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return json({ error: 'Missing Authorization header' }, 401)
  const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: authHeader } } })
  const {
    data: { user },
  } = await db.auth.getUser()
  if (!user) return json({ error: 'Not authenticated' }, 401)

  let body: ChatBody | FlashcardBody | TranscribeBody | TranslateBody
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Invalid JSON body' }, 400)
  }
  if (body.action === 'transcribe') {
    const [status, out] = await transcribe(body, {
      apiKey: env('GEMINI_API_KEY'),
      models: () => geminiModels({ env, fetch: fetchImpl, log }),
      fetch: fetchImpl,
      log,
      groq: { apiKey: env('GROQ_API_KEY'), model: env('GROQ_TRANSCRIBE_MODEL'), baseUrl: env('GROQ_BASE_URL') },
    })
    return json(out, status)
  }
  if (body.action === 'flashcards') return handleFlashcards(body, db, user.id)
  if (body.action === 'translate') return handleTranslate(body, db, user.id)
  return handleChat(body as ChatBody, db, user.id)
})
