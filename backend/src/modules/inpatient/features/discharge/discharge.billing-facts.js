// What billing reads from the inpatient side for the bill account and the final bill (slice 24): the final bill's readiness reasons and the clinical facts of
// the gate pass check (a live advice, the latest summary signed, both clearances). Billing never imports inpatient: composition (modules/index.js) hands
// this object to createBillingModule as `dischargeFacts`. `row` is { id, encounterId }.
import { gatePassOfAdmission } from "./departure.service.js";
import { finalBillReadiness } from "./discharge.readiness.js";
import * as repo from "./discharge.repo.js";

export const dischargeFactsForBilling = Object.freeze({
  /** Check 1's reasons for the admission (every reason at once); [] means the final bill may be made as far as the clinical side goes. */
  finalBillReasons: (db, row, now) => finalBillReadiness(db, row, now),
  /** The newest gate pass of the admission as the bill account shows it (GatePass shape), or null. */
  gatePassOf: (db, admissionId) => gatePassOfAdmission(db, admissionId),
  /** summarySigned: some version is signed (an amendment still in draft leaves the signed one in force, as the database guards read it).
   * { hasLiveAdvice, summarySigned, nursingCleared, pharmacyCleared } of the admission. */
  async clinicalFacts(db, row) {
    const [advice, versions, nursing, pharmacy] = await Promise.all([
      repo.liveAdviceId(db, row.id),
      repo.summaryVersionsOf(db, row.id),
      repo.liveClearanceId(db, row.id, "NURSING"),
      repo.liveClearanceId(db, row.id, "PHARMACY"),
    ]);
    return { hasLiveAdvice: advice !== null, summarySigned: versions.some((v) => v.status === "SIGNED"), nursingCleared: nursing !== null, pharmacyCleared: pharmacy !== null };
  },
});
