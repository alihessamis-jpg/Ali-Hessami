/* eslint-disable @typescript-eslint/no-explicit-any */
// Pure pediatric calculators for the Nephron peds-kb MCP server.
// No I/O here, so every formula can be unit-tested in isolation.
// Shared by: peds-kb-mcp (MCP server), assistant (in-app AI tools) and the
// browser («پایگاه دانش اطفال»). Copied verbatim from peds-kb-mcp v4 —
// change a formula only together with a test showing the expected values.

export const r = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
const num = (x: unknown) => (x === null || x === undefined || x === "" ? undefined : Number(x));
const has = (...xs: unknown[]) => xs.every((x) => num(x) !== undefined && !Number.isNaN(num(x)));

// ---------- Body size ----------
export function bsaBmi(weight_kg: number, height_cm: number) {
  const bsa = Math.sqrt((weight_kg * height_cm) / 3600); // Mosteller
  const bmi = weight_kg / (height_cm / 100) ** 2;
  return { bsa_m2: r(bsa, 2), bmi_kg_m2: r(bmi, 1), formula: "Mosteller: √(Ht cm × Wt kg / 3600)" };
}

// ---------- eGFR ----------
export function egfr(p: { age_years: number; sex: "M" | "F"; height_cm: number; scr_mg_dl?: number; cystatin_c_mg_l?: number }) {
  const out: Record<string, unknown> = {};
  const htm = p.height_cm / 100;
  const a = p.age_years;
  const warnings: string[] = [];
  if (a < 1) warnings.push("Bedside Schwartz and CKiD U25 are not validated under 1 year (preterm/neonate creatinine reflects maternal levels in the first days).");
  if (has(p.scr_mg_dl)) {
    const scr = p.scr_mg_dl!;
    out.bedside_schwartz = { egfr: r((0.413 * p.height_cm) / scr, 0), formula: "0.413 × Ht(cm) / SCr(mg/dL)", valid_age: "1–16 y" };
    let k: number;
    if (p.sex === "M") k = a < 12 ? 39.0 * 1.008 ** (a - 12) : a < 18 ? 39.0 * 1.045 ** (a - 12) : 50.8;
    else k = a < 12 ? 36.1 * 1.008 ** (a - 12) : a < 18 ? 36.1 * 1.023 ** (a - 12) : 41.4;
    out.ckid_u25_creatinine = { egfr: r((k * htm) / scr, 0), k: r(k, 2), formula: "K × Ht(m) / SCr(mg/dL) (Pierce 2021)" };
  }
  if (has(p.cystatin_c_mg_l)) {
    let k: number;
    if (p.sex === "M") k = a < 15 ? 87.2 * 1.011 ** (a - 15) : a < 18 ? 87.2 * 0.960 ** (a - 15) : 77.1;
    else k = a < 12 ? 79.9 * 1.004 ** (a - 12) : a < 18 ? 79.9 * 0.974 ** (a - 12) : 68.3;
    out.ckid_u25_cystatin = { egfr: r(k / p.cystatin_c_mg_l!, 0), k: r(k, 2), formula: "K × (1 / CysC mg/L)" };
  }
  const cr = (out.ckid_u25_creatinine as any)?.egfr, cy = (out.ckid_u25_cystatin as any)?.egfr;
  if (cr && cy) out.ckid_u25_combined = { egfr: r((cr + cy) / 2, 0), formula: "mean of creatinine and cystatin C equations" };
  const best = (out.ckid_u25_combined as any)?.egfr ?? cr ?? (out.bedside_schwartz as any)?.egfr ?? cy;
  if (best !== undefined) out.kdigo_gfr_category = gfrCategory(best);
  out.units = "mL/min/1.73 m²";
  if (warnings.length) out.warnings = warnings;
  return out;
}
export function gfrCategory(g: number) {
  if (g >= 90) return "G1 (≥90) — normal or high (needs markers of damage to call CKD)";
  if (g >= 60) return "G2 (60–89)";
  if (g >= 45) return "G3a (45–59)";
  if (g >= 30) return "G3b (30–44)";
  if (g >= 15) return "G4 (15–29)";
  return "G5 (<15)";
}

