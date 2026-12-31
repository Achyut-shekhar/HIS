// Request schemas for /api/v1/approvals (the platform approvals inbox), shared
// by the API and the web app. Every object is strict.
import { z } from "zod";
import { noteText, requiredText, uuid } from "./common.js";

export const APPROVAL_STATUSES = Object.freeze(["PENDING", "APPROVED", "REJECTED", "WITHDRAWN"]);
/** "My requests" shows pending ones, or decided ones (approved, rejected or withdrawn). */
export const MINE_FILTERS = Object.freeze(["PENDING", "DECIDED"]);

const HASH_MESSAGE = "Reload the request: its fingerprint is missing or malformed";
const decisionNote = noteText(500);

export const approvalIdParams = z.object({ id: uuid("Not a valid request id") }).strict();

/** The approver signs what they saw: the payload hash from GET /approvals/:id. */
export const approveRequest = z
  .object({
    expectedPayloadHash: z.string({ error: HASH_MESSAGE }).regex(/^[0-9a-f]{64}$/, HASH_MESSAGE),
    note: decisionNote.default(null),
  })
  .strict();

export const rejectRequest = z.object({ note: requiredText(500, 3, "Say why, so the requester can correct it") }).strict();

export const withdrawRequest = z.object({ note: decisionNote.default(null) }).strict();

export const mineQuery = z
  .object({
    status: z.enum(MINE_FILTERS, { error: "Choose PENDING or DECIDED" }).default("PENDING"),
    cursor: z.string({ error: "Not a valid page" }).max(100, "Not a valid page").optional(),
  })
  .strict();
