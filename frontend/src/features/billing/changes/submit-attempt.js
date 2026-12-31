// One submit attempt of a proposed change (tariff or catalogue) and its
// Idempotency-Key, as patients/registration/attempt.js does for a
// registration.
//
// The key is made when the form mounts and stays the same for every send of
// that attempt: the api() client's own CSRF and refresh retries, the user's
// Retry after "Not sure this was saved", and a submit after the lines were
// corrected. So however often it is sent, the server records the change at
// most once (a key sent again with another body, after the first was saved,
// is refused with idempotency_key_reused). It is replaced only when the
// attempt is over: after a 201, on "Start a new change", or on "Open it".
//
// Pure: the key maker is injected for tests (crypto.randomUUID in the app).

const defaultMakeKey = () => crypto.randomUUID();

/** Events that keep the attempt (and its key). */
export const SAME_ATTEMPT = Object.freeze(["check", "send", "retry", "failed", "edit"]);
/** Events that end the attempt: the next send gets a new key. */
export const NEW_ATTEMPT = Object.freeze(["submitted", "new", "open"]);

// The server accepts only UUID v4 keys.
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A new attempt: { key }. */
export function newAttempt(makeKey = defaultMakeKey) {
  const key = makeKey();
  if (typeof key !== "string" || !UUID_V4.test(key)) throw new TypeError("an Idempotency-Key must be a UUID v4");
  return Object.freeze({ key });
}

/** The attempt after `event`: the same object for SAME_ATTEMPT events, a new one for NEW_ATTEMPT events. */
export function nextAttempt(attempt, event, makeKey = defaultMakeKey) {
  if (SAME_ATTEMPT.includes(event)) return attempt;
  if (NEW_ATTEMPT.includes(event)) return newAttempt(makeKey);
  throw new TypeError("unknown submit attempt event");
}
