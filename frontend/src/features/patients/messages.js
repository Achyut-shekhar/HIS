// Words shown by more than one patient screen.
import { retryAfterSec } from "../../shared/errors.js";

/** The words for a 429 (too many lookups), in whole minutes. */
export function waitMessage(err) {
  const minutes = Math.max(1, Math.ceil(retryAfterSec(err) / 60));
  return `Too many lookups in a short time. Wait ${minutes} minute${minutes === 1 ? "" : "s"}, or ask your supervisor.`;
}
