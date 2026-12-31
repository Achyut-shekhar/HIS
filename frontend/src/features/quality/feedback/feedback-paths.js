// The URLs of the feedback screens (slice 35), fixed words only: never a name, a token, a number or anything typed. The slip is printed from the visit page
// or the stay page (its address, with the token, lives only in memory: it is never a route). The patient's own page is not here: it is frontend/patient.
export const FEEDBACK_PATHS = Object.freeze({
  /** Feedback scores by department and doctor (quality.feedback.read, or a head of department for their own department). */
  scores: "/quality/feedback/scores",
  /** Feedback comments, with no patient identity (same readers). */
  comments: "/quality/feedback/comments",
  /** Complaint times: received, open, overdue, replied on time, median days (same readers). */
  complaintTimes: "/quality/feedback/complaint-times",
});
