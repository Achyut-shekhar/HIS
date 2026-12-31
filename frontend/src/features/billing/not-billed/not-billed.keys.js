// TanStack Query keys of Not billed (slice 28). Under ["billing"]; a key holds the two dates only.
const ALL = Object.freeze(["billing", "not-billed"]);

export const notBilledKeys = Object.freeze({
  all: ALL,
  /** GET /billing/not-billed?from=&to=. */
  range: (from, to) => Object.freeze([...ALL, Object.freeze({ from, to })]),
});
