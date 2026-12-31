// The views of an insurance case (slice 27, E4 and E5): CaseRow, CaseView and the bill's InsuranceBillBlock, built from the database's facts and the shared rules
// (insurance-rules.js: the next step, the flags, the tab, the ageing). Money is positive integer paise. The policy number is in the eligibility only here, and the caller's
// route needs billing.insurance.read for it (BI21).
import { ageOn, daysBetween, hospitalDate } from "@his/shared/dates";
import {
  CASE_STATUS_LABELS,
  CLAIM_UPLOAD_DAYS_DEFAULT,
  allowedSteps,
  ageingDays,
  caseFlags,
  caseTab,
  claimUploadDeadline,
  closable,
  eligibilityChecks,
  nextStep,
  payerAndPatientParts,
  uploadOverdue,
  waitedText,
} from "@his/shared/insurance-rules";
import { ageText } from "@his/shared/patient-rules";
import * as repo from "./insurance.repo.js";
import { admissionPackageView } from "../package-attach/attach.service.js";

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const num = (t) => (t === null || t === undefined ? null : Number(t));
const person = (staffId, fullName) => ({ staffId: staffId ?? null, fullName });
export const held = (caller, code) => caller?.permissions?.get(code)?.all === true;

/** The facts the rules need, from a head row and its money. */
function factsOf(head, m, { today, now, eligibilityDone, finalCurrent, uploadDays }) {
  const gatePassDate = head.gatePassAt ? hospitalDate(new Date(head.gatePassAt)) : null;
  const outstandingPaise = m.creditPaise > 0 ? m.creditPaise - m.paymentsPaise - m.deductionsPaise - m.writtenOffPaise : 0;
  return {
    status: head.status,
    eligibilityDone,
    admittedAt: iso(head.admittedAt),
    now: iso(now),
    today,
    runningBillPaise: m.runningBillPaise,
    approvedPaise: num(head.approved),
    finalBillCurrent: finalCurrent === true,
    stayEnded: head.admissionStatus === "ENDED",
    creditApproved: m.creditPaise > 0,
    gatePassDate,
    uploadDays,
    outstandingPaise,
  };
}

/** One list row from a head row and what the list query computed (or readCase computed), for `now`. */
export function rowFrom(head, calc, { now }) {
  const today = hospitalDate(now);
  const m = {
    runningBillPaise: calc.runningBillPaise,
    creditPaise: calc.creditPaise,
    paymentsPaise: calc.paymentsPaise ?? 0,
    deductionsPaise: calc.deductionsPaise ?? 0,
    writtenOffPaise: calc.writtenOffPaise ?? 0,
  };
  const f = factsOf(head, m, { today, now, eligibilityDone: calc.eligibilityDone, finalCurrent: calc.finalCurrent, uploadDays: calc.uploadDays });
  const flags = caseFlags(f);
  const waitedDays = Math.max(0, daysBetween(hospitalDate(new Date(head.statusSince)), today));
  const outstanding = calc.outstandingPaise ?? f.outstandingPaise;
  const step = nextStep({ ...f, outstandingPaise: outstanding });
  return {
    facts: { ...f, outstandingPaise: outstanding },
    row: {
      id: head.id,
      admissionId: head.admissionId,
      ipNo: head.ipNo,
      patient: { id: head.patientId, uhid: head.uhid, fullName: head.patientName },
      payer: { id: head.priceListId, name: head.payerName, payerType: head.payerType },
      status: head.status,
      statusText: CASE_STATUS_LABELS[head.status],
      nextStep: step,
      flags,
      tab: caseTab({ status: head.status, flags, outstandingPaise: outstanding }),
      waitedDays,
      waitedText: waitedText(waitedDays),
      outstandingPaise: outstanding > 0 ? outstanding : null,
      ageingDays: f.gatePassDate && outstanding > 0 ? ageingDays(f.gatePassDate, today) : null,
      version: head.version,
    },
  };
}

/** The list-query row (openCaseRows) as a CaseRow. */
export function listRow(r, { now }) {
  const out = rowFrom(r, {
    runningBillPaise: num(r.running),
    creditPaise: num(r.credit),
    outstandingPaise: num(r.credit) > 0 ? num(r.outstanding) : 0,
    eligibilityDone: r.eligibilityDone === true,
    finalCurrent: r.finalCurrent === true,
    uploadDays: r.uploadDays > 0 ? r.uploadDays : CLAIM_UPLOAD_DAYS_DEFAULT,
  }, { now });
  return out.row;
}

