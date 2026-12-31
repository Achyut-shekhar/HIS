// What the Returns check form sends. Pure. Units back on the shelf and units discarded must add up to the units returned;
// a discard reason is needed exactly when some are discarded. The server checks again (and refuses an expired batch).
import { returnCheckAddsUp } from "@his/shared/medication-rules";

const whole = (t) => (/^[0-9]+$/.test(String(t ?? "").trim()) ? Number(String(t).trim()) : null);

/** { body } to send, or { error } in words. */
export function checkBody(ret, f) {
  const restocked = whole(f.restocked);
  const discarded = whole(f.discarded);
  if (restocked === null || discarded === null) return { error: "Enter a whole number of units for both (0 if none)" };
  if (!returnCheckAddsUp({ units: ret.units, restocked, discarded })) return { error: `Back on the shelf and discarded must add up to the ${ret.units} returned` };
  if (discarded > 0 && !f.discardReason) return { error: "Say why the discarded units are discarded" };
  return { body: { version: ret.version, restocked, discarded, discardReason: discarded > 0 ? f.discardReason : null } };
}
