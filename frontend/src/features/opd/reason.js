// A reason typed for a clinical change (vitals entered in error, an
// amended note): required, tidied, and within the length the server takes.
// Pure.
export const REASON_LIMITS = Object.freeze({ min: 3, max: 200 });

const tidy = (s) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");

/** { reason } tidied, or { error } (`missing`: the words when it is too short). */
export function checkReason(text, missing = "Say why") {
  const reason = tidy(text);
  if (reason.length < REASON_LIMITS.min) return { error: missing };
  if (reason.length > REASON_LIMITS.max) return { error: `At most ${REASON_LIMITS.max} characters` };
  return { reason };
}
