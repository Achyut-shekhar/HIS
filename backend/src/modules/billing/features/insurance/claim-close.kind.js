// The billing.claim_close approval kind (slice 27, E4.6, BI18). A claim with money still outstanding is closed only by writing the outstanding amount off, which the
// billing head approves (a second person: the database refuses maker = checker, and approving needs a re-authentication within 5 minutes). The proposal is an
// ins_claim_close row (PENDING) for exactly the amount outstanding when it was made.
//
// apply runs in the approving transaction (the request is already APPROVED, which the guard reads): it locks the admission, then the case, then the proposal, re-checks
// that the case can still close and that the outstanding amount still equals the write-off (a payment or a deduction recorded since makes it stale: 409, the decision rolls
// back and the approver rejects), marks the proposal APPROVED and records the CLOSED step with the write-off. A rejection or a withdrawal only marks the proposal.
import { limitAmountPaise } from "@his/shared/billing-control-rules";
import { hospitalDate } from "@his/shared/dates";
import { closable } from "@his/shared/insurance-rules";
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import { lockAdmission } from "../../internal/admission-account.js";
import { aboveYourLimitMarks, checkLimit, withinLimitFor } from "../../internal/limits.js";
import * as repo from "./insurance.repo.js";

export const CLAIM_CLOSE_KIND = "billing.claim_close";
export const CLAIM_CLOSE_LOCK = "billing.claim_close";

async function loadClose(db, id) {
  const x = await repo.closeById(db, id);
  if (!x) throw new Error("billing.claim_close: no such write-off proposal"); // never deleted: a bug
  return x;
}

const outstandingOf = (m) => (m.creditPaise > 0 ? m.creditPaise - m.paymentsPaise - m.deductionsPaise - m.writtenOffPaise : 0);

/** Why the write-off cannot be approved now ("claim_close_stale"), or null. */
async function staleOf(db, x) {
  const head = await repo.caseHead(db, x.caseId);
  if (!head || !closable(head.status)) return "claim_close_stale";
  const m = await repo.moneyOfCase(db, { caseId: x.caseId, admissionId: head.admissionId });
  return outstandingOf(m) === x.writeOffPaise ? null : "claim_close_stale";
}

/** What the approver signs: the immutable facts of the proposal. */
async function payload(db, id) {
  const x = await loadClose(db, id);
  return { caseId: x.caseId, writeOffPaise: x.writeOffPaise, reason: x.reason };
}

/** The detail GET /approvals/:id shows. `stale` says why it cannot be approved now. */
async function describe(db, request) {
  const x = await loadClose(db, request.subjectId);
  const head = await repo.caseHead(db, x.caseId);
  const m = await repo.moneyOfCase(db, { caseId: x.caseId, admissionId: head.admissionId });
  const events = await repo.eventsOf(db, x.caseId);
  return {
    claimClose: {
      id: x.id,
      status: x.status,
      caseId: x.caseId,
      patient: { id: head.patientId, uhid: head.uhid, fullName: head.patientName },
      ipNo: head.ipNo,
      payer: { id: head.priceListId, name: head.payerName, payerType: head.payerType },
      creditPaise: m.creditPaise,
      paymentsPaise: m.paymentsPaise,
      deductionsPaise: m.deductionsPaise,
      writeOffPaise: x.writeOffPaise,
      limitAmountPaise: limitAmountPaise(CLAIM_CLOSE_KIND, { writeOffPaise: x.writeOffPaise, deductionsPaise: m.deductionsPaise }), // what the approver's WRITE_OFF limit is checked against (E2)
      // each deduction with its reason (E7: the Review lists them)
      deductions: events.filter((e) => e.kind === "DEDUCTION").map((e) => ({ amountPaise: e.amountPaise, reason: e.deductionReason, note: e.note ?? null, receivedOn: e.receivedOn ?? hospitalDate(new Date(e.occurredAt ?? e.recordedAt)), recordedAt: e.recordedAt })),
      reason: x.reason,
      proposedBy: { staffId: x.staffId ?? null, fullName: x.staffName },
    },
    stale: request.status === "PENDING" ? await staleOf(db, x) : null,
  };
}

