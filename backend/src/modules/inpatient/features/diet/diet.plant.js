// Plants diet history in the past, for the demo seed (the database stamps the time of an order and of an acknowledgement: an earlier order of
// five hours ago, a nil by mouth that has already ended, or the kitchen's "changes seen" of three hours ago cannot be made through the live rules).
// As the database owner, in ONE transaction, the order guard and the acknowledgement guard off for the statements and on again before the commit;
// the table CHECKs, the unique index, the audit triggers and the foreign keys stay in force. Never part of the API; his_dev behind the demo seed's checks.
import pg from "pg";

/**
 * ops: a list of
 *   { type: "order-times", userId, orderId, orderedAt, supersededAt?, nbmUntil? }   move an order's times back (nbmUntil only for a nil by mouth order)
 *   { type: "ack", userId (the kitchen login), at }                                  the kitchen's Mark changes seen at that time
 * All times are ISO strings. Returns the number of statements planted.
 */
export async function plantDiet({ url, ops }) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  try {
    await owner.query("BEGIN");
    await owner.query("ALTER TABLE ip_diet_order DISABLE TRIGGER ip_diet_order_guard");
    await owner.query("ALTER TABLE ip_kitchen_ack DISABLE TRIGGER ip_kitchen_ack_guard");
    for (const op of ops) {
      await owner.query("SELECT set_config('app.user_id', $1, true)", [op.userId]);
      if (op.type === "order-times") {
        // nbm_until is set in the same statement as ordered_at: the CHECK compares them.
        await owner.query(
          "UPDATE ip_diet_order SET ordered_at = $2::timestamptz, superseded_at = coalesce($3::timestamptz, superseded_at), nbm_until = coalesce($4::timestamptz, nbm_until) WHERE id = $1::uuid",
          [op.orderId, op.orderedAt, op.supersededAt ?? null, op.nbmUntil ?? null],
        );
      } else if (op.type === "ack") {
        await owner.query("INSERT INTO ip_kitchen_ack (acked_at, seen_up_to, acked_by_staff_id) SELECT $1::timestamptz, $1::timestamptz, staff_id FROM app_user WHERE id = $2::uuid", [op.at, op.userId]);
      }
    }
    await owner.query("ALTER TABLE ip_kitchen_ack ENABLE TRIGGER ip_kitchen_ack_guard");
    await owner.query("ALTER TABLE ip_diet_order ENABLE TRIGGER ip_diet_order_guard");
    await owner.query("COMMIT");
    return ops.length;
  } catch (e) {
    await owner.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await owner.end();
  }
}