const eligibilityView = (e, head, bed) => {
  if (!e) return null;
  return {
    payer: { id: e.priceListId, name: e.payerName, payerType: e.payerType },
    policyNumber: e.policyNumber,
    memberName: e.memberName,
    relationship: e.relationship,
    policyValidUntil: e.policyValidUntil,
    policyWarningAcknowledged: e.ack === true,
    idProof: { type: e.idType, last4: e.idLast4 },
    sumInsuredPaise: num(e.sumInsured),
    coPayPercent: e.coPayPercent,
    eligibleBedClass: e.eligibleBedClass,
    eligibleRoomRentPaise: num(e.eligibleRent),
    consentSignedOn: e.consentSignedOn,
    recordedAt: iso(e.recordedAt),
    recordedBy: person(e.staffId, e.staffName),
    checks: eligibilityChecks({
      payerPriceListId: e.priceListId,
      admissionPriceListId: head.priceListId,
      policyValidUntil: e.policyValidUntil,
      admissionDate: hospitalDate(new Date(head.admittedAt)),
      eligibleBedClass: e.eligibleBedClass,
      eligibleRoomRentPaise: num(e.eligibleRent),
      currentBedClass: bed?.bedClass ?? null,
      currentRatePaise: null,
    }),
  };
};

const eventView = (e) => {
  const d = e.details ?? {};
  return {
    id: e.id,
    kind: e.kind,
    occurredAt: e.occurredAt,
    recordedAt: e.recordedAt,
    recordedBy: person(e.staffId, e.staffName),
    reference: e.reference,
    amountPaise: e.amountPaise,
    howSent: e.howSent,
    note: e.note,
    documents: e.documents,
    releaseNumber: e.releaseNumber,
    deductionReason: e.deductionReason,
    receivedOn: e.receivedOn,
    details: d,
  };
};

/**
 * The CaseView of a case, or null. caller: { permissions } for `youCan`. No lock. The access row is the caller's job (the route's service writes it).
 */
export async function readCase(db, { id, caller, now }) {
  const head = await repo.caseHead(db, id);
  if (!head) return null;
  const today = hospitalDate(now);
  const [m, elig, events, final, credit, pending, bed, medicoLegal, rule, pkg] = await Promise.all([
    repo.moneyOfCase(db, { caseId: head.id, admissionId: head.admissionId }),
    repo.latestEligibility(db, head.id),
    repo.eventsOf(db, head.id),
    repo.liveFinalOf(db, head.admissionId),
    repo.creditOfCase(db, head.id),
    repo.pendingClose(db, head.id),
    repo.bedOfAdmission(db, head.admissionId),
    repo.medicoLegalOf(db, head.admissionId),
    repo.uploadDaysOf(db, head.priceListId),
    admissionPackageView(db, head.admissionId),
  ]);
  const uploadDays = rule ?? CLAIM_UPLOAD_DAYS_DEFAULT;
  const { row, facts } = rowFrom(head, { ...m, outstandingPaise: m.creditPaise > 0 ? m.creditPaise - m.paymentsPaise - m.deductionsPaise - m.writtenOffPaise : 0, eligibilityDone: elig !== null, finalCurrent: final?.current === true, uploadDays }, { now });
  const due = Math.max(0, -m.balancePaise);
  let payerPart = null;
  let patientPart = null;
  if (head.finalApproved !== null) {
    if (m.creditPaise > 0) {
      payerPart = m.creditPaise;
      patientPart = 0;
    } else {
      const parts = payerAndPatientParts(num(head.finalApproved), due);
      payerPart = parts.payerPaysPaise;
      patientPart = parts.patientPaysPaise;
    }
  }
  const open = !["CLOSED", "CANCELLED"].includes(head.status);
  const outstanding = facts.outstandingPaise;
  const canWrite = held(caller, "billing.insurance.write") && open;
  const closeRoute = !open || pending || !closable(head.status) ? null : outstanding === 0 && !(m.deductionsPaise > 0) ? (held(caller, "billing.insurance.write") ? "DIRECT" : null) : held(caller, "billing.claim.close.propose") ? "PROPOSE" : null;
  const gatePassDate = facts.gatePassDate;
  const view = {
    ...row,
    admission: {
      admittedAt: iso(head.admittedAt),
      status: head.admissionStatus,
      department: { id: head.departmentId, name: head.departmentName },
      ward: bed ? { id: bed.wardId, name: bed.wardName } : null,
      bed: bed ? { id: bed.bedId, code: bed.bedCode } : null,
      bedClass: bed?.bedClass ?? null,
      endedAt: iso(head.endedAt),
      gatePassDate,
      gatePassAt: iso(head.gatePassAt),
    },
    eligibility: eligibilityView(elig, head, bed),
    events: events.map(eventView),
    amounts: {
      requestedPaise: num(head.requested),
      approvedPaise: num(head.approved),
      runningBillPaise: m.runningBillPaise,
      finalApprovedPaise: num(head.finalApproved),
      coPayPaise: num(head.coPay),
      nonPayablePaise: num(head.nonPayable),
      finalBillPaise: final ? final.totalPaise : null,
      patientPartPaise: patientPart,
      payerPartPaise: payerPart,
      creditPaise: m.creditPaise > 0 ? m.creditPaise : null,
      paymentsPaise: m.paymentsPaise,
      deductionsPaise: m.deductionsPaise,
      writtenOffPaise: m.writtenOffPaise,
      outstandingPaise: Math.max(0, outstanding),
    },
    uploadDays,
    uploadDeadline: gatePassDate ? claimUploadDeadline(gatePassDate, uploadDays) : null,
    uploadOverdue: uploadOverdue({ status: head.status, gatePassDate, today, uploadDays }),
    finalBill: final ? { id: final.id, number: final.number, current: final.current, totalPaise: final.totalPaise, duePaise: due } : null,
    credit: credit ? { approvalRequestId: credit.approvalRequestId, status: credit.status, amountPaise: credit.amountPaise, payerReference: credit.payerReference } : null,
    closePending: pending ? { approvalRequestId: pending.approvalRequestId, writeOffPaise: pending.writeOffPaise, proposedBy: person(pending.staffId, pending.staffName), proposedAt: pending.proposedAt, reason: pending.reason } : null,
    medicoLegal,
    allowedSteps: canWrite ? allowedSteps(head.status) : [],
    package: pkg ?? null,
    youCan: {
      write: canWrite,
      viewPolicy: held(caller, "billing.insurance.read"),
      close: closeRoute,
      proposeCredit: held(caller, "billing.discharge_credit.propose") && head.status === "FINAL_APPROVED" && final?.current === true && !credit?.status?.match(/^(PENDING|APPROVED)$/) && head.admissionStatus === "IN_WARD",
      setRules: held(caller, "billing.insurance.rules"),
    },
  };
  return { view, head, money: m, facts, final, credit, elig, bed };
}

