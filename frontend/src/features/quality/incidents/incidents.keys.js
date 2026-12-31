// TanStack Query keys of the incident screens (slice 34). Fixed words, ids (random UUIDs), tabs and filters: never a description, a name, a UHID or anything
// typed (an answer may carry them in its data, never in a key). Everything sits under ["quality", "incidents"] and lives in memory only. After a change
// invalidate the incident, the lists and the counts together (a grading moves it between tabs; closing changes a reporter's list).
const ALL = Object.freeze(["quality", "incidents"]);

export const incidentKeys = Object.freeze({
  all: ALL,
  /** GET /quality/incidents/lookups. */
  lookups: Object.freeze([...ALL, "lookups"]),
  /** GET /quality/incident-people (the text never goes in the key: the caller adds its length and a counter). */
  people: (len = 0, n = 0) => Object.freeze([...ALL, "people", len, n]),
  /** GET /quality/incidents/counts: polled every 60 seconds. */
  counts: Object.freeze([...ALL, "counts"]),
  /** POST /quality/incidents/mine/search (filters only). */
  mine: (filters = {}) => Object.freeze([...ALL, "mine", filters]),
  /** POST /quality/incidents/work/search (the tab only). */
  work: (tab) => Object.freeze([...ALL, "work", tab]),
  /** POST /quality/incidents/search (filters only). */
  list: (filters = {}) => Object.freeze([...ALL, "list", filters]),
  /** POST /quality/incident-actions/search (the filter only). */
  actions: (filter = "OVERDUE") => Object.freeze([...ALL, "actions", filter]),
  /** GET /quality/incidents/:id (the view for the signed-in person). */
  one: (id) => Object.freeze([...ALL, "one", id]),
});
