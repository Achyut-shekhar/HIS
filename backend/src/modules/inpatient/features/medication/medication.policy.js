// The checks of a medicine order (slice 20, M4). The pure rules are in @his/shared/medication-rules; this file joins them to the rows the
// repository reads. What an order looks like on the screens (toOrderView) is in modules/pharmacy, which the pharmacist's lists share.
import { ageOn } from "@his/shared/dates";
import { duplicateOrder, inpatientDoseCheck, interactionFindings, orderOverrideProblems, stopAtFor } from "@his/shared/medication-rules";
import { ADULT_AGE_YEARS } from "@his/shared/patient-rules";
import { allergyMatches } from "@his/shared/prescription-rules";
import { countsAsActive } from "#modules/pharmacy/index.js";

export function isAdult(birthDate, today) {
  if (!birthDate) return false;
  return ageOn(birthDate, today).years >= ADULT_AGE_YEARS;
}

/**
 * The checks of one order against the patient and the admission's other orders. `body` is the request, `startAt` the instant it
 * starts (never null here). Returns everything both the check route and the save need:
 *   { allergy: { result, substances }, dose: { result, dailyDose, rule, ruleId }, duplicate: {orderId, itemName} | null,
 *     interactions: [{ otherOrderId, otherItemName, interactionId, severity, advice }], stopAt, needs: [{ field, code }] }
 */
export function composeChecks({ item, allergies, rule, adult, others, pairs, body, startAt, now }) {
  const substances = allergyMatches({ name: item.name, allergyTerms: item.allergyTerms }, allergies);
  const dose = inpatientDoseCheck({ dose: body.dose, frequency: body.frequency, minIntervalHours: body.minIntervalHours, rule, adult });
  const active = others.filter((o) => countsAsActive(o, now));
  const clash = duplicateOrder({ genericId: item.genericId, frequency: body.frequency }, active, now);
  const names = new Map(active.map((o) => [o.id, o.itemName]));
  const interactions = interactionFindings(item.genericId, active, pairs).map((f) => ({ ...f, otherItemName: names.get(f.otherOrderId) }));
  const used = dose.result === "NO_RULE" ? null : rule;
  return {
    allergy: { result: substances.length > 0 ? "MATCH" : "NONE", substances },
    dose: {
      result: dose.result,
      dailyDose: dose.dailyDose,
      rule: used ? { minSingle: Number(used.minSingle), maxSingle: Number(used.maxSingle), maxDaily: Number(used.maxDaily), unit: used.unit } : null,
      ruleId: used?.id ?? null,
    },
    duplicate: clash ? { orderId: clash.id, itemName: names.get(clash.id) ?? null } : null,
    interactions,
    stopAt: stopAtFor({ startAt, days: body.days, frequency: body.frequency }),
    needs: orderOverrideProblems(
      { allergyCheck: substances.length > 0 ? "MATCH" : "NONE", doseCheck: dose.result, interactions },
      { allergyOverrideReason: body.allergyOverrideReason ?? null, doseOverrideReason: body.doseOverrideReason ?? null, interactionOverrides: body.interactionOverrides ?? [] },
    ),
  };
}

