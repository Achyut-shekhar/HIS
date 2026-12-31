// The review form's state and its request: pure helpers. The server checks the same rules again.
import { REVIEW_CLASSIFICATION_FIELDS } from "@his/shared/contracts/reviews";

const CLASSIFICATION = ["deathClassification", "lamaMainReason", "lamaPreventable", "referralAppropriate", "referralGap"];

/** The form's starting values from a ReviewDetail. Done actions are not in the form: they are read only. */
export function formFrom(review) {
  return {
    meetingDate: review.meetingDate ?? "",
    attendees: review.attendees ?? "",
    findings: review.findings ?? "",
    classification: Object.fromEntries(CLASSIFICATION.map((f) => [f, review.classification?.[f] ?? null])),
    actions: review.actions
      .filter((a) => a.status === "OPEN")
      .map((a) => ({ key: a.id, id: a.id, text: a.text, ownerId: a.owner.staffId, dueDate: a.dueDate })),
  };
}

const textOrNull = (s) => (s.trim() === "" ? null : s.trim());

/** The body of a save or a close. Only the classification fields of the case's kind are sent; the others are null. */
export function bodyFrom(review, form) {
  const own = new Set(REVIEW_CLASSIFICATION_FIELDS[review.kind]);
  return {
    version: review.version,
    meetingDate: textOrNull(form.meetingDate),
    attendees: textOrNull(form.attendees),
    findings: textOrNull(form.findings),
    ...Object.fromEntries(CLASSIFICATION.map((f) => [f, own.has(f) ? form.classification[f] : null])),
    actions: form.actions.map((a) => ({ text: a.text.trim(), ownerId: a.ownerId ?? "", dueDate: a.dueDate })),
  };
}

/** The first message of a zod failure per field, joined: for the alert above the buttons. */
export function issuesText(error) {
  return [...new Set(error.issues.map((i) => i.message))].join(". ");
}
