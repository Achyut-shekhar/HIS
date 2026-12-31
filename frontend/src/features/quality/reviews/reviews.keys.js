// TanStack Query keys of the Reviews page. Fixed words and ids (random UUIDs) only: never a name or anything typed.
// Everything sits under ["quality"] and lives in memory only.
const ALL = Object.freeze(["quality"]);

export const qualityKeys = Object.freeze({
  all: ALL,
  /** GET /quality/review-owners. */
  owners: Object.freeze([...ALL, "owners"]),
  /** GET /quality/reviews?tab=&filter=&departmentId= (page by page). */
  list: ({ tab, filter, departmentId = null }) => Object.freeze([...ALL, "reviews", Object.freeze({ tab, filter, departmentId })]),
  /** GET /quality/reviews/:id (its read is logged as an access on the server). */
  review: (id) => Object.freeze([...ALL, "review", id]),
  /** GET /quality/review-actions?filter=&departmentId= (page by page). */
  actions: ({ filter, departmentId = null }) => Object.freeze([...ALL, "actions", Object.freeze({ filter, departmentId })]),
});
