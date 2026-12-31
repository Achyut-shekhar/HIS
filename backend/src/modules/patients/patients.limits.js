// Per-user limits on patient lookups: every search and every registration
// (its duplicate check is a lookup). They bound how fast one login can walk
// through patient records, and every refusal is logged. Code constants until
// the settings engine exists; tests lower them through createPatientsModule({ limits }).
//
// Sizing: a clerk doing 60 registrations an hour uses about 4 points each
// (searches, then the registration), so about 60 per 15 minutes. A number
// lookup that finds nothing costs numberMissExtra more, so a UHID guesser gets
// at most about 660 guesses a day: at 1M patients about 0.07 hits a day, every
// one logged.
export const LOOKUP_LIMITS = Object.freeze({
  window: Object.freeze({ points: 120, durationSec: 900 }),
  day: Object.freeze({ points: 2000, durationSec: 86_400 }),
  numberMissExtra: 2,
});

const isWhole = (n, min) => Number.isSafeInteger(n) && n >= min;

/** Throws when `limits` is not { window: { points, durationSec }, day: { ... }, numberMissExtra }. */
export function assertLookupLimits(limits) {
  const ok =
    limits !== null &&
    typeof limits === "object" &&
    ["window", "day"].every((k) => isWhole(limits[k]?.points, 1) && isWhole(limits[k]?.durationSec, 1)) &&
    isWhole(limits.numberMissExtra, 0);
  if (!ok) {
    throw new TypeError("Lookup limits are { window: { points, durationSec }, day: { points, durationSec }, numberMissExtra }, whole numbers");
  }
}
