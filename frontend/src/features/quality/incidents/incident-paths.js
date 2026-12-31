// The URLs of the incident screens (slice 34), fixed words and ids (random UUIDs) only: never a name, a number or anything typed. The Open button of a
// serious-incident alert goes to INCIDENT_PATHS.one (shared/src/alert-rules.js builds the same path).
export const INCIDENT_PATHS = Object.freeze({
  /** Report an incident: any login with a staff record. */
  report: "/quality/incidents/report",
  /** My incidents: Reported by me, To investigate, My actions. Any login with a staff record. */
  mine: "/quality/incidents/mine",
  /** Incidents: the quality team's and the medical superintendent's list (quality.incident.read). */
  list: "/quality/incidents",
  /** Overdue incident actions (quality.incident.read). */
  overdueActions: "/quality/incidents/overdue-actions",
  /** One incident: any login; the server answers 404 to anyone with no part in it. */
  one: (id) => `/quality/incidents/${id}`,
});
