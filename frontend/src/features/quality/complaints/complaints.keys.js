// TanStack Query keys of the complaint screens (slice 35). Fixed words, ids (random UUIDs), tabs and filters: never a name, a UHID, a complaint's words or
// anything typed (an answer may carry them in its data, never in a key). Everything sits under ["quality", "complaints"] and lives in memory only. After a step
// invalidate the complaint, the lists and the counts together (a reply moves it between tabs).
const ALL = Object.freeze(["quality", "complaints"]);

export const complaintKeys = Object.freeze({
  all: ALL,
  /** GET /quality/complaints/lookups. */
  lookups: Object.freeze([...ALL, "lookups"]),
  /** GET /quality/complaints/counts: polled every 60 seconds. */
  counts: Object.freeze([...ALL, "counts"]),
  /** POST /quality/complaints/search (tab and filters only). */
  list: (filters = {}) => Object.freeze([...ALL, "list", filters]),
  /** GET /quality/complaints/:id (the view for the signed-in person). */
  one: (id) => Object.freeze([...ALL, "one", id]),
});