/** The InsuranceBillBlock of an admission (the bill page and the admission page), or null without a live case. Read-only. */
export async function insuranceBlock(db, { admissionId, now = new Date() }) {
  const live = await repo.liveCaseOfAdmission(db, admissionId);
  if (!live) return null;
  const head = await repo.caseHead(db, live.id);
  const [m, elig, final, rule] = await Promise.all([
    repo.moneyOfCase(db, { caseId: head.id, admissionId }),
    repo.latestEligibility(db, head.id),
    repo.liveFinalOf(db, admissionId),
    repo.uploadDaysOf(db, head.priceListId),
  ]);
  const { row } = rowFrom(head, { ...m, outstandingPaise: m.creditPaise > 0 ? m.creditPaise - m.paymentsPaise - m.deductionsPaise - m.writtenOffPaise : 0, eligibilityDone: elig !== null, finalCurrent: final?.current === true, uploadDays: rule ?? CLAIM_UPLOAD_DAYS_DEFAULT }, { now });
  const due = Math.max(0, -m.balancePaise);
  let payerPays = null;
  let patientPays = null;
  if (head.finalApproved !== null) {
    if (m.creditPaise > 0) {
      payerPays = m.creditPaise;
      patientPays = 0;
    } else {
      const p = payerAndPatientParts(num(head.finalApproved), due);
      payerPays = p.payerPaysPaise;
      patientPays = p.patientPaysPaise;
    }
  }
  return {
    caseId: head.id,
    status: head.status,
    statusText: CASE_STATUS_LABELS[head.status],
    payer: { id: head.priceListId, name: head.payerName, payerType: head.payerType },
    approvedPaise: num(head.approved),
    finalApprovedPaise: num(head.finalApproved),
    payerPaysPaise: payerPays,
    patientPaysPaise: patientPays,
    finalApprovalReference: head.finalReference,
    flags: row.flags,
    nextStep: { code: row.nextStep.code, text: row.nextStep.text },
  };
}

export const patientOf = (head, today) => ({
  id: head.patientId,
  uhid: head.uhid,
  fullName: head.patientName,
  sex: head.sex,
  ageText: ageText(head.birthDate, today, { estimated: head.birthDateEstimated === true }),
  ageYears: head.birthDate ? ageOn(head.birthDate, today).years : null,
});
