// TanStack Query keys of the alert screens and the bell (slice 34). Fixed words, ids (random UUIDs), tabs and filters: never a title, a name or anything typed.
// Everything sits under ["alerts"] and lives in memory only. After an acknowledgement or a setting change invalidate the alert, the lists and the count.
const ALL = Object.freeze(["alerts"]);

export const alertKeys = Object.freeze({
  all: ALL,
  /** GET /alerts/mine/count: the bell, polled every 30 seconds (BELL_POLL_MS). */
  count: Object.freeze([...ALL, "count"]),
  /** POST /alerts/mine/search (the tab only). */
  mine: (tab = "OPEN") => Object.freeze([...ALL, "mine", tab]),
  /** POST /alerts/search (filters only). */
  list: (filters = {}) => Object.freeze([...ALL, "list", filters]),
  /** GET /alerts/:id. */
  one: (id) => Object.freeze([...ALL, "one", id]),
  /** POST /alerts/report/ack-times (the range only). */
  ackTimes: (range = {}) => Object.freeze([...ALL, "ack-times", range]),
  /** GET /alerts/settings. */
  settings: Object.freeze([...ALL, "settings"]),
  /** GET /alerts/lookups. */
  lookups: Object.freeze([...ALL, "lookups"]),
});
