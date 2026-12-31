// The Add allergy form and the entered-in-error reason, checked before
// sending (the server checks the same). Pure.
import { SEVERITIES } from "./allergy-words.js";

export const ALLERGY_LIMITS = Object.freeze({ substance: 100, reaction: 200, reason: 200, reasonMin: 3 });

export const EMPTY_ALLERGY = Object.freeze({ substance: "", reaction: "", severity: "" });

const tidy = (s) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");

/** { body } to send, or { errors: { field: words } }. A blank reaction is sent as null. */
export function checkAllergy(values) {
  const substance = tidy(values.substance);
  const reaction = tidy(values.reaction);
  const errors = {};
  if (substance.length < 2) errors.substance = "Enter the substance";
  else if (substance.length > ALLERGY_LIMITS.substance) errors.substance = `At most ${ALLERGY_LIMITS.substance} characters`;
  if (reaction.length > ALLERGY_LIMITS.reaction) errors.reaction = `At most ${ALLERGY_LIMITS.reaction} characters`;
  if (!SEVERITIES.includes(values.severity)) errors.severity = "Choose the severity (Not known if nobody knows)";
  if (Object.keys(errors).length > 0) return { errors };
  return { body: { substance, reaction: reaction || null, severity: values.severity } };
}

/** { reason } tidied, or { error } in words. */
export function checkErrorReason(text) {
  const reason = tidy(text);
  if (reason.length < ALLERGY_LIMITS.reasonMin) return { error: "Say why it was entered in error" };
  if (reason.length > ALLERGY_LIMITS.reason) return { error: `At most ${ALLERGY_LIMITS.reason} characters` };
  return { reason };
}
