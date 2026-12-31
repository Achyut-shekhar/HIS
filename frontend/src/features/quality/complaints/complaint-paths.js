// The URLs of the complaint screens (slice 35), fixed words and ids (random UUIDs) only: never a name, a number or anything typed. The Open button of a
// complaint alert goes to COMPLAINT_PATHS.one (shared/src/alert-rules.js builds the same path).
export const COMPLAINT_PATHS = Object.freeze({
  /** Complaints: the quality team's and the medical superintendent's list (quality.complaint.read); a head of department sees their own department's (quality.complaint.handle). */
  list: "/quality/complaints",
  /** Record a complaint (quality.complaint.record). Matched before :id. */
  record: "/quality/complaints/new",
  /** One complaint: a reader or a head of its department; anyone else gets 404. */
  one: (id) => `/quality/complaints/${id}`,
});
