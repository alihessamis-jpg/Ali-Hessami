/* eslint-disable @typescript-eslint/no-explicit-any */
// Pediatric Knowledge Base — the 12 tools (definitions + handlers), shared by
// peds-kb-mcp (MCP server, already connected to Claude: names, schemas and
// outputs must stay exactly as they were in v4), the in-app assistant, and
// the browser («پایگاه دانش اطفال»). Moved from peds-kb-mcp v4 index.ts; the
// only change is that the Supabase client and owner arrive in `ctx`.
import * as C from "./calc.ts";
import { drugRef, kb, lms, products, refValues, type KbCtx } from "./data.ts";

export const SOURCE_RULES = `Source hierarchy (highest first): 1 center_protocol (پروتکل مرکز) → 2 domestic_protocol (پروتکل کشوری/وزارت بهداشت) → 3 pharmacopoeia (فارماکوپه ایران) → 4 guideline (KDIGO, AAP, IDSA…) → 5 textbook (Nelson, Harriet Lane…).
When sources disagree, follow the higher one and say that the lower one differs. Cite book/protocol title and pages for every clinical statement. Calculators return arithmetic only; the clinician confirms every dose and order.
Iranian products come from the official Iran Drug List (IDL, Iran FDA): being listed does not guarantee the product is in stock.`;

// ---------------- tool definitions ----------------
const S = (props: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties: props, required, additionalProperties: false });
const n = (d: string) => ({ type: "number", description: d });
const sex = { type: "string", enum: ["M", "F"] };

