// What a maker's 201 says for a proposal (slice 27): the approval request's id and its summary as the proposer may see it.
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";

/** ProposalAnswer: { approvalRequestId, status, approvalRequest }. */
export async function proposalAnswer({ prisma, approvals, auth, approvalRequestId, now }) {
  const approvalRequest = await approvals.getSummary(prisma, actorFromAuth(auth), approvalRequestId, { today: hospitalDate(now) });
  return { approvalRequestId, status: approvalRequest.status, approvalRequest };
}

/** The approval request of a proposal row (kind + subject id), or null. */
export async function approvalIdOf(db, kind, subjectId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM approval_request WHERE kind = ${kind} AND subject_id = ${subjectId}::uuid`;
  return r?.id ?? null;
}
