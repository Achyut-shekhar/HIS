// TanStack Query key of the Background jobs screen. Under ["admin"], so the end of the session empties it.
export const jobsKeys = Object.freeze({
  /** GET /platform/jobs: every job with its last runs. */
  all: Object.freeze(["admin", "jobs"]),
});