export const KB_TOOLS = [
  { name: "kb_search", description: "Search Nephron's knowledge base (center & domestic protocols, Iranian pharmacopoeia, guidelines, textbooks incl. Nelson and Harriet Lane). Results are ordered by source authority, then relevance, with page citations. Use before any clinical recommendation. English or Persian queries.",
    inputSchema: S({ query: { type: "string" }, kinds: { type: "array", items: { type: "string", enum: ["center_protocol", "domestic_protocol", "pharmacopoeia", "guideline", "book"] } }, limit: { type: "integer", minimum: 1, maximum: 25 } }, ["query"]) },
  { name: "drug_lookup", description: "Drug monograph from Nephron's reference (Harriet Lane–based: pediatric/neonatal/meningitis doses, max dose, renal adjustment, interactions, page citations) plus the dosage forms and strengths on the Iran Drug List (IDL).",
    inputSchema: S({ drug: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 5 } }, ["drug"]) },
  { name: "dose_calculate", description: "Weight-based dose arithmetic with max-dose caps, then converts to mL or tablets for each Iranian (IDL) product. Give the dose rule from drug_lookup or a protocol. Returns the reference text for cross-checking and renal guidance if eGFR is given.",
    inputSchema: S({ weight_kg: n("Dosing weight"), dose_per_kg: n("Dose per kg (in `unit`)"), basis: { type: "string", enum: ["per_dose", "per_day"] }, frequency_per_day: n("Doses per day, e.g. 3 for q8h"), max_single: n("Max single dose"), max_daily: n("Max daily dose"), unit: { type: "string", default: "mg" }, drug: { type: "string", description: "Generic name, to fetch products and reference" }, route: { type: "string", description: "ORAL, IV, RECTAL… to limit products" }, egfr: n("mL/min/1.73m², for renal adjustment text") },
      ["weight_kg", "dose_per_kg", "basis", "frequency_per_day"]) },
  { name: "prescription_draft", description: "Draft a bilingual prescription (English drug lines + Persian instructions, نسخه) from dose rules, choosing the Iranian (IDL) product with the smallest rounding error. Draft only — must be checked and signed by the physician.",
    inputSchema: S({ weight_kg: n("Patient weight"), items: { type: "array", items: S({ drug: { type: "string" }, dose_per_kg: { type: "number" }, basis: { type: "string", enum: ["per_dose", "per_day"] }, frequency_per_day: { type: "number" }, max_single: { type: "number" }, max_daily: { type: "number" }, unit: { type: "string" }, preferred_form: { type: "string", description: "e.g. syrup, suspension, tablet, drop, vial" }, duration_days: { type: "number" }, route: { type: "string", description: "ORAL, IV, RECTAL…" } }, ["drug", "dose_per_kg", "basis", "frequency_per_day"]) } }, ["weight_kg", "items"]) },
  { name: "egfr_calculate", description: "Pediatric eGFR: bedside Schwartz, CKiD U25 creatinine, CKiD U25 cystatin C, combined; KDIGO G category.",
    inputSchema: S({ age_years: n("Age in years (decimals ok)"), sex, height_cm: n("Height cm"), scr_mg_dl: n("Serum creatinine mg/dL"), cystatin_c_mg_l: n("Cystatin C mg/L") }, ["age_years", "sex", "height_cm"]) },
  { name: "body_size", description: "BSA (Mosteller) and BMI.", inputSchema: S({ weight_kg: n("kg"), height_cm: n("cm") }, ["weight_kg", "height_cm"]) },
  { name: "fluid_calculate", description: "Maintenance fluids (Holliday–Segar), dehydration deficit replacement plan, bolus volume; Persian clinical note.",
    inputSchema: S({ weight_kg: n("kg"), dehydration_percent: n("e.g. 5, 10"), bolus_ml_per_kg: n("e.g. 10 or 20") }, ["weight_kg"]) },
  { name: "renal_electrolyte_calculate", description: "Any of: anion gap (albumin-corrected, interpretation, delta ratio when AG is high), urine anion gap, Winter's formula, corrected Ca, glucose-corrected Na, serum osmolality/osmolal gap, FENa, FEUrea, TTKG, TRP & TmP/GFR, UPCR, UCa/Cr, free-water deficit, Na deficit. Accepts Urea (Iranian labs) or BUN. Supply only what you have.",
    inputSchema: S({ na: n("mmol/L"), k: n("mmol/L"), cl: n("mmol/L"), hco3: n("mmol/L"), paco2: n("mmHg"), albumin_g_dl: n(""), ca_mg_dl: n(""), phos: n("serum phosphate mg/dL"), glucose_mg_dl: n(""), urea_mg_dl: n("serum urea"), bun_mg_dl: n(""), scr_mg_dl: n("serum creatinine"), measured_osm: n("serum mOsm/kg"), una: n("urine Na"), uk: n("urine K"), ucl: n("urine Cl"), ucr_mg_dl: n("urine creatinine"), uurea: n("urine urea (same unit as purea)"), purea: n("plasma urea"), uosm: n("urine osm"), uphos: n("urine phosphate mg/dL"), uprot_mg_dl: n("urine protein"), uca_mg_dl: n("urine calcium"), weight_kg: n(""), target_na: n("") }) },
  { name: "growth_assess", description: "WHO growth z-scores and percentiles (WHO 2006 for 0–5 y, WHO 2007 for 5–19 y): weight-, length/height-, BMI-, head circumference-for-age with classification; mid-parental height.",
    inputSchema: S({ sex, age_years: n("Age in years (use age_days for infants)"), age_days: n("Age in days"), weight_kg: n(""), height_cm: n("Length or height"), measured_lying: { type: "boolean", description: "true if recumbent length" }, ofc_cm: n("Head circumference"), father_height_cm: n(""), mother_height_cm: n("") }, ["sex"]) },
  { name: "development_check", description: "Developmental milestones expected by age (corrected for prematurity) and red flags, from the milestone table; falls back to textbook search.",
    inputSchema: S({ age_months: n("Chronological age in months"), gestational_weeks: n("GA at birth if preterm") }, ["age_months"]) },
  { name: "lab_interpret", description: "Interpret a lab panel against the center's age/sex reference ranges (kb_lab_ranges) with high/low/critical flags, then runs derived calculations (AG, corrected Ca, osmolality, eGFR). When no center range exists it says so and returns the textbook 'Normal Reference Values' excerpts instead of guessing.",
    inputSchema: S({ age_years: n(""), age_days: n(""), sex, height_cm: n("for eGFR"), weight_kg: n(""), results: { type: "array", items: S({ analyte: { type: "string" }, value: { type: "number" }, unit: { type: "string" } }, ["analyte", "value"]) } }, ["results"]) },
  { name: "order_set", description: "Get the center/domestic order set (دستورات) for a condition, e.g. nephrotic syndrome admission, DKA, AKI, febrile UTI. Lists available sets if none match.",
    inputSchema: S({ condition: { type: "string" } }, ["condition"]) },
];
export const KB_TOOL_NAMES = new Set(KB_TOOLS.map((t) => t.name));

