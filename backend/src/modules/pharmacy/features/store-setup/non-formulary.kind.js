// The pharmacy.non_formulary_use approval kind (slice 29, E2, ST4): the medical superintendent approves a doctor's request to use a medicine outside the formulary for one patient (a
// re-authentication within 5 minutes; a second person: the database refuses maker = checker). Approved, pharmacy_non_formulary_valid lets it be prescribed or ordered until the encounter
// ends or 30 days pass. Stale (refused at the decision, 409 conflict): the visit or admission is over, or the medicine entered the formulary or went inactive meanwhile.
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import { NON_FORMULARY_KIND, NON_FORMULARY_LOCK, staleOf, useView } from "./non-formulary.service.js";
import * as repo from "./non-formulary.repo.js";

async function loadUse(db, id) {
  const u = await repo.useById(db, id);
  if (!u) throw new Error("pharmacy.non_formulary_use: no such request"); // never deleted: a bug
  return u;
}

async function payload(db, id) {
  const u = await loadUse(db, id);
  return { patientId: u.patientId, encounterId: u.encounterId, encounterKind: u.kind, itemId: u.itemId, reason: u.reason };
}

/** The Review names the patient, so opening it is an access to the patient, logged in the reader's own transaction. */
async function describe(db, request, { actor } = {}) {
  if (actor?.userId && typeof db.$transaction === "function") {
    return withTx(db, { userId: actor.userId }, async (tx) => {
      const out = await describe(tx, request);
      await recordAccess(tx, "patient", (await loadUse(tx, request.subjectId)).patientId);
      return out;
    });
  }
  const u = await loadUse(db, request.subjectId);
  return { use: useView(u), stale: request.status === "PENDING" ? await staleOf(db, u) : null };
}

async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) out.set(r.id, { blockedBy: r.status === "PENDING" ? await staleOf(db, await loadUse(db, r.subjectId)) : null });
  return out;
}

/** Approves: PENDING to APPROVED (the guard checks the approver and the request agree). Returns { useId }. */
async function apply(tx, request) {
  const locked = await repo.lockUse(tx, request.subjectId);
  if (!locked) throw new Error("pharmacy.non_formulary_use: no such request");
  if (locked.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This request has already been decided", { status: locked.status });
  const u = await loadUse(tx, request.subjectId);
  if (await staleOf(tx, u)) throw new HttpProblem(409, PROBLEM.CONFLICT, "The visit or admission is over, or the medicine changed, since this was asked: reject it");
  if ((await repo.setStatus(tx, { id: u.id, status: "APPROVED" })) !== 1) throw new Error("pharmacy.non_formulary_use: the locked request did not change");
  return { useId: u.id };
}

async function onDecided(tx, request, { action }) {
  await repo.lockUse(tx, request.subjectId);
  if ((await repo.setStatus(tx, { id: request.subjectId, status: action === "reject" ? "REJECTED" : "WITHDRAWN" })) !== 1) throw new Error("pharmacy.non_formulary_use: the decided request was not pending");
}

export const nonFormularyKind = Object.freeze({
  kind: NON_FORMULARY_KIND,
  title: "Non-formulary medicine",
  approvePermission: "pharmacy.non_formulary.approve",
  // Only the requesting doctor (as maker) and the medical superintendent open a request: it names the patient, and any doctor holds the
  // request permission hospital-wide, so it must not be the read permission too.
  readPermission: "pharmacy.non_formulary.approve",
  lockName: NON_FORMULARY_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
  onDecided,
});
