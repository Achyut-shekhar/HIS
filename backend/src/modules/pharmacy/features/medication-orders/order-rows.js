// A PharmacyOrderRow (shared/contracts/medication.js header): an order with what the pharmacist needs beside it, from the rows of order-view.js.
import { hospitalDate } from "@his/shared/dates";
import { ageText } from "@his/shared/patient-rules";
import { allergyMatches } from "@his/shared/prescription-rules";
import { ageOn } from "@his/shared/dates";
import { countsAsActive, findingsOf, toOrderView } from "./order-view.js";
import * as repo from "./medication-orders.repo.js";

export const HIGH_ALERT_KIND = "pharmacy.high_alert_check";

const patientOf = (a, today) => ({
  id: a.patientId,
  uhid: a.uhid,
  fullName: a.fullName,
  sex: a.sex,
  ageText: ageText(a.birthDate, today, { estimated: a.birthDateEstimated === true }),
  ageYears: ageOn(a.birthDate, today).years,
});

/** The patient's allergy substances an order's drug matches (the MATCH result's words), or none when it does not match. */
export const matchedSubstances = (o, allergy) => (o.allergyCheck === "MATCH" ? allergyMatches({ name: o.genericName, allergyTerms: o.allergyTerms }, allergy?.items ?? []) : []);

/**
 * Rows for `orders` (ORDER_COLUMNS rows). `youCan` is { verify, secondCheck(order) }: whether the caller may verify, and a function for the
 * second check (a different pharmacist from the first verifier). The patient, ward, bed and allergies are read once per admission.
 */
export async function buildRows(db, orders, { now, canVerify, staffId }) {
  const today = hospitalDate(now);
  const admissionIds = [...new Set(orders.map((o) => o.admissionId))];
  const patientIds = [...new Set(orders.map((o) => o.patientId))];
  const [facts, allergies, active, findings, approvals] = await Promise.all([
    repo.admissionFacts(db, admissionIds),
    repo.allergiesOf(db, patientIds),
    repo.activeOrdersOf(db, admissionIds),
    findingsOf(db, orders.map((o) => o.id)),
    repo.pendingApprovals(db, HIGH_ALERT_KIND, orders.map((o) => o.id)),
  ]);
  return orders.map((o) => {
    const a = facts.get(o.admissionId);
    return {
      order: toOrderView(o, { findings: findings.get(o.id), substances: matchedSubstances(o, allergies.get(o.patientId)), now }),
      patient: patientOf(a, today),
      ipNo: a.ipNo,
      ward: a.unitId ? { id: a.unitId, name: a.unitName } : null,
      bed: a.bedId ? { id: a.bedId, code: a.bedCode } : null,
      allergies: { reviewed: a.allergiesReviewed, ...allergies.get(o.patientId) },
      otherActiveOrders: active
        .get(o.admissionId)
        .filter((x) => x.id !== o.id && countsAsActive(x, now))
        .map((x) => ({ orderId: x.id, itemName: x.itemName, dose: Number(x.dose), doseUnit: x.doseUnit, route: x.route, frequency: x.frequency })),
      approvalId: approvals.get(o.id) ?? null,
      youCanVerify: canVerify && o.status === "PENDING_VERIFY" && a.status === "IN_WARD",
      youCanSecondCheck: canVerify && o.status === "AWAITING_SECOND_CHECK" && a.status === "IN_WARD" && o.verifiedById !== staffId,
    };
  });
}
