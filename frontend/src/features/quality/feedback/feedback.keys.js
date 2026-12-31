// TanStack Query keys of the feedback screens (slice 35). Fixed words, ids (random UUIDs) and filters (dates, a department id, a score): never a token, a name,
// a UHID, a comment or anything typed. Everything sits under ["quality", "feedback"] and lives in memory only.
const ALL = Object.freeze(["quality", "feedback"]);

export const feedbackKeys = Object.freeze({
  all: ALL,
  /** GET /quality/feedback/lookups. */
  lookups: Object.freeze([...ALL, "lookups"]),
  /** POST /quality/feedback/sources/status for a visit (kind OPD_VISIT) or a stay (kind DISCHARGE): the id is a random UUID. */
  source: (kind, id) => Object.freeze([...ALL, "source", kind, id]),
  /** POST /quality/feedback/scores (filters only). */
  scores: (filters = {}) => Object.freeze([...ALL, "scores", filters]),
  /** POST /quality/feedback/comments (filters only). */
  comments: (filters = {}) => Object.freeze([...ALL, "comments", filters]),
  /** POST /quality/feedback/complaints-report (filters only). */
  complaintTimes: (filters = {}) => Object.freeze([...ALL, "complaint-times", filters]),
});