// ---------- Fluids ----------
export function fluids(p: { weight_kg: number; dehydration_percent?: number; bolus_ml_per_kg?: number }) {
  const w = p.weight_kg;
  const daily = w <= 10 ? 100 * w : w <= 20 ? 1000 + 50 * (w - 10) : 1500 + 20 * (w - 20);
  const hourly = w <= 10 ? 4 * w : w <= 20 ? 40 + 2 * (w - 10) : 60 + 1 * (w - 20);
  const out: Record<string, unknown> = {
    maintenance: {
      ml_per_day: r(Math.min(daily, 2400), 0),
      ml_per_hour: r(Math.min(hourly, 100), 0),
      capped_at_adult_max: daily > 2400,
      method: "Holliday–Segar 100/50/20 mL/kg/day; 4-2-1 mL/kg/h (cap 2400 mL/day ≈ 100 mL/h)",
    },
    note_fa: "برای کودکان ۲۸ روز تا ۱۸ سال، مایع نگهدارنده ایزوتونیک (مثلاً نرمال‌سالین + دکستروز ۵٪ ± KCl) توصیه می‌شود؛ در AKI/الیگوری، نارسایی قلب، SIADH و ادم حجم را بر اساس insensible loss + برون‌ده ادرار محدود کنید.",
  };
  if (has(p.dehydration_percent)) {
    const deficit = p.dehydration_percent! * w * 10;
    const maint24 = Math.min(daily, 2400);
    out.deficit = {
      deficit_ml: r(deficit, 0),
      plan: {
        first_8h_ml_per_hour: r((deficit / 2 + maint24 / 3) / 8, 0),
        next_16h_ml_per_hour: r((deficit / 2 + (maint24 * 2) / 3) / 16, 0),
        description: "½ deficit + ⅓ maintenance over 8 h, then ½ deficit + ⅔ maintenance over 16 h (subtract any boluses already given)",
      },
      warning: "Hypernatremic dehydration: correct over 48 h, Na fall ≤10–12 mmol/L per 24 h.",
    };
  }
  if (has(p.bolus_ml_per_kg)) out.bolus_ml = r(p.bolus_ml_per_kg! * w, 0);
  return out;
}