const LIMIT_SCOPE = "WRITE_OFF";

/** What the WRITE_OFF limit checks (E2): the write-off plus every deduction recorded on the case. */
async function amountOf(db, request) {
  const x = await loadClose(db, request.subjectId);
  const head = await repo.caseHead(db, x.caseId);
  const m = await repo.moneyOfCase(db, { caseId: x.caseId, admissionId: head.admissionId });
  return limitAmountPaise(CLAIM_CLOSE_KIND, { writeOffPaise: x.writeOffPaise, deductionsPaise: m.deductionsPaise });
}

async function annotate(db, requests, { actor } = {}) {
  const out = new Map();
  const above = await aboveYourLimitMarks(db, actor, LIMIT_SCOPE, requests, (r) => amountOf(db, r));
  for (const r of requests) {
    const x = r.status === "PENDING" ? await repo.closeById(db, r.subjectId) : null;
    out.set(r.id, { blockedBy: x && (await staleOf(db, x)) ? "claim_close_stale" : (above.get(r.id) ?? null) });
  }
  return out;
}

/** Approve and reject both need the write-off plus the deductions within the decider's limit (BL7). */
async function checkDecider(tx, request, actor) {
  await checkLimit(tx, actor.userId, LIMIT_SCOPE, await amountOf(tx, request));
}

function canDecideFor(db, requests, actor) {
  return withinLimitFor(db, actor.userId, LIMIT_SCOPE, requests, (r) => amountOf(db, r));
}

async function apply(tx, request) {
  const x0 = await loadClose(tx, request.subjectId);
  const admissionId = await repo.admissionOfCase(tx, x0.caseId);
  await lockAdmission(tx, admissionId); // the admission, its encounter, then the case, then the proposal
  const c = await repo.lockCase(tx, x0.caseId);
  const x = await repo.lockClose(tx, request.subjectId);
  if (!c || !x) throw new Error("billing.claim_close: no such write-off proposal");
  if (x.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This write-off has already been decided", { status: x.status });
  if (await staleOf(tx, x)) throw new HttpProblem(409, PROBLEM.CLAIM_NOT_CLOSABLE, "Money was received or deducted since this was proposed: reject it and propose again", { outstandingPaise: x.writeOffPaise });
  if ((await repo.setCloseStatus(tx, { id: x.id, status: "APPROVED" })) !== 1) throw new Error("billing.claim_close: the locked proposal did not change");
  await repo.insertEvent(tx, { caseId: c.id, kind: "CLOSED", occurredAt: new Date().toISOString(), amountPaise: x.writeOffPaise, closeId: x.id, note: x0.reason });
  return { caseId: c.id, writeOffPaise: x.writeOffPaise };
}

/** A rejection or a withdrawal: the proposal follows the request (the guard checks they agree). */
async function onDecided(tx, request, { action }) {
  const x = await loadClose(tx, request.subjectId);
  const admissionId = await repo.admissionOfCase(tx, x.caseId);
  await lockAdmission(tx, admissionId);
  await repo.lockCase(tx, x.caseId);
  await repo.lockClose(tx, x.id);
  if ((await repo.setCloseStatus(tx, { id: x.id, status: action === "reject" ? "REJECTED" : "WITHDRAWN" })) !== 1) throw new Error("billing.claim_close: the decided write-off was not pending");
}

export const claimCloseKind = Object.freeze({
  kind: CLAIM_CLOSE_KIND,
  title: "Claim write-off",
  approvePermission: "billing.claim.close.approve",
  readPermission: "billing.insurance.read",
  lockName: CLAIM_CLOSE_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  checkDecider,
  canDecideFor,
  apply,
  onDecided,
});
