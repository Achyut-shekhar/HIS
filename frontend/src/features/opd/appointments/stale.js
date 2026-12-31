// The words say "it has been read again" on a 409 about a stale version; this
// is what makes it true: the cached rows the version came from are read again,
// so the next attempt carries the current version.
import { PROBLEM } from "@his/shared/problems";

const STALE = new Set([PROBLEM.CONFLICT, PROBLEM.APPOINTMENT_STATE_CHANGED, PROBLEM.SCHEDULE_STALE, PROBLEM.IDEMPOTENCY_KEY_REUSED, PROBLEM.INVALID_STATE]);

/** Invalidate each key (a query key prefix) when `error` is one of the stale-state problems. */
export function readAgainOnStale(queryClient, error, keys) {
  if (!STALE.has(error?.code)) return undefined;
  return Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}
