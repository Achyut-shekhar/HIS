// One note field per shortfall (a shift with fewer staff than the target), for Publish and Amend (slice 30): "Tue 23 Dec, Morning: 2 of 3". A note of
// 10 to 200 characters says why the shortfall is acceptable. `notes` maps "date|shift" to the text.
import { Stack, Textarea } from "@mantine/core";
import { ACK_NOTE_MAX, ACK_NOTE_MIN } from "@his/shared/roster-rules";
import { dayName, shiftName } from "./roster-format.js";

export const ackKey = (s) => `${s.date}|${s.shift}`;

export function AckNotes({ weekStart, shortfalls, notes, errors = {}, disabled, onChange }) {
  return (
    <Stack gap="xs">
      {shortfalls.map((s) => (
        <Textarea
          key={ackKey(s)}
          label={`${dayName(weekStart, s.date)}, ${shiftName(s.shift)}: ${s.rostered} of ${s.required}`}
          description={`Why is this acceptable? At least ${ACK_NOTE_MIN} characters`}
          withAsterisk
          autosize
          minRows={1}
          maxLength={ACK_NOTE_MAX}
          disabled={disabled}
          value={notes[ackKey(s)] ?? ""}
          error={errors[ackKey(s)]}
          onChange={(e) => onChange({ ...notes, [ackKey(s)]: e.currentTarget.value })}
        />
      ))}
    </Stack>
  );
}

/** The acknowledgements to send for `shortfalls`, or { errors } for a missing or short note. */
export function readAcks(shortfalls, notes) {
  const errors = {};
  const acknowledgements = [];
  for (const s of shortfalls) {
    const note = (notes[ackKey(s)] ?? "").trim();
    if (note.length < ACK_NOTE_MIN) errors[ackKey(s)] = `Write why this is acceptable (at least ${ACK_NOTE_MIN} characters)`;
    else acknowledgements.push({ date: s.date, shift: s.shift, note });
  }
  return Object.keys(errors).length > 0 ? { errors } : { acknowledgements };
}
