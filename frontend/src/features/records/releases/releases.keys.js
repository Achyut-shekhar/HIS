// TanStack Query keys of the Releases page. Fixed words, ids (random UUIDs) and numbers only: never a name or anything typed (a search is a
// counter that goes up with each search, and its text is sent in the POST body). Everything sits under ["records"] and lives in memory only.
export const RECORDS_ROOT = Object.freeze(["records"]);
const ALL = Object.freeze([...RECORDS_ROOT, "releases"]);

export const releaseKeys = Object.freeze({
  all: ALL,
  /** POST /records/releases/search; `search` is the number of the patient-text search the officer made, not the text. */
  list: ({ tab, requesterKind = null, requestedFrom = null, requestedTo = null, search = 0 }) =>
    Object.freeze([...ALL, "list", Object.freeze({ tab, requesterKind, requestedFrom, requestedTo, search })]),
  /** POST /records/releases/patients/search is a mutation: nothing is cached. */
});
