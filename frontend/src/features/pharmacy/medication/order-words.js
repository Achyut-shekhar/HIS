// What the pharmacy's medicine screens say about one inpatient order, from the order as the server answered it
// (MedicationOrder in shared/src/contracts/medication.js). Pure.
import { frequencyLabelText } from "@his/shared/medication-rules";
import { formatUhid } from "@his/shared/uhid";
import { SEX_WORDS } from "../words.js";

const UNIT_WORDS = Object.freeze({ MG: "mg", MCG: "mcg", G: "g", ML: "ml", TABLET: "tablet", CAPSULE: "capsule", UNIT: "unit", IU: "IU", DROP: "drop", PUFF: "puff" });
const ROUTE_WORDS = Object.freeze({ IV: "IV", IM: "IM", SC: "SC" });
const title = (v) => (typeof v === "string" && v !== "" ? v.charAt(0) + v.slice(1).toLowerCase() : "");
export const routeText = (r) => ROUTE_WORDS[r] ?? title(r);
export const doseUnitText = (u) => UNIT_WORDS[u] ?? String(u ?? "").toLowerCase();

/** "Zq paracetamol 500 mg tablet" (generic, strength, form), with the brand where there is one. */
export function itemTitle(item) {
  if (!item) return "";
  const main = [item.genericName ?? item.name, item.strength, item.form ? item.form.toLowerCase() : ""].filter(Boolean).join(" ");
  return item.name && item.genericName && item.name !== item.genericName ? `${main} (${item.name})` : main;
}

/** "1 tablet, oral, TDS for 3 days" or "...: When needed: pain, at least 6 h apart". */
export function orderSentence(o) {
  const dose = `${o.dose} ${doseUnitText(o.doseUnit)}`;
  const freq = frequencyLabelText({ frequency: o.frequency, indication: o.indication, minIntervalHours: o.minIntervalHours });
  const days = o.days ? ` for ${o.days} ${o.days === 1 ? "day" : "days"}` : "";
  return `${dose}, ${routeText(o.route)}, ${freq}${days}`;
}

/** "40 y, Female" */
export const patientAgeSex = (p) => [p?.ageText, SEX_WORDS[p?.sex]].filter(Boolean).join(", ");
export const wardBed = (ward, bed) => [ward?.name, bed?.code ? `bed ${bed.code}` : null].filter(Boolean).join(", ") || "No bed";
export const uhidText = (p) => (p?.uhid ? formatUhid(p.uhid) : "");

/** The patient's allergies in one line. */
export function allergyLine(a) {
  if (!a || a.reviewed === false) return "Allergies not reviewed";
  if (a.noKnownAllergies) return "No known allergies";
  const list = (a.items ?? []).map((i) => [i.substance, i.reaction ? `(${i.reaction})` : null].filter(Boolean).join(" "));
  return list.length > 0 ? list.join("; ") : "No allergy recorded";
}
export const hasAllergy = (a) => Boolean(a) && a.noKnownAllergies !== true && (a.items ?? []).length > 0;
