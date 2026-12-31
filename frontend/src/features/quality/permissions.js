// The quality permissions the screens check (the server checks the same on every request).
// - reviewRead: the Reviews page and a case (death, LAMA and referral reviews; the medical superintendent and the quality team see every case,
//   a head of department sees its own department's cases only: the server narrows).
// - reviewWrite: Save draft, Close and Addendum.
// - incidentRead: Incidents and Overdue incident actions (slice 34; hospital-wide). incidentManage: grade, investigator, due date, actions, close, decline.
//   Reporting, My incidents and working an incident you investigate or an action you own need no permission code (the server checks the signed-in staff member).
// An action's owner marks it Done without a permission code (the server checks the signed-in staff member is the owner).
export const QUALITY_PERMISSIONS = Object.freeze({
  reviewRead: "quality.review.read",
  reviewWrite: "quality.review.write",
  incidentRead: "quality.incident.read",
  incidentManage: "quality.incident.manage",
  // Feedback and complaints (slice 35). feedbackSlip: print a slip and enter a paper form (on the visit page and the stay page; a ward nurse for their own unit).
  // complaintRecord: Record a complaint. complaintRead: Complaints (every one). complaintManage: reassign, change due date, withdraw (and reply and close any).
  // complaintHandle: a head of department reads, replies to and closes their own department's complaints. feedbackRead: scores, comments and complaint times of every department.
  // The patient's own page has no login and no permission. The server checks the same on every request and narrows a head of department to their own department.
  feedbackSlip: "quality.feedback.slip",
  complaintRecord: "quality.complaint.record",
  complaintRead: "quality.complaint.read",
  complaintManage: "quality.complaint.manage",
  complaintHandle: "quality.complaint.handle",
  feedbackRead: "quality.feedback.read",
});
