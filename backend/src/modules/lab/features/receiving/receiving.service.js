// Receiving and rejecting samples (spec L4; workflows Lab 4). The technician types or scans the sample number;
// a rejection needs a reason and makes the replacement (an AWAITING_COLLECTION sample of the same tests, linked
// to the rejected one) in the same transaction. A cancelled test is left out of the replacement.
//
// Lock order: the Idempotency-Key (reject) -> the sample FOR UPDATE. Two receives of one sample queue on the row:
// the second sees RECEIVED and answers already_received.
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { iso, patientBrief, person } from "../../internal/lab-common.js";
import * as repo from "./receiving.repo.js";

export const REJECT_SCOPE = "lab.reject";

/** POST /lab/samples/receive { sampleNo }: { sample }. 404 sample_not_found; 409 already_received { sampleId } (received or rejected already). */
export async function receive({ prisma, ctx, sampleNo, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const s = await repo.lockByNumber(tx, sampleNo);
    if (!s) throw new HttpProblem(404, PROBLEM.SAMPLE_NOT_FOUND, "No sample has this number: check it against the label");
    if (s.status !== "COLLECTED") {
      throw new HttpProblem(409, PROBLEM.ALREADY_RECEIVED, s.status === "REJECTED" ? "This sample was rejected" : "This sample is already received", { sampleId: s.id });
    }
    if ((await repo.markReceived(tx, { id: s.id, version: s.version })) !== 1) throw new Error("receive: the locked sample did not change");
    const v = await repo.sampleView(tx, s.id);
    return {
      sample: {
        id: v.id,
        version: v.version,
        sampleNo: v.sampleNo,
        status: v.status,
        receivedAt: iso(v.receivedAt),
        receivedBy: person(v.receivedByStaffId, v.receivedByName),
        patient: patientBrief(v, today),
        tests: await repo.testNames(tx, v.id),
      },
    };
  });
}

/**
 * POST /lab/samples/:id/reject { version, reason, note }: { replayed, status, sample, recollection } (recollection is null
 * when every test was cancelled). 404; 409 conflict (stale version), invalid_state { status } (only a collected, or a received sample with no result, is rejected).
 */
export async function reject({ prisma, ctx, idem, id, body }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      const s = await repo.lockById(tx, id);
      if (!s) throw problems.notFound();
      if (s.version !== body.version) throw problems.conflict();
      if (s.status !== "COLLECTED" && s.status !== "RECEIVED") throw new HttpProblem(409, PROBLEM.INVALID_STATE, "Only a collected or received sample can be rejected", { status: s.status });
      if (s.status === "RECEIVED" && (await repo.hasResult(tx, s.id))) {
        throw new HttpProblem(409, PROBLEM.INVALID_STATE, "A result was already entered on this sample: it cannot be rejected", { status: s.status });
      }
      if ((await repo.markRejected(tx, { id: s.id, version: s.version, reason: body.reason, note: body.note })) !== 1) throw new Error("reject: the locked sample did not change");
      const tests = await repo.orderedTestsOf(tx, s.id);
      if (tests.length > 0) {
        const recollectionId = await repo.insertRecollection(tx, { encounterId: s.encounterId, patientId: s.patientId, container: s.container, rejectedId: s.id });
        for (const t of tests) await repo.insertSampleItem(tx, { sampleId: recollectionId, orderItemId: t.orderItemId });
      }
      return { status: 201, resourceId: s.id };
    });
    const v = await repo.sampleView(tx, out.resourceId);
    const re = await repo.recollectionOf(tx, out.resourceId);
    return {
      replayed: out.replayed,
      status: out.status,
      sample: { id: v.id, version: v.version, sampleNo: v.sampleNo, status: v.status, rejectReason: v.rejectReason, rejectNote: v.rejectNote, rejectedAt: iso(v.rejectedAt) },
      recollection: re ? { id: re.id, sampleNo: null, status: "AWAITING_COLLECTION", tests: await repo.orderedTestsOf(tx, re.id).then((r) => r.map((t) => t.name)) } : null,
    };
  });
}
