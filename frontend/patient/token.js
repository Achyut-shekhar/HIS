import { isFeedbackToken } from "@his/shared/feedback-rules";

/**
 * Takes the token out of the address fragment (#t=<token>) and removes the fragment from the address bar and the history entry BEFORE anything else happens.
 * Returns the token (held only in memory by the caller) or null when there is none or it is not the right shape.
 */
export function takeTokenFromAddress() {
  const hash = window.location.hash || "";
  const raw = hash.startsWith("#t=") ? hash.slice(3) : "";
  if (hash !== "") window.history.replaceState(null, "", window.location.pathname + window.location.search);
  return isFeedbackToken(raw) ? raw : null;
}
