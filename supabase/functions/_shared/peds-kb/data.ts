/* eslint-disable @typescript-eslint/no-explicit-any */
// Pediatric Knowledge Base — data helpers (Supabase reads), shared by
// peds-kb-mcp, the assistant and the browser. Moved from peds-kb-mcp v4
// index.ts; the only change is that the Supabase client and the owner are
// parameters instead of module globals.
//
// `sb` is any supabase-js v2 client: the service-role client in peds-kb-mcp,
// the signed-in user's JWT client in the assistant and in the browser (RLS
// then keeps every query inside the user's own rows as well).
import * as C from "./calc.ts";

// deno-lint-ignore no-explicit-any
export type KbDb = any;
export interface KbCtx {
  sb: KbDb;
  owner: string;
}

export async function kb(ctx: KbCtx, q: string, kinds: string[] | null = null, k = 8) {
  const { data, error } = await ctx.sb.rpc("search_kb", { q, p_owner: ctx.owner, p_kinds: kinds, k });
  if (error) throw new Error(error.message);
  return (data ?? []).map((x: any) => ({ source: x.book_title, kind: x.kind, authority: x.authority, chapter: x.chapter_title, heading: x.heading, pages: x.page_from ? `${x.page_from}${x.page_to && x.page_to !== x.page_from ? "–" + x.page_to : ""}` : null, snippet: x.snippet?.replace(/<\/?span[^>]*>/g, "**"), text: x.content }));
}

export const LOCAL_ROUTES = /TOPICAL|OPHTHALMIC|OTIC|VAGINAL|TRANSDERMAL|DENTAL|IRRIGATION|INTRAOCULAR|RADIO|LOCAL ORAL/i;
export async function products(ctx: KbCtx, drug: string, route?: string) {
  const { data } = await ctx.sb.from("kb_formulary").select("generic_name,brand_names,dosage_form,strength_text,strength_value,strength_unit,per_volume_ml,scored,availability,route,access_level,access_note,irc_code,manufacturer")
    .eq("owner_id", ctx.owner).ilike("generic_name", `${drug.trim()}%`).neq("availability", "unavailable").order("dosage_form").limit(60);
  let rows = ((data ?? []) as C.Product[]).filter((p) => !p.route || !LOCAL_ROUTES.test(p.route));
  if (route) { const rr = rows.filter((p) => (p.route ?? "").toUpperCase().includes(route.toUpperCase()) || (route.toUpperCase() === "IV" && /INTRAVENOUS|PARENTERAL/i.test(p.route ?? ""))); if (rr.length) rows = rr; }
  return rows;
}

export async function drugRef(ctx: KbCtx, drug: string, k = 2, monoLen = 6000) {
  const { data } = await ctx.sb.rpc("search_drugs", { q: drug, k });
  const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ""));
  return (data ?? []).map((d: any) => clean({ medication: d.medication, drug_class: d.drug_class, trade_names: d.trade_names, indication: d.indication, pediatric_dose: d.pediatric_dose, dose_kg: d.dose_kg, neonatal_dose: d.neonatal_dose, meningitis_dose: d.meningitis_dose, max_dose: d.max_dose, frequency: d.frequency, renal_adjustment: d.renal_adjustment ?? d.adjusted_dose, renal_notes: d.renal_notes, interactions: d.interactions, how_supplied: d.how_supplied, notes: d.notes,
    monograph: d.monograph ? (d.monograph.length > monoLen ? d.monograph.slice(0, monoLen) + " …[truncated]" : d.monograph) : null,
    citation: [d.source, d.source_chapter, d.source_pages && (String(d.source_pages).startsWith("p") ? d.source_pages : "p. " + d.source_pages)].filter(Boolean).join(", ") }));
}

// kb_growth_lms is a shared reference table (no owner): ctx.owner is unused here.
export async function lms(ctx: KbCtx, ref: string, meas: string, sx: string, age: number) {
  // WHO 2006 switches from recumbent length to standing height at 2 y: never interpolate across that seam.
  const base = () => {
    let q = ctx.sb.from("kb_growth_lms").select("age_years,l,m,s").eq("reference", ref).eq("measurement", meas).eq("sex", sx);
    if (ref === "WHO2006" && (meas === "height" || meas === "bmi")) q = age < 2 ? q.lt("age_years", 2) : q.gte("age_years", 2);
    return q;
  };
  if (ref === "WHO2006" && (meas === "height" || meas === "bmi")) age = age < 2 ? Math.min(age, 1.998631) : Math.max(age, 2.001369);
  const [lo, hi] = await Promise.all([base().lte("age_years", age).order("age_years", { ascending: false }).limit(1), base().gte("age_years", age).order("age_years").limit(1)]);
  const a = lo.data?.[0], b = hi.data?.[0];
  if (!a || !b) return null;
  if (+a.age_years === +b.age_years) return { L: +a.l, M: +a.m, S: +a.s };
  const t = (age - a.age_years) / (b.age_years - a.age_years);
  const f = (x: number, y: number) => +x + (+y - +x) * t;
  return { L: f(a.l, b.l), M: f(a.m, b.m), S: f(a.s, b.s) };
}

// Textbook normal values: search only inside "Normal Reference Values" chapters, with full analyte names.
export const ANALYTE: Record<string, string> = { na: "sodium", k: "potassium", cl: "chloride", hco3: "bicarbonate", tco2: "bicarbonate", cr: "creatinine", scr: "creatinine", bun: "urea nitrogen BUN", urea: "urea", ca: "calcium", p: "phosphorus", phos: "phosphorus", mg: "magnesium", alb: "albumin", bs: "glucose", fbs: "glucose", ua: "uric acid", hb: "hemoglobin", plt: "platelet", pth: "parathyroid hormone PTH", osm: "osmolality" };
export async function refValues(ctx: KbCtx, analytes: string[]) {
  const { data: chs } = await ctx.sb.from("library_chapters").select("id,title,book_id").eq("owner_id", ctx.owner).or("title.ilike.%reference value%,title.ilike.%normal value%");
  if (!chs?.length) return [];
  const q = analytes.map((a) => ANALYTE[a.toLowerCase().trim()] ?? a).join(" ");
  const out: unknown[] = [];
  for (const ch of chs) {
    const { data } = await ctx.sb.rpc("search_library", { q, chapter: ch.id, k: 3 });
    for (const x of data ?? []) out.push({ source: x.book_title, chapter: x.chapter_title, heading: x.heading, pages: x.page_from ? `${x.page_from}${x.page_to && x.page_to !== x.page_from ? "–" + x.page_to : ""}` : null, text: String(x.content ?? "").slice(0, 2500) });
  }
  return out.slice(0, 4);
}
