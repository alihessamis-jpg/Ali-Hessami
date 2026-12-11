/* eslint-disable @typescript-eslint/no-explicit-any */
// Nephron — Pediatric Knowledge Base MCP server (پایگاه دانش اطفال)
// Streamable HTTP MCP (JSON responses). Auth: Bearer key, x-api-key header, or ?key= query.
// The tools, calculators and data helpers live in ../_shared/peds-kb/ so the
// in-app assistant and the browser run exactly the same code.
import { createClient } from "npm:@supabase/supabase-js@2";
import { KB_TOOLS, SOURCE_RULES, runKbTool } from "../_shared/peds-kb/tools.ts";

const SB = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
// Keys live hashed in kb_mcp_keys; each key maps to one Nephron owner.
const keyCache = new Map<string, { owner: string; at: number }>();
async function authorize(key: string | null | undefined) {
  if (!key) return null;
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)))).map((b) => b.toString(16).padStart(2, "0")).join("");
  const hit = keyCache.get(hash);
  if (hit && Date.now() - hit.at < 300_000) return hit.owner;
  const { data } = await SB.from("kb_mcp_keys").select("owner_id").eq("key_hash", hash).eq("revoked", false).maybeSingle();
  if (!data) return null;
  keyCache.set(hash, { owner: data.owner_id, at: Date.now() });
  return data.owner_id as string;
}
const SERVER = { name: "nephron-peds-kb", version: "0.3.0" };

const PROMPTS = [{ name: "peds_consult", description: "Pediatric consult using Nephron sources with citations", arguments: [{ name: "question", required: true }] }];

// ---------------- MCP plumbing ----------------
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-api-key, content-type, mcp-session-id, mcp-protocol-version", "Access-Control-Allow-Methods": "POST, GET, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function handle(msg: any, owner: string) {
  const { id, method, params } = msg;
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  const err = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
  switch (method) {
    case "initialize":
      return ok({ protocolVersion: params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {}, prompts: {} }, serverInfo: SERVER, instructions: SOURCE_RULES });
    case "ping": return ok({});
    case "tools/list": return ok({ tools: KB_TOOLS });
    case "prompts/list": return ok({ prompts: PROMPTS });
    case "prompts/get":
      return ok({ messages: [{ role: "user", content: { type: "text", text: `${SOURCE_RULES}\n\nUse kb_search first, then the calculators as needed. Answer in Persian with English medical terms, cite every source with pages.\n\nQuestion: ${params?.arguments?.question ?? ""}` } }] });
    case "tools/call": {
      const name = params?.name;
      if (!KB_TOOLS.some((t) => t.name === name)) return err(-32602, `Unknown tool ${name}`);
      const t0 = Date.now();
      try {
        const result = await runKbTool(name, params.arguments ?? {}, { sb: SB, owner });
        SB.from("kb_mcp_log").insert({ tool: name, args: params.arguments, ok: true, ms: Date.now() - t0 }).then(() => {});
        return ok({ content: [{ type: "text", text: JSON.stringify(result, null, 1) }], structuredContent: result });
      } catch (e) {
        SB.from("kb_mcp_log").insert({ tool: name, args: params.arguments, ok: false, ms: Date.now() - t0 }).then(() => {});
        return ok({ content: [{ type: "text", text: `Error: ${(e as Error).message}` }], isError: true });
      }
    }
    default:
      return id === undefined ? null : err(-32601, `Method not found: ${method}`);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const url = new URL(req.url);
  const given = url.searchParams.get("key") ?? req.headers.get("x-api-key") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const owner = await authorize(given);
  if (!owner) return json({ error: "unauthorized" }, 401);
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: CORS });
  let body: any;
  try { body = await req.json(); } catch { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400); }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handle(m, owner)))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202, headers: CORS });
  }
  const res = await handle(body, owner);
  return res ? json(res) : new Response(null, { status: 202, headers: CORS });
});
