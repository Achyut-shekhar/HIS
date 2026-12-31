// TanStack Query keys of the doctor schedules screens: fixed words only (no
// name, nothing typed). One read serves the whole page; filtering is local.
const ALL = Object.freeze(["opd", "schedules"]);

export const scheduleKeys = Object.freeze({
  all: ALL,
  /** GET /opd/schedules */
  list: Object.freeze([...ALL, "list"]),
});

export const scheduleMutationKeys = Object.freeze({
  addSession: Object.freeze([...ALL, "add-session"]),
  endSession: (id) => Object.freeze([...ALL, "end-session", id]),
  addUnavailable: Object.freeze([...ALL, "add-unavailable"]),
  withdraw: (id) => Object.freeze([...ALL, "withdraw", id]),
  impact: Object.freeze([...ALL, "impact"]),
});
