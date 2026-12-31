// Named locks for work that must not run twice at once (one registration at a
// time, say), where no single row exists yet to lock. A PostgreSQL advisory
// lock held until the transaction ends, keyed by a 64-bit hash of the name:
//   await lockByName(tx, "patients.register");
//
// - Only inside withTx. The lock is released when that transaction commits or
//   rolls back; there is no unlock and nothing to leak. Outside withTx it would
//   be released as soon as the statement ended, protecting nothing, so it is
//   refused: the WHERE below takes the lock only when app.user_id is set, which
//   withTx does for its own transaction only.
// - Waits are bounded by lock_timeout. Set it first in the same transaction,
//   SELECT set_config('lock_timeout', '3s', true); when it runs out PostgreSQL
//   raises 55P03, which the error handler answers as 503 try_again.
// - Lock order: take every lock in one fixed order everywhere (for creating
//   requests: the idempotency key, then the named lock) so two transactions
//   can never wait on each other.
// - Anyone can take the same lock from SQL by hashing the same name:
//   SELECT pg_advisory_lock(hashtextextended('patients.register', 0));

// Lower-case on purpose: "Patients.Register" and "patients.register" would be
// two different locks, and two different locks protect nothing.
const LOCK_NAME = /^[a-z0-9][a-z0-9_.:-]{0,127}$/;

/** Whether lockByName accepts `name` (checked when something that will lock by it is registered). */
export function isLockName(name) {
  return typeof name === "string" && LOCK_NAME.test(name);
}

/** Takes the transaction-scoped advisory lock for `name`, waiting for it if another transaction holds it. */
export async function lockByName(tx, name) {
  if (!isLockName(name)) {
    throw new TypeError("lockByName needs a lower-case name such as 'patients.register'");
  }
  const locked = await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${name}::text, 0))
    WHERE coalesce(current_setting('app.user_id', true), '') <> ''`;
  if (locked !== 1) {
    throw new Error("lockByName must run inside withTx: outside a transaction the lock would end with the statement");
  }
}