// ---------------- handlers ----------------
export type KbHandler = (a: any, ctx: KbCtx) => Promise<unknown>;
export const KB_HANDLERS: Record<string, KbHandler> = {
  kb_search: async (a, ctx) => ({ rules: SOURCE_RULES, results: await kb(ctx, a.query, a.kinds?.length ? a.kinds : null, a.limit ?? 8) }),

  drug_lookup: async (a, ctx) => {
    const refs = await drugRef(ctx, a.drug, a.limit ?? 2);
    const prods = await products(ctx, refs[0]?.medication?.split(/[ (,]/)[0] ?? a.drug);
    return { reference: refs, iran_products: prods.length ? prods : "Not found on the Iran Drug List under this name — try the generic name as written in IDL.", protocol_hits: await kb(ctx, a.drug, ["center_protocol", "domestic_protocol", "pharmacopoeia"], 3) };
  },

  dose_calculate: async (a, ctx) => {
    const dose = C.doseCalc(a);
    const out: Record<string, unknown> = { calculation: dose };
    if (a.drug) {
      const prods = await products(ctx, a.drug, a.route);
      out.products = prods.length ? prods.map((p) => C.productAmount(dose.per_dose, dose.unit, p)) : "No Iranian (IDL) products found — give dose in " + dose.unit;
      const ref = await drugRef(ctx, a.drug, 1, 3000);
      out.reference_for_check = ref[0] ?? null;
      if (a.egfr !== undefined && ref[0]) out.renal = { egfr: a.egfr, category: C.gfrCategory(a.egfr), adjustment: ref[0].renal_adjustment, notes: ref[0].renal_notes };
    }
    out.disclaimer = "Arithmetic only. Verify indication, dose rule, and renal/hepatic adjustment against the cited source.";
    return out;
  },

  prescription_draft: async (a, ctx) => {
    const lines = [];
    for (const it of a.items) {
      const d = C.doseCalc({ ...it, weight_kg: a.weight_kg });
      let prods = await products(ctx, it.drug, it.route);
      if (it.preferred_form) { const pf = prods.filter((p) => p.dosage_form.toLowerCase().includes(it.preferred_form.toLowerCase())); if (pf.length) prods = pf; }
      const options = prods.map((p) => ({ p, x: C.productAmount(d.per_dose, d.unit, p) as any })).filter((o) => !o.x.skipped);
      options.sort((u, v) => Math.abs(u.x.deviation_percent) - Math.abs(v.x.deviation_percent));
      const best = options[0];
      const freqFa = C.faFrequency(it.frequency_per_day);
      const dur = it.duration_days ? ` — ${C.faDigits(it.duration_days)} روز` : "";
      let en: string, fa: string;
      if (best?.x.give_ml !== undefined) {
        en = `${best.x.product}: ${best.x.give_ml} mL (${best.x.delivers} ${d.unit}) q${d.interval_hours}h${it.duration_days ? " × " + it.duration_days + " d" : ""}`;
        fa = `${C.faDigits(best.x.give_ml)} سی‌سی ${freqFa}${dur}`;
      } else if (best) {
        en = `${best.x.product}: ${best.x.give_units} unit(s) (${best.x.delivers} ${d.unit}) q${d.interval_hours}h${it.duration_days ? " × " + it.duration_days + " d" : ""}`;
        fa = `${C.faUnits(best.x.give_units)} عدد ${freqFa}${dur}`;
      } else {
        en = `${it.drug} ${d.per_dose} ${d.unit} ${it.route ?? ""} q${d.interval_hours}h${it.duration_days ? " × " + it.duration_days + " d" : ""}`;
        fa = `${C.faDigits(d.per_dose)} ${d.unit} ${freqFa}${dur}`;
      }
      lines.push({ drug: it.drug, en, fa, calculation: d, rounding: best?.x ?? null, warnings: [...d.caps_applied, ...(best?.x.warning ? [best.x.warning] : []), ...(best ? [] : ["No usable Iranian (IDL) product — line written in " + d.unit])] });
    }
    return { weight_kg: a.weight_kg, lines, footer_fa: "پیش‌نویس — نیازمند بازبینی و امضای پزشک" };
  },

  egfr_calculate: async (a) => C.egfr(a),
  body_size: async (a) => C.bsaBmi(a.weight_kg, a.height_cm),
  fluid_calculate: async (a) => C.fluids(a),
  renal_electrolyte_calculate: async (a) => C.renalCalcs(a),

  growth_assess: async (a, ctx) => {
    const age = a.age_days !== undefined ? a.age_days / 365.25 : a.age_years;
    if (age === undefined) throw new Error("age_years or age_days is required");
    const out: Record<string, unknown> = { age_years: C.r(age, 2), reference: age < 5 ? "WHO Child Growth Standards 2006" : "WHO Growth Reference 2007" };
    let ht = a.height_cm;
    if (ht !== undefined) {
      if (age < 2 && a.measured_lying === false) { ht += 0.7; out.height_adjustment = "+0.7 cm (standing height converted to length, <2 y)"; }
      if (age >= 2 && a.measured_lying === true) { ht -= 0.7; out.height_adjustment = "−0.7 cm (length converted to height, ≥2 y)"; }
    }
    const meas: [string, number | undefined][] = [["weight", a.weight_kg], ["height", ht], ["ofc", a.ofc_cm]];
    if (a.weight_kg && ht) meas.push(["bmi", a.weight_kg / (ht / 100) ** 2]);
    const res: Record<string, unknown> = {};
    for (const [m, x] of meas) {
      if (x === undefined) continue;
      const ref = age < 5 ? "WHO2006" : "WHO2007";
      const p = await lms(ctx, ref, m, a.sex, age);
      if (!p) { res[m] = { value: C.r(x, 1), note: m === "weight" ? "WHO has no weight-for-age after 10 y — use BMI-for-age" : m === "ofc" ? "WHO head circumference standard covers 0–5 y only" : "Outside reference range" }; continue; }
      const z = C.lmsZ(x, p.L, p.M, p.S, m === "weight" || m === "bmi");
      res[m] = { value: C.r(x, 1), z: C.r(z, 2), percentile: C.r(C.normCdf(z) * 100, 1), median: C.r(p.M, 1), classification: C.classify(m, z, age) };
    }
    out.results = res;
    if (a.father_height_cm && a.mother_height_cm) {
      const mph = (a.father_height_cm + a.mother_height_cm + (a.sex === "M" ? 13 : -13)) / 2;
      out.mid_parental_height = { cm: C.r(mph, 1), target_range: `${C.r(mph - 8.5, 1)}–${C.r(mph + 8.5, 1)} cm` };
    }
    return out;
  },

  development_check: async (a, ctx) => {
    const ag = C.correctedAgeMonths(a.age_months, a.gestational_weeks);
    const { data } = await ctx.sb.from("kb_milestones").select("domain,age_months,milestone,milestone_fa,red_flag,source_note").eq("owner_id", ctx.owner).lte("age_months", ag.age_used_months).order("age_months");
    if (data?.length) {
      const by: Record<string, unknown[]> = {};
      for (const m of data) (by[m.domain] ??= []).push(m);
      return { ...ag, expected_by_now: by, red_flags: data.filter((m: any) => m.red_flag) };
    }
    return { ...ag, note: "Milestone table is empty — textbook excerpts below.", textbook: await kb(ctx, `developmental milestones ${Math.round(ag.age_used_months)} months`, ["book", "guideline"], 4) };
  },

  lab_interpret: async (a, ctx) => {
    const ageDays = a.age_days ?? (a.age_years !== undefined ? a.age_years * 365.25 : undefined);
    const { data: ranges } = await ctx.sb.from("kb_lab_ranges").select("*").eq("owner_id", ctx.owner);
    const flagged = [], missing: string[] = [];
    for (const x of a.results) {
      const key = x.analyte.toLowerCase().trim();
      const cands = (ranges ?? []).filter((rg: any) => rg.analyte.toLowerCase() === key || (rg.aliases ?? []).some((s: string) => s.toLowerCase() === key) || (rg.analyte_fa && rg.analyte_fa === x.analyte))
        .filter((rg: any) => ageDays === undefined || (ageDays >= rg.age_min_days && ageDays <= rg.age_max_days))
        .filter((rg: any) => rg.sex === "any" || !a.sex || rg.sex === a.sex);
      const rg: any = cands.sort((p: any, q: any) => (p.sex === "any" ? 1 : 0) - (q.sex === "any" ? 1 : 0))[0];
      if (!rg) { missing.push(x.analyte); flagged.push({ ...x, flag: "no center range on file" }); continue; }
      const unitWarn = x.unit && rg.unit && x.unit.toLowerCase() !== rg.unit.toLowerCase() ? `unit differs from range (${rg.unit})` : undefined;
      let flag = "normal";
      if (rg.critical_low != null && x.value < rg.critical_low) flag = "CRITICAL LOW";
      else if (rg.critical_high != null && x.value > rg.critical_high) flag = "CRITICAL HIGH";
      else if (rg.low != null && x.value < rg.low) flag = "low";
      else if (rg.high != null && x.value > rg.high) flag = "high";
      flagged.push({ ...x, flag, range: `${rg.low ?? "–"}–${rg.high ?? "–"} ${rg.unit}`, range_source: rg.lab_name ?? rg.source_note, ...(unitWarn ? { warning: unitWarn } : {}) });
    }
    const v = (...names: string[]) => a.results.find((x: any) => names.includes(x.analyte.toLowerCase()))?.value;
    const derived = C.renalCalcs({ na: v("na", "sodium"), k: v("k", "potassium"), cl: v("cl", "chloride"), hco3: v("hco3", "bicarbonate", "tco2"), albumin_g_dl: v("albumin", "alb"), ca_mg_dl: v("ca", "calcium"), glucose_mg_dl: v("glucose", "fbs", "bs"), urea_mg_dl: v("urea"), bun_mg_dl: v("bun"), scr_mg_dl: v("creatinine", "cr"), measured_osm: v("osmolality", "osm"), phos: v("phosphorus", "phosphate", "p"), weight_kg: a.weight_kg });
    const out: Record<string, unknown> = { results: flagged, derived };
    const scr = v("creatinine", "cr");
    if (scr && a.height_cm && a.sex && ageDays !== undefined) out.egfr = C.egfr({ age_years: ageDays / 365.25, sex: a.sex, height_cm: a.height_cm, scr_mg_dl: scr });
    if (missing.length) {
      out.note = "No center reference range on file for: " + missing.join(", ") + ". Textbook normal values below — add your lab's ranges to kb_lab_ranges for automatic flags.";
      out.reference_excerpts = await refValues(ctx, missing);
    }
    return out;
  },

  order_set: async (a, ctx) => {
    const { data } = await ctx.sb.from("kb_order_sets").select("title,title_fa,condition,setting,items,center,version,source_book_id").eq("owner_id", ctx.owner).eq("is_active", true)
      .or(`condition.ilike.%${a.condition}%,title.ilike.%${a.condition}%,title_fa.ilike.%${a.condition}%`);
    if (data?.length) return { order_sets: data };
    const { data: all } = await ctx.sb.from("kb_order_sets").select("title,condition").eq("owner_id", ctx.owner).eq("is_active", true);
    return { order_sets: [], available: all ?? [], protocol_text: await kb(ctx, a.condition + " management orders", ["center_protocol", "domestic_protocol", "guideline"], 4), note: "No order set on file for this condition. Build orders from the protocol text above and confirm with the attending." };
  },
};

/** Run one of the 12 tools. Throws for unknown names (callers decide how to report it). */
export async function runKbTool(name: string, args: unknown, ctx: KbCtx): Promise<unknown> {
  const fn = KB_HANDLERS[name];
  if (!fn) throw new Error(`Unknown tool ${name}`);
  return await fn(args ?? {}, ctx);
}