// ---------- Renal / electrolyte ----------
export function renalCalcs(p: Record<string, number | undefined>) {
  const o: Record<string, unknown> = {};
  const bun = has(p.bun_mg_dl) ? p.bun_mg_dl! : has(p.urea_mg_dl) ? p.urea_mg_dl! / 2.14 : undefined;
  if (has(p.urea_mg_dl) && !has(p.bun_mg_dl)) o.bun_from_urea = { bun_mg_dl: r(bun!, 1), note: "Iranian labs usually report Urea; BUN = Urea / 2.14" };
  if (has(p.na, p.cl, p.hco3)) {
    const ag = p.na! - (p.cl! + p.hco3!);
    const x: Record<string, unknown> = { anion_gap: r(ag, 1), formula: "Na − (Cl + HCO3)" };
    if (has(p.albumin_g_dl)) x.albumin_corrected_ag = r(ag + 2.5 * (4 - p.albumin_g_dl!), 1);
    const agc = (x.albumin_corrected_ag as number) ?? ag;
    // Normal AG taken as 12 ± 4. Delta ratio is only meaningful when the AG is clearly high.
    if (agc > 16) {
      x.interpretation = "High anion gap";
      if (p.hco3! < 24) x.delta_ratio = { value: r((agc - 12) / (24 - p.hco3!), 2), read: "<1 → coexisting non-AG acidosis; 1–2 → pure high-AG acidosis; >2 → coexisting metabolic alkalosis" };
    } else if (p.hco3! < 22) {
      x.interpretation = "Normal anion gap (hyperchloremic) metabolic acidosis — think GI bicarbonate loss vs RTA; urine anion gap (UNa + UK − UCl) helps: negative → GI, positive → RTA";
    } else x.interpretation = "Anion gap within normal range (8–16)";
    o.anion_gap = x;
  }
  if (has(p.hco3)) o.winters_expected_paco2 = { value: `${r(1.5 * p.hco3! + 8 - 2, 0)}–${r(1.5 * p.hco3! + 8 + 2, 0)} mmHg`, formula: "1.5 × HCO3 + 8 ± 2 (metabolic acidosis)", ...(has(p.paco2) ? { measured: p.paco2 } : {}) };
  if (has(p.ca_mg_dl, p.albumin_g_dl)) o.corrected_calcium_mg_dl = { value: r(p.ca_mg_dl! + 0.8 * (4 - p.albumin_g_dl!), 2), formula: "Ca + 0.8 × (4 − albumin)" };
  if (has(p.na, p.glucose_mg_dl) && p.glucose_mg_dl! > 100) {
    const d = (p.glucose_mg_dl! - 100) / 100;
    o.glucose_corrected_na = { katz_1_6: r(p.na! + 1.6 * d, 1), hillier_2_4: r(p.na! + 2.4 * d, 1) };
  }
  if (has(p.na, p.glucose_mg_dl) && bun !== undefined) {
    const calc = 2 * p.na! + p.glucose_mg_dl! / 18 + bun / 2.8;
    o.serum_osmolality = { calculated: r(calc, 0), formula: "2Na + Glu/18 + BUN/2.8", ...(has(p.measured_osm) ? { osmolal_gap: r(p.measured_osm! - calc, 0) } : {}) };
  }
  if (has(p.una, p.na, p.ucr_mg_dl, p.scr_mg_dl)) {
    const fena = ((p.una! * p.scr_mg_dl!) / (p.na! * p.ucr_mg_dl!)) * 100;
    o.fena_percent = { value: r(fena, 2), read: "<1% prerenal (in oliguria, off diuretics); >2% intrinsic/ATN; neonates: <2.5% prerenal" };
  }
  if (has(p.uurea, p.purea, p.ucr_mg_dl, p.scr_mg_dl)) {
    const feu = ((p.uurea! * p.scr_mg_dl!) / (p.purea! * p.ucr_mg_dl!)) * 100;
    o.feurea_percent = { value: r(feu, 1), read: "<35% suggests prerenal; useful on diuretics" };
  }
  if (has(p.una, p.uk, p.ucl)) {
    const uag = p.una! + p.uk! - p.ucl!;
    o.urine_anion_gap = { value: r(uag, 0), formula: "UNa + UK − UCl", read: uag < 0 ? "Negative → appropriate NH4+ excretion (GI loss, proximal RTA)" : "Positive → impaired NH4+ excretion (distal RTA / type 4)" };
  }
  if (has(p.uk, p.k, p.uosm, p.measured_osm)) o.ttkg = { value: r((p.uk! / p.k!) / (p.uosm! / p.measured_osm!), 1), note: "Valid only if Uosm > Posm and UNa > 25" };
  if (has(p.uphos, p.phos, p.ucr_mg_dl, p.scr_mg_dl)) {
    const trp = 1 - (p.uphos! * p.scr_mg_dl!) / (p.phos! * p.ucr_mg_dl!);
    const tmp = trp <= 0.86 ? trp * p.phos! : ((0.3 * trp) / (1 - 0.8 * trp)) * p.phos!;
    o.phosphate_handling = { trp_percent: r(trp * 100, 1), tmp_gfr_mg_dl: r(tmp, 2) };
  }
  if (has(p.uprot_mg_dl, p.ucr_mg_dl)) {
    const upcr = p.uprot_mg_dl! / p.ucr_mg_dl!;
    o.upcr_mg_mg = { value: r(upcr, 2), read: upcr >= 2 ? "Nephrotic range (≥2 mg/mg)" : upcr >= 0.2 ? "Proteinuria (≥0.2; use ≥0.5 for 6–24 months)" : "Normal (<0.2 for ≥2 y)" };
  }
  if (has(p.uca_mg_dl, p.ucr_mg_dl)) o.uca_cr_mg_mg = { value: r(p.uca_mg_dl! / p.ucr_mg_dl!, 2), note: "Upper limits are age-dependent (much higher in infants); compare with age-specific norms" };
  if (has(p.na, p.weight_kg) && p.na! > 145) o.free_water_deficit_l = { value: r(0.6 * p.weight_kg! * (p.na! / 140 - 1), 2), formula: "0.6 × Wt × (Na/140 − 1)", warning: "Lower Na ≤10–12 mmol/L per 24 h" };
  if (has(p.na, p.weight_kg) && p.na! < 135) {
    const target = has(p.target_na) ? p.target_na! : Math.min(p.na! + 8, 135);
    o.sodium_deficit_mmol = { value: r(0.6 * p.weight_kg! * (target - p.na!), 0), target_na: target, warning: "Chronic hyponatremia: rise ≤8 mmol/L per 24 h (ODS risk). Symptomatic: 3% NaCl 2 mL/kg bolus." };
  }
  if (!Object.keys(o).length) o.message = "No calculation possible with the inputs given — see input schema for required pairs.";
  return o;
}

