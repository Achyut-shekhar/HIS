// The billing.ip_concession approval kind (slice 28, E3). The billing executive's proposal is an ip_concession row (PENDING); the billing head decides it within their CONCESSION
// limit (the amount plus every concession already approved on the admission, BL4) and the medical superintendent above it. A second person decides: the database refuses maker = checker,
// and approving needs a re-authentication within 5 minutes. Approve and reject are both limited (BL7).
//
// apply runs in the approving transaction (the request is already APPROVED, which the guard reads): it locks the admission and its encounter, then the concession, re-checks every
// refusal of the proposal under the lock (409 concession_not_allowed: the decision rolls back and the request stays PENDING, so the approver rejects it), and marks it APPROVED.
import { CONCESSION_REFUSAL_TEXT, concessionPosition, limitAmountPaise, maxConcessionPaise } from "@his/shared/billing-control-rules";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import { lockAdmission } from "../../internal/admission-account.js";
import { aboveYourLimitMarks, checkLimit, withinLimitFor } from "../../internal/limits.js";
import { CONCESSION_KIND, CONCESSION_LOCK, refusalOf, refusalProblem } from "./concessions.service.js";
import * as repo from "./concessions.repo.js";

const LIMIT_SCOPE = "CONCESSION";

async function loadRow(db, id) {
  const row = await repo.findRow(db, id);
  if (!row) throw new Error("billing.ip_concession: no such concession"); // never deleted: a bug
  return row;
}

/** What the limit is checked against: this concession plus every one already approved on the admission (BL4). A decided one counts itself in the sum. */
async function limitAmount(db, row) {
  const approved = await repo.approvedSum(db, row.admissionId);
  return limitAmountPaise(CONCESSION_KIND, { concessionPaise: row.amountPaise, approvedOnAdmissionPaise: row.status === "APPROVED" ? approved - row.amountPaise : approved });
}
const amountOf = async (db, request) => limitAmount(db, await loadRow(db, request.subjectId));

/** What the approver signs: the immutable facts of the proposal. */
async function payload(db, id) {
  const r = await loadRow(db, id);
  return { admissionId: r.admissionId, amountPaise: r.amountPaise, reasonCode: r.reasonCode, note: r.note ?? null };
}

/** The detail GET /approvals/:id shows: the concession, the admission, what the patient owes and the limit's amount; `stale` is the refusal code apply would raise now (while PENDING). */
async function describe(db, request, { actor } = {}) {
  // The Review names the patient (full name, UHID), so opening it is an access to the admission (as the bill it summarises, BL-P2): logged in the reader's own transaction.
  if (actor?.userId && typeof db.$transaction === "function") {
    return withTx(db, { userId: actor.userId }, async (tx) => {
      const out = await describe(tx, request);
      if (out.admission) await recordAccess(tx, "admission", out.admission.id);
      return out;
    });
  }
  const r = await loadRow(db, request.subjectId);
  const adm = await repo.admissionOf(db, r.id);
  const refusal = await refusalOf(db, r.admissionId, r.amountPaise);
  const pos = refusal ? concessionPosition(refusal.facts) : null;
  const position = pos ? { known: pos.known, duePaise: pos.duePaise, payerPaysPaise: pos.payerPaysPaise, patientPaysPaise: pos.patientPaysPaise, maxConcessionPaise: maxConcessionPaise(pos) } : null;
  const approved = await repo.approvedSum(db, r.admissionId);
  const approvedOnAdmissionPaise = r.status === "APPROVED" ? approved - r.amountPaise : approved;
  return {
    // The fields the Review reads sit inside `concession` (BL-M2/BL-A1); admission, position and limitAmountPaise stay as they were.
    concession: {
      id: r.id,
      status: r.status,
      amountPaise: r.amountPaise,
      reasonCode: r.reasonCode,
      reasonName: r.reasonName,
      reason: { code: r.reasonCode, name: r.reasonName },
      note: r.note,
      proposedBy: r.proposedBy,
      proposedAt: r.proposedAt,
      patient: adm ? adm.patient : null,
      ipNo: adm ? adm.ipNo : null,
      payer: adm ? { kind: adm.payerKind, priceList: { name: adm.payerName } } : null,
      approvedOnAdmissionPaise,
      position,
    },
    admission: adm ? { id: adm.admissionId, ipNo: adm.ipNo, patient: adm.patient, payerName: adm.payerName } : null,
    position,
    limitAmountPaise: await limitAmount(db, r),
    stale: request.status === "PENDING" && refusal?.reason ? refusal.reason : null,
    staleText: request.status === "PENDING" && refusal?.reason ? CONCESSION_REFUSAL_TEXT[refusal.reason] : null,
  };
}

/** For lists: blockedBy "concession_stale" when the concession would be refused now; else "above_your_limit" for a viewer whose CONCESSION limit is below it. */
async function annotate(db, requests, { actor } = {}) {
  const above = await aboveYourLimitMarks(db, actor, LIMIT_SCOPE, requests, (r) => amountOf(db, r));
  const out = new Map();
  for (const r of requests) {
    const row = await repo.findRow(db, r.subjectId);
    const refusal = row && row.status === "PENDING" ? (await refusalOf(db, row.admissionId, row.amountPaise))?.reason : null;
    out.set(r.id, { blockedBy: refusal ? "concession_stale" : (above.get(r.id) ?? null) });
  }
  return out;
}

async function checkDecider(tx, request, actor) {
  await checkLimit(tx, actor.userId, LIMIT_SCOPE, await amountOf(tx, request));
}

function canDecideFor(db, requests, actor) {
  return withinLimitFor(db, actor.userId, LIMIT_SCOPE, requests, (r) => amountOf(db, r));
}

/** Approves: the admission, then the concession, locked; every refusal of the proposal again; PENDING -> APPROVED. Returns { concessionId, amountPaise }. */
async function apply(tx, request) {
  const seen = await loadRow(tx, request.subjectId);
  const adm = await lockAdmission(tx, seen.admissionId);
  if (!adm) throw new Error("billing.ip_concession: the admission is missing");
  const c = await repo.lockConcession(tx, request.subjectId);
  if (!c) throw new Error("billing.ip_concession: no such concession");
  if (c.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This concession has already been decided", { status: c.status });
  const { reason, facts } = await refusalOf(tx, adm.id, c.amountPaise);
  if (reason) throw refusalProblem(reason, facts);
  if ((await repo.setStatus(tx, { id: c.id, status: "APPROVED" })) !== 1) throw new Error("billing.ip_concession: the locked concession did not change");
  return { concessionId: c.id, amountPaise: c.amountPaise };
}

/** A rejection or a withdrawal: the concession follows the request (the guard checks they agree). */
async function onDecided(tx, request, { action }) {
  const seen = await loadRow(tx, request.subjectId);
  await lockAdmission(tx, seen.admissionId);
  await repo.lockConcession(tx, request.subjectId);
  if ((await repo.setStatus(tx, { id: request.subjectId, status: action === "reject" ? "REJECTED" : "WITHDRAWN" })) !== 1) throw new Error("billing.ip_concession: the decided concession was not pending");
}

export const concessionKind = Object.freeze({
  kind: CONCESSION_KIND,
  title: "Inpatient concession",
  approvePermission: "billing.concession.approve",
  readPermission: "billing.concession.read",
  lockName: CONCESSION_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  checkDecider,
  canDecideFor,
  apply,
  onDecided,
});
