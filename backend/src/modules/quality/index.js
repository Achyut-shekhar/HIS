// The quality module (Phase 2 slice 25, E9): the death, LAMA and referral reviews. A case is opened automatically in the event's own transaction by the
// inpatient module (a LAMA, death or referral record) and the emergency module (a disposition LAMA, DEATH or REFERRED_OUT), through openReviewCase below,
// and voided when the record is withdrawn or voided. This module imports nothing from the modules that call it. Other code reaches it only through this file.
import { REVIEW_KINDS } from "@his/shared/stay-end-rules";
import * as repo from "./features/reviews/reviews.repo.js";
import { complaintIntakeJob } from "./features/complaints/complaints.job.js";
import { qualityRouter } from "./quality.router.js";
import { reviewOverdueSignal } from "./features/reviews/reviews.signals.js";
import { incidentOverdueSignal } from "./features/incidents/incidents.signals.js";
import { complaintOverdueSignal } from "./features/complaints/complaints.signals.js";
import { incidentMonthlyMeasures } from "./features/incidents/incidents.monthly.js";
import { reviewMonthlyMeasures } from "./features/reviews/reviews.monthly.js";
import { complaintMonthlyMeasures } from "./features/complaints/complaints.monthly.js";
import { feedbackMonthlyMeasures } from "./features/feedback/feedback.monthly.js";

/** The module as createApp mounts it, under /api/v1/quality (the Reviews API is in features/reviews). */
export function createQualityModule() {
  return {
    path: "/quality",
    router: (deps) => qualityRouter(deps),
    jobs: [complaintIntakeJob()],
    signals: [reviewOverdueSignal(), incidentOverdueSignal(), complaintOverdueSignal()],
    // slice 36: the red-flag signals; slice 37: the monthly measures
    monthly: [...incidentMonthlyMeasures(), ...reviewMonthlyMeasures(), ...complaintMonthlyMeasures(), ...feedbackMonthlyMeasures()],
  };
}

/**
 * Opens the review case of an event inside the event's own transaction `tx` (the event row exists). `source` is { endRecordId } for an inpatient LAMA, death
 * or referral or { edDispositionId } for an emergency disposition. `kind` is DEATH, LAMA or REFERRAL (REVIEW_KIND_OF_END and REVIEW_KIND_OF_DISPOSITION in
 * shared/stay-end-rules.js). The case carries the medico-legal FLAG only, never any MLC detail. Returns the review id.
 */
export async function openReviewCase(tx, { kind, source, patientId, departmentId, eventAt, medicoLegal = false, broughtDead = null }) {
  if (!REVIEW_KINDS.includes(kind)) throw new TypeError("openReviewCase: not a review kind");
  const { endRecordId = null, edDispositionId = null } = source ?? {};
  if ((endRecordId === null) === (edDispositionId === null)) throw new TypeError("openReviewCase: the source is exactly one of endRecordId and edDispositionId");
  return repo.insertReview(tx, { kind, endRecordId, edDispositionId, patientId, departmentId, eventAt, medicoLegal, broughtDead });
}

/**
 * Voids the open review case of an inpatient end record that was withdrawn (LAMA, referral) or voided (death), in the same transaction as the withdrawal.
 * Returns true when a case was voided (a closed one cannot be: the database refuses to change it).
 */
export async function voidReviewCase(tx, { endRecordId }) {
  if (typeof endRecordId !== "string") throw new TypeError("voidReviewCase: needs the end record id");
  return (await repo.voidReviewOf(tx, endRecordId)) === 1;
}

/** The id of the review case of a source ({ endRecordId } or { edDispositionId }), or null. For the record views that show a link to it. */
export const reviewIdOfSource = (db, source) => repo.reviewIdOf(db, source);

// For the demo seed (slice 25, E13): close a review case and mark an action done through the real services, as the people the workflow names.
export { closeReview, markDone as markReviewActionDone } from "./features/reviews/reviews.service.js";
// For the demo seed (slice 34, E7): report, grade and work an incident through the real services, as the people the workflow names.
export { report as reportIncident, grade as gradeIncident, recordFindings as recordIncidentFindings, addAction as addIncidentAction, close as closeIncident, decline as declineIncident, actionDone as markIncidentActionDone } from "./features/incidents/incidents.service.js";
// For the demo seed (slice 34, E7): the cases IN-A to IN-F, AL-A to AL-D and the changed acknowledgement time.
export { seedDemoIncidents } from "./seed/demo-incidents.js";
// For the demo seed (slice 35, E9): the answers, the complaint cases CP-A to CP-G and the one open slip.
export { FEEDBACK_CASES, seedDemoFeedback } from "./seed/demo-feedback.js";
// Slice 35 (E4): the "Patient feedback page" system user, the app.user_id of every write his_feedback_submit makes (made by migration feedback_complaints; it cannot log in). For tests and the seed.
export const PATIENT_PAGE_USER_ID = "7c1e9a42-3b8d-4f65-a0d7-5e2b6c9f1a38";
// Slice 35 (E5): for the demo seed, record and work a complaint through the real services, as the people the workflow names; the intake job raises the alert of a complaint the patient page made.
export {
  record as recordComplaint,
  reply as replyToComplaint,
  close as closeComplaint,
  reassign as reassignComplaint,
  changeDueDate as changeComplaintDueDate,
  withdraw as withdrawComplaint,
  addNote as addComplaintNote,
} from "./features/complaints/complaints.service.js";
export { complaintIntakeJob } from "./features/complaints/complaints.job.js";
