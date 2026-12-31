// TanStack Query keys of the approval limits and billing settings (slice 28). Under ["billing"], so every billing write that refreshes
// billingKeys.all refreshes them too. Keys hold fixed words only.
const ALL = Object.freeze(["billing", "limits"]);

export const limitKeys = Object.freeze({
  all: ALL,
  /** GET /billing/approval-limits. */
  list: Object.freeze([...ALL, "list"]),
  /** GET /billing/settings. */
  settings: Object.freeze([...ALL, "settings"]),
});
