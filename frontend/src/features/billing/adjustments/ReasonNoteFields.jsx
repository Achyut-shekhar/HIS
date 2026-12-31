// The reason and note every discount and refund proposal carries: a reason
// from the hospital's list, and a note (required for "Other").
import { NativeSelect, Textarea } from "@mantine/core";
import { ADJUSTMENT_NOTE_MAX, NOTE_REQUIRED_REASON } from "../words.js";

/** reasons: { CODE: "words" }. errors: { reasonCode, note }. */
export function ReasonNoteFields({ reasons, reasonCode, note, errors, disabled, onReason, onNote }) {
  return (
    <>
      <NativeSelect
        label="Reason"
        name="reasonCode"
        withAsterisk
        disabled={disabled}
        value={reasonCode}
        error={errors.reasonCode}
        data={[{ value: "", label: "Choose a reason" }, ...Object.entries(reasons).map(([value, label]) => ({ value, label }))]}
        onChange={(e) => onReason(e.currentTarget.value)}
      />
      <Textarea
        label="Note"
        name="note"
        withAsterisk={reasonCode === NOTE_REQUIRED_REASON}
        description={reasonCode === NOTE_REQUIRED_REASON ? "Say what the reason is" : "Optional"}
        autosize
        minRows={2}
        maxLength={ADJUSTMENT_NOTE_MAX}
        disabled={disabled}
        value={note}
        error={errors.note}
        onChange={(e) => onNote(e.currentTarget.value)}
      />
    </>
  );
}

/** The field errors a reason and note break: none chosen, or "Other" without a note. */
export function reasonNoteErrors({ reasonCode, note, reasons }) {
  const out = {};
  if (!Object.hasOwn(reasons, reasonCode)) out.reasonCode = "Choose a reason";
  else if (reasonCode === NOTE_REQUIRED_REASON && note.trim() === "") out.note = "Write a note for this reason";
  return out;
}
