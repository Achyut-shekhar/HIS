// The URLs of the governance screens (slice 36), fixed words and ids (random UUIDs) only. The bell alert mis.digest opens /mis/digest (shared alert-rules).
export const MIS_PATHS = Object.freeze({
  /** Today's digest (the newest digest the reader may see). */
  digest: "/mis/digest",
  /** Past digests. */
  digests: "/mis/digests",
  /** One digest as it was written. */
  digestOne: (id) => `/mis/digests/${id}`,
  /** Red flags now. */
  redFlags: "/mis/red-flags",
  /** Red-flag rules. */
  rules: "/mis/rules",
  /** Digest audience. */
  audience: "/mis/audience",
  /** Daily numbers. */
  numbers: "/mis/numbers",
  // The monthly MIS (slice 37). The alerts mis.scorecard_ready, mis.monthly_released and mis.monthly_built open myScorecard and monthlyOne.
  /** Monthly MIS: the packs. */
  monthly: "/mis/monthly",
  /** One monthly pack. */
  monthlyOne: (id) => `/mis/monthly/${id}`,
  /** KPI dictionary. */
  kpis: "/mis/kpis",
  /** One KPI: its history and Propose a definition (the code is a fixed catalogue word). */
  kpiOne: (code) => `/mis/kpis/${encodeURIComponent(code)}`,
  /** Scorecards: a month, then the doctors in scope. */
  scorecards: "/mis/scorecards",
  /** One scorecard. */
  scorecardOne: (id) => `/mis/scorecards/${id}`,
  /** Scorecard queries (the medical superintendent). */
  scorecardQueries: "/mis/scorecard-queries",
  /** Monthly audience (the medical superintendent). */
  monthlyAudience: "/mis/monthly-audience",
  /** My scorecard (the doctor). */
  myScorecard: "/mis/my-scorecard",
});
