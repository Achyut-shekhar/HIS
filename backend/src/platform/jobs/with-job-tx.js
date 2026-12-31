// A transaction for job work: attributed to the system user, with room for more than a request's 5 seconds. A job works in chunks (the
// census one ward at a time), each in its own short withJobTx, never one long transaction. Reruns the whole callback on a serialization
// failure, deadlock or unique race, so the callback must be idempotent (ON CONFLICT DO NOTHING, unique keys): a repeated or caught-up
// run gives the same answer.
import { SYSTEM_USER_ID, withTxRetry } from "../db/tx.js";

export const JOB_TX_TIMEOUT_MS = 60_000;

/**
 * withJobTx(prisma, fn, { requestId, timeoutMs, maxWaitMs, attempts }). requestId (for example "job:inpatient.midnight_census:2026-12-17")
 * ends up in the audit rows the work writes. Inside a handler, prefer run.withTx(fn), which fills requestId in.
 */
export function withJobTx(prisma, fn, { requestId = "", timeoutMs = JOB_TX_TIMEOUT_MS, maxWaitMs = 5000, attempts = 3 } = {}) {
  return withTxRetry(prisma, { userId: SYSTEM_USER_ID, requestId }, fn, { timeoutMs, maxWaitMs, attempts });
}
