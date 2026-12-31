// TanStack Query keys of the governance screens (slice 36). Fixed words, ids (random UUIDs) and a date range: never a name or anything typed. In memory only.
const ALL = Object.freeze(["mis"]);

export const misKeys = Object.freeze({
  all: ALL,
  /** GET /mis/red-flags/rules. */
  rules: Object.freeze([...ALL, "rules"]),
  /** GET /mis/red-flags/owner-options (read when the Change form opens). */
  ownerOptions: Object.freeze([...ALL, "owner-options"]),
  /** POST /mis/red-flags/now (an evaluation at the moment: never reused from a cache). */
  now: Object.freeze([...ALL, "now"]),
  /** POST /mis/digests/search (the newest page only, for Today's digest). */
  latest: Object.freeze([...ALL, "digests", "latest"]),
  /** POST /mis/digests/search (every page, for Past digests). */
  digests: Object.freeze([...ALL, "digests", "list"]),
  /** GET /mis/digests/:id. */
  digest: (id) => Object.freeze([...ALL, "digest", id]),
  /** GET /mis/digest-setting. */
  setting: Object.freeze([...ALL, "setting"]),
  /** POST /mis/numbers/search (the range only). */
  numbers: (range = {}) => Object.freeze([...ALL, "numbers", range]),
  // The monthly MIS (slice 37): fixed words and ids (random UUIDs, KPI codes) only.
  /** GET /mis/kpis. */
  kpis: Object.freeze([...ALL, "kpis"]),
  /** GET /mis/kpis/:code/versions. */
  kpiVersions: (code) => Object.freeze([...ALL, "kpi-versions", code]),
  /** POST /mis/monthly/packs/search (every page). */
  packs: Object.freeze([...ALL, "packs"]),
  /** GET /mis/monthly/packs/:id. */
  pack: (id) => Object.freeze([...ALL, "pack", id]),
  /** GET /mis/monthly/setting. */
  monthlySetting: Object.freeze([...ALL, "monthly-setting"]),
  /** POST /mis/scorecards/mine/search (every page). */
  myScorecards: Object.freeze([...ALL, "my-scorecards"]),
  /** POST /mis/scorecards/search for one pack. */
  scorecards: (packId) => Object.freeze([...ALL, "scorecards", packId]),
  /** GET /mis/scorecards/:id. */
  scorecard: (id) => Object.freeze([...ALL, "scorecard", id]),
  /** POST /mis/scorecard-queries/search for OPEN or ANSWERED. */
  queries: (state) => Object.freeze([...ALL, "scorecard-queries", state]),
});
