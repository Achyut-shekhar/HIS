// TanStack Query keys of the discount report (slice 28). Under ["billing"] so a session end clears them. A key holds only fixed words and the
// dates or month asked for, never patient data.
const ALL = Object.freeze(["billing", "discount-report"]);

export const reportKeys = Object.freeze({
  all: ALL,
  /** GET /billing/discounts/report?month= or ?from=&to=: `period` is { month } or { from, to }. */
  report: (period) => Object.freeze([...ALL, Object.freeze({ ...period })]),
});

export const reportMutationKeys = Object.freeze({
  download: Object.freeze([...ALL, "download"]),
});
