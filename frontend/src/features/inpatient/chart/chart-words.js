// What the chart says, in plain words (slice 19): bands, progress of an order, fluid and amount words. Pure.
import { EWS_BAND_LABELS, INPATIENT_ORDER_PROGRESS_LABELS, scoreNotCalculatedText } from "@his/shared/contracts/ward-care";

export const bandWords = (band) => EWS_BAND_LABELS[band] ?? "Unknown";
export const progressWords = (progress) => INPATIENT_ORDER_PROGRESS_LABELS[progress] ?? "Unknown";

/** "Score 6, Medium" for a calculated score; "Score not calculated (3 of 7 recorded)" for the rest. */
export function scoreWords(score) {
  if (!score) return "-";
  if (!score.calculated) return scoreNotCalculatedText(score.recorded);
  return `Score ${score.total}, ${bandWords(score.band)}`;
}

/** "+350 mL" or "-200 mL": a balance with its sign (0 is "0 mL"). */
export function balanceWords(ml) {
  if (typeof ml !== "number" || !Number.isFinite(ml)) return "-";
  if (ml === 0) return "0 mL";
  return `${ml > 0 ? "+" : "-"}${Math.abs(ml)} mL`;
}

export const PROVISIONAL_SCALE_WORDS = "Provisional scale: the early-warning scale has not been approved by the hospital's clinicians yet.";
export const SINGLE_SIGN_WORDS = "One sign scores 3: tell the doctor";
export const ALLERGIES_NOT_REVIEWED_WORDS = "Allergies not reviewed";

/** The one-line view of the measures an observation carries ("RR 22, SpO2 94% on oxygen, BP 120/80, pulse 96, 37.2 °C, Alert"). */
export function measuresWords(o) {
  const parts = [];
  if (o.respiratoryRate !== null && o.respiratoryRate !== undefined) parts.push(`RR ${o.respiratoryRate}`);
  if (o.spo2 !== null && o.spo2 !== undefined) parts.push(`SpO2 ${o.spo2}%${o.onOxygen ? " on oxygen" : o.onOxygen === false ? " on air" : ""}`);
  else if (o.onOxygen !== null && o.onOxygen !== undefined) parts.push(o.onOxygen ? "On oxygen" : "On air");
  if (o.systolicBp !== null && o.systolicBp !== undefined) parts.push(`BP ${o.systolicBp}${o.diastolicBp !== null && o.diastolicBp !== undefined ? `/${o.diastolicBp}` : ""}`);
  if (o.pulse !== null && o.pulse !== undefined) parts.push(`pulse ${o.pulse}`);
  if (o.temperatureTenths !== null && o.temperatureTenths !== undefined) parts.push(`${(o.temperatureTenths / 10).toFixed(1)} °C`);
  if (o.consciousness) parts.push(CONSCIOUSNESS_SHORT[o.consciousness] ?? o.consciousness);
  if (o.painScore !== null && o.painScore !== undefined) parts.push(`pain ${o.painScore}/10`);
  return parts.join(", ");
}

const CONSCIOUSNESS_SHORT = Object.freeze({ ALERT: "Alert", NEW_CONFUSION: "New confusion", VOICE: "Voice", PAIN: "Pain", UNRESPONSIVE: "Unresponsive" });
