// What the Background jobs screen says in plain words.
import { JOB_RUN_STATUS_LABELS } from "@his/shared/contracts/census";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

export const jobStatusWords = (s) => JOB_RUN_STATUS_LABELS[s] ?? "Unknown";

/** "deleted: 120, lines: 31": a run's counts as text; "-" when there are none. */
const COUNT_WORDS = Object.freeze({ DONE_NO_CHARGE: "done, no charge", DONE_AFTER_REVERSAL: "done after reversal", EXCEPTION_WAITING: "exceptions waiting",
  resolved: "alerts resolved",
  raised_d60: "60-day alerts raised",
  raised_d30: "30-day alerts raised",
  raised_d7: "7-day alerts raised",
  raised_expired: "expired alerts raised",
  exited: "people ended",
  grants_revoked: "role grants revoked",
  sessions_revoked: "sessions revoked",
});
export function countsWords(counts) {
  const parts = Object.entries(counts ?? {}).map(([name, n]) => `${COUNT_WORDS[name] ?? name.replaceAll("_", " ")}: ${n}`);
  return parts.length > 0 ? parts.join(", ") : "-";
}

/** The words for a refused read of the jobs. */
export function jobsRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.FORBIDDEN) return "You do not have access to background jobs. Ask IT if you need it.";
  return describeError(err).message;
}