// ---------- Growth (WHO LMS) ----------
export function normCdf(z: number) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z > 0 ? 1 - p : p;
}
export function lmsZ(x: number, L: number, M: number, S: number, restricted: boolean) {
  const zOf = (v: number) => (L === 0 ? Math.log(v / M) / S : ((v / M) ** L - 1) / (L * S));
  const sd = (z: number) => (L === 0 ? M * Math.exp(S * z) : M * (1 + L * S * z) ** (1 / L));
  let z = zOf(x);
  // WHO restricted application for weight & BMI beyond ±3 SD
  if (restricted && z > 3) z = 3 + (x - sd(3)) / (sd(3) - sd(2));
  else if (restricted && z < -3) z = -3 + (x - sd(-3)) / (sd(-2) - sd(-3));
  return z;
}
export function classify(measurement: string, z: number, ageYears: number) {
  if (measurement === "weight") return z < -3 ? "Severely underweight" : z < -2 ? "Underweight" : z > 2 ? "Weight-for-age > +2 SD (assess BMI)" : "Normal";
  if (measurement === "height") return z < -3 ? "Severely stunted / short stature" : z < -2 ? "Stunted / short stature" : z > 3 ? "Very tall (> +3 SD)" : "Normal";
  if (measurement === "ofc") return z < -3 ? "Severe microcephaly" : z < -2 ? "Microcephaly" : z > 2 ? "Macrocephaly" : "Normal";
  if (measurement === "bmi") {
    if (ageYears < 5) return z < -3 ? "Severe wasting" : z < -2 ? "Wasting" : z > 3 ? "Obese" : z > 2 ? "Overweight" : z > 1 ? "Possible risk of overweight" : "Normal";
    return z < -3 ? "Severe thinness" : z < -2 ? "Thinness" : z > 2 ? "Obese" : z > 1 ? "Overweight" : "Normal";
  }
  return "";
}

