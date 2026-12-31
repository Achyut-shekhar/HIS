// What must be true before the final bill (check 1) and the gate pass (check 2): the facts are read here from the inpatient, lab, radiology, OT,
// pharmacy-return and census tables; the words and the "every reason at once" rule are the shared pure rules (shared/src/discharge-rules.js).
// The billing facts (a current final bill, the balance, an approved credit, a refund request) belong to billing: they come in as `billFacts`.
import { censusDatesNeeded, finalBillReasons, gatePassReasons, missingCensusDates } from "@his/shared/discharge-rules";
import { getCensusFirstDate } from "#platform/settings/index.js";
import { liveRecordId } from "../../internal/stay-end-reads.js";
import * as repo from "./discharge.repo.js";

/** The billing facts when billing gives none yet: no current final bill. */
export const NO_BILL_FACTS = Object.freeze({ currentFinalBill: false, balancePaise: 0, creditApproved: false, refundRequested: false });

/**
 * The census dates still missing before the final bill: every hospital date from the first night through yesterday, from the census's first date on
 * (a date before it never has a run), without a current successful run. Oldest first. Nothing is needed while the census is not switched on.
 */
export async function missingCensusDatesOf(db, admissionId, now) {
  const first = await getCensusFirstDate(db);
  if (first === null || first === undefined) return [];
  const startedAt = await repo.firstStayStartedAt(db, admissionId);
  if (startedAt === null) return [];
  // A stay that has ended needs no night after it (SE-M7); a night whose census counted the patient at or after a recorded time of death is run again (SE9).
  const endedAt = await repo.stayEndedAt(db, admissionId);
  const needed = censusDatesNeeded(startedAt, endedAt ?? now).filter((d) => d >= first);
  if (needed.length === 0) return [];
  const ran = await repo.censusDatesRun(db, needed[0], needed[needed.length - 1]);
  const stale = await repo.censusDatesCountedAfterDeath(db, admissionId);
  return missingCensusDates(needed, ran.filter((d) => !stale.includes(d)));
}

/** The facts of check 1 for the admission row (ADMISSION_COLUMNS): { hasLiveAdvice, pharmacyCleared, pending..., openChargeExceptions, missingCensusDates }. */
export async function finalBillFacts(db, row, now) {
  const [advice, pharmacy, lab, rad, ot, returns, exceptions, dates, endRecord] = await Promise.all([
    repo.liveAdviceId(db, row.id),
    repo.liveClearanceId(db, row.id, "PHARMACY"),
    repo.pendingLabOrders(db, row.encounterId),
    repo.pendingRadiologyOrders(db, row.encounterId),
    repo.pendingOtBookings(db, row.id),
    repo.pendingReturns(db, row.id),
    repo.openChargeExceptions(db, row.encounterId),
    missingCensusDatesOf(db, row.id, now),
    liveRecordId(db, row.id),
  ]);
  // Slice 25 (E8): a stay that has a live (or ended) LAMA, death, referral or absconding record needs neither a live advice (item 1) nor the pharmacy clearance
  // (item 2); items 3 to 6 apply as before.
  const otherEnd = endRecord !== null;
  return {
    hasLiveAdvice: advice !== null || otherEnd,
    pharmacyCleared: pharmacy !== null || otherEnd,
    pendingLabOrders: lab,
    pendingRadiologyOrders: rad,
    pendingOtBookings: ot,
    pendingReturns: returns,
    openChargeExceptions: exceptions,
    missingCensusDates: dates,
  };
}

/** Check 1's reasons for the admission: [{ code, text, count?, dates? }] (empty: the final bill may be made as far as the clinical side goes). */
export async function finalBillReadiness(db, row, now) {
  return finalBillReasons(await finalBillFacts(db, row, now));
}

/** Check 2's reasons, from the clinical facts (advice, latest summary signed, both clearances) and `bill` (billing's facts, NO_BILL_FACTS by default). */
export async function gatePassReadiness(db, row, { bill = NO_BILL_FACTS, summarySigned, nursingCleared, pharmacyCleared, hasLiveAdvice }) {
  return gatePassReasons({ hasLiveAdvice, summarySigned, nursingCleared, pharmacyCleared, ...bill });
}
