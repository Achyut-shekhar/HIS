// The nursing part of the chart's banner (W10): the allergy list, the latest score and the scale, needs review, observations due, today's
// fluid balance, the risks due and what the caller may do here. Handed to getChart as `chartExtra` (features/ward-rounds/chart.service.js).
import { hospitalDate } from "@his/shared/dates";
import { observationsDue } from "@his/shared/ews-rules";
import { iso, person } from "../../internal/common.js";
import { CARE, careRow } from "../../internal/ward-care.js";
import { medicationFlags } from "../medication/medication-lists.service.js";
import { dietSummaries } from "../../internal/diet-summary.js";
import { dietVisible } from "../diet/diet.service.js";
import { loadScale, scaleView } from "./scale.js";
import { risksDueOf, scoreSummary } from "./flags.js";
import * as repo from "./nursing.repo.js";
import { toScore } from "./nursing.views.js";

/** { reviewed?, noKnownAllergies, items }: the allergy list only for a reader with patients.allergy.read. */
async function allergyList(db, patientId, caller) {
  if (!caller.perms?.has("patients.allergy.read")) return {};
  const [state] = await db.$queryRaw`SELECT s.state::text AS state FROM patient_allergy_state s WHERE s.patient_id = ANY(patient_family_ids(${patientId}::uuid)) ORDER BY s.updated_at DESC LIMIT 1`;
  const items = await db.$queryRaw`
    SELECT substance, reaction, severity::text AS severity FROM patient_allergy
     WHERE patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND status = 'ACTIVE' ORDER BY substance LIMIT 50`;
  return { noKnownAllergies: state?.state === "NONE_KNOWN" && items.length === 0, items: items.map((a) => ({ substance: a.substance, reaction: a.reaction ?? null, severity: a.severity ?? null })) };
}

export async function chartExtra(tx, r, { caller, now }) {
  const inWard = r.status === "IN_WARD";
  const scale = await loadScale(tx);
  const runs = await repo.runRows(tx, [r.id], null);
  const s = scoreSummary(runs.get(r.id));
  let latest = null;
  if (s.latest) {
    const obs = await repo.observationRow(tx, s.latest.id);
    latest = { observationId: obs.id, observedAt: iso(obs.observedAt), score: toScore(obs), enteredBy: person(obs.recordedById, obs.recordedByName) };
  }
  const due = inWard && r.wardArrivedAt ? observationsDue({ latest: s.latest ? { observedAt: s.latest.observedAt, band: s.latest.band } : null, wardArrivedAt: r.wardArrivedAt, now, scale }) : null;
  const balance = (await repo.fluidBalances(tx, [r.id], hospitalDate(now))).get(r.id);
  const risks = (await repo.riskFacts(tx, [r.id])).get(r.id);
  const mayObserve = inWard && caller.perms?.has(CARE.OBSERVE) === true && (await careRow(tx, r.id, caller, CARE.OBSERVE)) !== null;
  const mayReview = inWard && caller.perms?.has(CARE.REVIEW) === true && (await careRow(tx, r.id, caller, CARE.REVIEW)) !== null;
  const allergies = await allergyList(tx, r.patientId, caller);
  const meds = inWard ? (await medicationFlags(tx, [r], { now })).get(r.id) : null;
  const mayOrderMedicines = inWard && caller.perms?.has(CARE.MEDICATION_ORDER) === true && (await careRow(tx, r.id, caller, CARE.MEDICATION_ORDER)) !== null;
  const mayAdminister = inWard && caller.perms?.has(CARE.ADMINISTER) === true && (await careRow(tx, r.id, caller, CARE.ADMINISTER)) !== null;
  // Slice 25 (SE-A4): medicines are returned from the ward, and for 72 hours after a LAMA, referral, absconding or death by a nurse of the last unit.
  const mayReturnMedicines = caller.perms?.has(CARE.ADMINISTER) === true && (inWard ? mayAdminister : (await tx.$queryRaw`SELECT ip_return_window_open(${r.id}::uuid) AS "open", ip_return_nurse_may(${r.id}::uuid, ${caller.userId}::uuid) AS "may"`).some((x) => x.open && x.may));
  const diet = inWard ? (await dietSummaries(tx, [r.id], now)).get(r.id) : null;
  const mayOrderDiet = inWard && r.bedId !== null && dietVisible(caller, r);
  return {
    allergies,
    diet, // slice 21: { words, flag, nilByMouth, orderId } (null once the patient has left the ward)
    latest,
    scale: scaleView(scale),
    needsReview: s.needsReview,
    observationsDueAt: due?.dueAt ?? null,
    observationsOverdue: due?.overdue ?? false,
    fluidBalanceTodayMl: balance ?? 0,
    risksDue: inWard ? risksDueOf(risks, now) : [],
    medication: meds, // { dosesDue, dosesOverdue, dosesMissedThisShift, missedDoses24h, rejectedByPharmacy } (null once the patient has left the ward)
    youCan: { recordObservations: mayObserve, review: mayReview, orderMedicines: mayOrderMedicines, administerMedicines: mayAdminister, returnMedicines: mayReturnMedicines, orderDiet: mayOrderDiet },
  };
}
