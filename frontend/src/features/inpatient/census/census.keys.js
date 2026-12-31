// TanStack Query keys of the midnight census screens. Fixed words, dates (YYYY-MM-DD) and a version number only. They sit
// under ["inpatient"], so every inpatient write and the end of the session empty them with the rest of the feature.
const ALL = Object.freeze(["inpatient", "census-days"]);

export const censusKeys = Object.freeze({
  all: ALL,
  /** GET /inpatient/census?from&to: the list of days. */
  list: (range = {}) => Object.freeze([...ALL, "list", Object.freeze({ from: range.from ?? null, to: range.to ?? null })]),
  /** GET /inpatient/census/:date?version: one day (the latest version, or the one asked for). */
  day: (date, version = null) => Object.freeze([...ALL, "day", date, version]),
});

export const censusMutationKeys = Object.freeze({
  rerun: (date) => Object.freeze([...ALL, "rerun", date]),
});
