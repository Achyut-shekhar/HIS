// The Reject dialog's rules. Pure. OTHER needs a note; the server checks the same.
export const OTHER_NEEDS_NOTE_TEXT = "Say what is wrong with the sample.";

/** What is missing, in words; null when the rejection can be sent. */
export function rejectProblem(reason, note) {
  if (!reason) return "Choose the reason";
  if (reason === "OTHER" && String(note ?? "").trim() === "") return OTHER_NEEDS_NOTE_TEXT;
  return null;
}

/** The request body: { version, reason, note? }; the note only when there is one. */
export function rejectBody(version, reason, note) {
  const text = String(note ?? "").trim().replace(/\s+/g, " ");
  return text ? { version, reason, note: text } : { version, reason };
}
