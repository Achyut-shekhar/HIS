// A real, committed merge for tests of other features that need a MERGED record: the approval is simulated in SQL on the owner connection
// (a maker inserts the proposal and request, a checker approves it, the merge row, its log and the pointer follow, all in one transaction), the
// way the database requires it. The route tests of slice 15 (patients/features/merge) merge through the real approvals instead.
import { randomUUID } from "node:crypto";

const ZERO_HASH = "0".repeat(64);

/** `owner` is a connected pg client (not inside a transaction). Merges `mergedId` into `survivorId`; resolves to the merge id. */
export async function mergeRecords(owner, survivorId, mergedId, { reason = "Same person" } = {}) {
  const maker = randomUUID();
  const checker = randomUUID();
  const as = (user) => owner.query("SELECT set_config('app.user_id', $1, true)", [user]);
  await owner.query("BEGIN");
  try {
    await as(maker);
    const proposal = (
      await owner.query(
        "INSERT INTO patient_merge_proposal (survivor_id, merged_id, survivor_version, merged_version, reason, acknowledged_warnings) VALUES ($1, $2, 0, 0, $3, '{}') RETURNING id::text AS id",
        [survivorId, mergedId, reason],
      )
    ).rows[0];
    const request = (
      await owner.query("INSERT INTO approval_request (kind, subject_id, summary, payload_hash) VALUES ('patients.merge', $1, 'Merge', $2) RETURNING id::text AS id", [proposal.id, ZERO_HASH])
    ).rows[0];
    await as(checker);
    await owner.query("UPDATE approval_request SET status = 'APPROVED' WHERE id = $1", [request.id]);
    const merge = (
      await owner.query("INSERT INTO patient_merge (survivor_id, merged_id, reason, merge_request_id) VALUES ($1, $2, $3, $4) RETURNING id::text AS id", [survivorId, mergedId, reason, request.id])
    ).rows[0];
    const log = "INSERT INTO patient_merge_moved_row (merge_id, table_name, row_id, column_name, from_value, to_value) VALUES ($1, 'patient', $2, $3, $4, $5)";
    await owner.query(log, [merge.id, mergedId, "status", "ACTIVE", "MERGED"]);
    await owner.query(log, [merge.id, mergedId, "merged_into_id", null, survivorId]);
    await owner.query("UPDATE patient SET status = 'MERGED', merged_into_id = $1 WHERE id = $2", [survivorId, mergedId]);
    await owner.query("COMMIT");
    return merge.id;
  } catch (err) {
    await owner.query("ROLLBACK").catch(() => {});
    throw err;
  }
}
