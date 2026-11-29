// Nephron AI Multi-Engine — the assistant's retrieval tools in one
// provider-neutral (JSON-schema) definition, translated to each provider's
// native tool format. The tool *implementations* live in tools.ts and are the
// same whichever provider answers.

import type { ToolDef } from './providerTypes.ts'

export const TOOLS: ToolDef[] = [
  {
    name: 'search_library',
    description:
      "Full-text search of the user's textbook chapter notes (Persian translation with English medical terms). Returns passages, each with a source id to cite. Prefer English medical terms.",
    parameters: {
      type: 'object',
      properties: {
        terms: { type: 'array', items: { type: 'string' }, description: '1-4 short keywords' },
        chapter_only: { type: 'boolean', description: 'restrict to the chapter attached to this conversation' },
      },
      required: ['terms'],
    },
  },
  {
    name: 'search_cards',
    description: "Search the user's flashcards (front/back) made from the textbooks.",
    parameters: {
      type: 'object',
      properties: { terms: { type: 'array', items: { type: 'string' } } },
      required: ['terms'],
    },
  },
  {
    name: 'search_questions',
    description: "Search the user's board question bank (questions, options, answer and explanation).",
    parameters: {
      type: 'object',
      properties: { terms: { type: 'array', items: { type: 'string' } } },
      required: ['terms'],
    },
  },
  {
    name: 'chapter_outline',
    description:
      'List the sections (part_number, index, heading) of a chapter. Defaults to the chapter attached to this conversation; chapter_id from any search result also works. Use before read_section.',
    parameters: {
      type: 'object',
      properties: { chapter_id: { type: 'string' } },
    },
  },
  {
    name: 'read_section',
    description: 'Read one whole section of a chapter by index (from chapter_outline or a search result). Returns up to ~7000 characters with a source id.',
    parameters: {
      type: 'object',
      properties: {
        chapter_id: { type: 'string', description: 'defaults to the attached chapter' },
        part_number: { type: 'integer', description: 'part number for multi-part chapters; omit otherwise' },
        index: { type: 'integer' },
      },
      required: ['index'],
    },
  },
  {
    name: 'drug_reference',
    description:
      "Look up a drug by name (generic or trade name) in the user's drug reference: the full Harriet Lane Handbook 23rd ed. (2023) Chapter 30 monograph — how supplied, neonatal / infant / child / adult dosing, max doses, remarks, drug interactions, pregnancy/breastfeeding categories — plus the Chapter 31 kidney-failure table rows (eGFR → % of usual dose → interval, IHD/PD), each with book page numbers. Also includes the user's own hand-added entries. Call once per drug.",
    parameters: {
      type: 'object',
      properties: {
        medication: { type: 'string', description: 'generic or trade name in English, e.g. "ceftriaxone", "Lasix"' },
        section: {
          type: 'string',
          enum: ['all', 'dosing', 'neonatal', 'renal', 'interactions'],
          description: "'all' (default) returns the whole monograph; narrower sections save space",
        },
      },
      required: ['medication'],
    },
  },
  {
    name: 'search_formulary',
    description:
      'Search INSIDE every Harriet Lane drug monograph (and Chapter 31 renal rows) for words that must all appear, e.g. ["meningitis","neonate"], ["tacrolimus","fluconazole"] (interaction between two drugs), ["hyperkalemia"], ["CYP 450 3A4"]. Returns the matching drugs with an excerpt and page. Use it to find which drugs are used for an indication, or which monographs mention an interaction; then call drug_reference for the full monograph of the ones you need.',
    parameters: {
      type: 'object',
      properties: {
        terms: { type: 'array', items: { type: 'string' }, description: '1-4 English words or short phrases' },
        limit: { type: 'integer', description: 'max drugs to return (default 10, max 20)' },
      },
      required: ['terms'],
    },
  },
]

export const TOOL_NAMES = new Set(TOOLS.map((t) => t.name))

/** Gemini functionDeclarations (OpenAPI subset; drops keys Gemini rejects). */
export function toGeminiTools(tools: ToolDef[]) {
  return [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }]
}

/** OpenAI Chat Completions `tools` — also used by Groq and OpenRouter. */
export function toOpenAITools(tools: ToolDef[]) {
  return tools.map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.parameters } }))
}

/** Anthropic Messages `tools`. */
export function toAnthropicTools(tools: ToolDef[]) {
  return tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }))
}
