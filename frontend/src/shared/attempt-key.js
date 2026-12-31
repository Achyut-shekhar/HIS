// The Idempotency-Key of one attempt at a creating POST (a visit, a payment,
// opening a cashier session). A screen makes it when the attempt starts and
// sends the same key on every send of that attempt (the api() client's own
// retries, and the user's Retry after "Not sure this was saved"), so the
// server does the work at most once. It makes a new one only when the attempt
// is over (saved, or started again). Pure: the maker is injected for tests.

// The server accepts only UUID v4 keys.
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Whether `key` is a key the server accepts (a UUID v4). */
export const isAttemptKey = (key) => typeof key === "string" && UUID_V4.test(key);

/** A new key; throws when the maker gives anything but a UUID v4. */
export function newAttemptKey(makeKey = () => crypto.randomUUID()) {
  const key = makeKey();
  if (!isAttemptKey(key)) throw new TypeError("an Idempotency-Key must be a UUID v4");
  return key;
}

/** Throws unless `key` is a UUID v4: a creating POST never goes without one. */
export function needsAttemptKey(key) {
  if (!isAttemptKey(key)) throw new TypeError("a creating request needs the attempt's Idempotency-Key (a UUID v4)");
}