// ---------- Doses ----------
export type Product = { generic_name: string; brand_names?: string; dosage_form: string; strength_value: number | null; strength_unit: string | null; strength_text?: string | null; per_volume_ml?: number | null; scored?: boolean; availability?: string; route?: string | null; access_level?: string | null };
// Liquid = measured in mL. Capsule "liquid filled" and tablet "for suspension" are counted as units.
export const isLiquidForm = (f: string) => /SUSP|SYRUP|SOLUTION|DROP|ELIXIR|LIQUID|EMULSION/i.test(f) && !/^(CAPSULE|TABLET|INJECTION|INHAL|NEBUL|SOLUBLE TABLET|EFFERVESC)/i.test(f.trim());
export function doseCalc(p: { weight_kg: number; dose_per_kg: number; basis: "per_dose" | "per_day"; frequency_per_day: number; max_single?: number; max_daily?: number; unit?: string }) {
  const unit = p.unit ?? "mg";
  let perDose = p.basis === "per_dose" ? p.dose_per_kg * p.weight_kg : (p.dose_per_kg * p.weight_kg) / p.frequency_per_day;
  const flags: string[] = [];
  if (has(p.max_single) && perDose > p.max_single!) { perDose = p.max_single!; flags.push(`capped at max single dose ${p.max_single} ${unit}`); }
  if (has(p.max_daily) && perDose * p.frequency_per_day > p.max_daily!) { perDose = p.max_daily! / p.frequency_per_day; flags.push(`capped at max daily dose ${p.max_daily} ${unit}`); }
  return {
    per_dose: r(perDose, 2), per_day: r(perDose * p.frequency_per_day, 2), unit,
    interval_hours: r(24 / p.frequency_per_day, 1), frequency_per_day: p.frequency_per_day,
    effective_per_kg_per_day: r((perDose * p.frequency_per_day) / p.weight_kg, 2), caps_applied: flags,
  };
}
export function productAmount(perDose: number, unit: string, pr: Product) {
  if (pr.strength_value == null || !pr.strength_unit) return { product: label(pr), skipped: "strength not machine-readable in the drug list" };
  if (pr.strength_unit.toLowerCase() !== unit.toLowerCase()) return { product: label(pr), skipped: `unit mismatch (${pr.strength_unit} vs ${unit})` };
  const liquid = !!pr.per_volume_ml;
  if (!liquid && isLiquidForm(pr.dosage_form)) return { product: label(pr), skipped: "liquid form but the volume (per mL / per 5 mL) is not stated in the drug list — set per_volume_ml after checking the bottle" };
  if (liquid) {
    const ml = (perDose / pr.strength_value) * pr.per_volume_ml!;
    const step = ml < 5 ? 0.1 : 0.5;
    const mlR = Math.round(ml / step) * step;
    return { product: label(pr), give_ml: r(mlR, 1), delivers: r((mlR / pr.per_volume_ml!) * pr.strength_value, 1), deviation_percent: r(((mlR - ml) / ml) * 100, 1), availability: pr.availability };
  }
  const exact = perDose / pr.strength_value;
  const step = pr.scored ? 0.5 : 1;
  const n = Math.max(step, Math.round(exact / step) * step);
  const dev = ((n - exact) / exact) * 100;
  return { product: label(pr), give_units: n, delivers: r(n * pr.strength_value, 1), deviation_percent: r(dev, 1), availability: pr.availability, ...(Math.abs(dev) > 10 ? { warning: "rounding changes dose >10% — prefer a liquid form or another strength" } : {}) };
}
const label = (p: Product) => `${p.generic_name} ${p.dosage_form} ${p.strength_value != null ? p.strength_value + " " + p.strength_unit + (p.per_volume_ml ? "/" + p.per_volume_ml + " mL" : "") : (p.strength_text ?? "")}${p.brand_names ? " (" + p.brand_names + ")" : ""}`.trim();

export const faDigits = (s: string | number) => String(s).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[+d]);
export function faFrequency(perDay: number) {
  if (perDay === 1) return "روزی یک بار";
  const h = 24 / perDay;
  return Number.isInteger(h) ? `هر ${faDigits(h)} ساعت` : `روزی ${faDigits(perDay)} بار`;
}
export function faUnits(n: number) {
  if (n === 0.5) return "نصف";
  if (n % 1 === 0.5) return `${faDigits(Math.floor(n))} و نیم`;
  return faDigits(n);
}

// ---------- Development ----------
export function correctedAgeMonths(chronological_months: number, gestational_weeks?: number) {
  if (!has(gestational_weeks) || gestational_weeks! >= 37 || chronological_months >= 24) return { age_used_months: chronological_months, corrected: false };
  const c = chronological_months - (40 - gestational_weeks!) / 4.345;
  return { age_used_months: r(Math.max(c, 0), 1), corrected: true, note: "Corrected for prematurity until 24 months chronological age" };
}
