// Theatre, date, duration and start time of a booking, with the theatre's free slots for that day (Book OT and Reschedule).
// The free slots are the gaps of the day from now that are at least as long as the duration; a start time is typed (or
// taken from a gap) and checked against the gaps before it is sent. The server decides again: a slot taken meanwhile is a 409.
import { Alert, Button, Group, NativeSelect, Stack, Text, TextInput } from "@mantine/core";
import { MAX_DURATION_MIN, MIN_DURATION_MIN } from "@his/shared/contracts/ot";
import { hhmm, hhmmCeil, hospitalToday } from "./ot-forms.js";
import { useFreeSlots, useTheatres } from "./ot.queries.js";
import { otRefusalText } from "./words.js";

export const validDuration = (text) => /^\d+$/.test(text) && Number(text) >= MIN_DURATION_MIN && Number(text) <= MAX_DURATION_MIN;

/** value: { theatreId, date, duration, time }; onChange(patch); errors: { theatreId, startAt, durationMin }. */
export function WhenFields({ value, onChange, errors = {}, disabled = false }) {
  const theatres = useTheatres();
  const ready = Boolean(value.theatreId) && /^\d{4}-\d{2}-\d{2}$/.test(value.date) && validDuration(value.duration);
  const slots = useFreeSlots({ date: value.date, theatreId: value.theatreId, durationMin: value.duration }, { enabled: ready });
  const gaps = slots.data?.slots ?? [];
  return (
    <Stack gap="xs">
      <Group align="flex-start" grow>
        <NativeSelect
          label="Theatre"
          withAsterisk
          data={[{ value: "", label: "Choose a theatre" }, ...(theatres.data?.theatres ?? []).map((t) => ({ value: t.id, label: `${t.name} (${t.code})` }))]}
          value={value.theatreId}
          error={errors.theatreId}
          disabled={disabled}
          onChange={(e) => onChange({ theatreId: e.currentTarget.value, time: "" })}
        />
        <TextInput label="Date" type="date" withAsterisk min={hospitalToday()} value={value.date} error={errors.date} disabled={disabled} onChange={(e) => onChange({ date: e.currentTarget.value, time: "" })} />
        <TextInput
          label="Duration (minutes)"
          withAsterisk
          inputMode="numeric"
          maxLength={3}
          autoComplete="off"
          description={`${MIN_DURATION_MIN} to ${MAX_DURATION_MIN}`}
          value={value.duration}
          error={errors.durationMin}
          disabled={disabled}
          onChange={(e) => onChange({ duration: e.currentTarget.value, time: "" })}
        />
      </Group>
      <Stack gap={4} aria-label="Free slots" role="group">
        {!ready ? (
          <Text size="sm" c="dimmed">
            Choose the theatre, the date and the duration to see the free times.
          </Text>
        ) : slots.isPending ? (
          <Text size="sm" c="dimmed">
            Looking for free times...
          </Text>
        ) : slots.isError ? (
          <Alert color="red" role="alert">
            {otRefusalText(slots.error)}
          </Alert>
        ) : gaps.length === 0 ? (
          <Text size="sm" c="orange.9">
            No free time of {value.duration} minutes on this day. Choose another day or theatre.
          </Text>
        ) : (
          <>
            <Text size="sm">Free times of this theatre (choose one to start at its beginning):</Text>
            <Group gap="xs">
              {gaps.map((g) => (
                <Button key={g.startAt} size="compact-sm" variant={value.time === hhmmCeil(g.startAt) ? "filled" : "light"} disabled={disabled} onClick={() => onChange({ time: hhmmCeil(g.startAt) })}>
                  {`${hhmm(g.startAt)} to ${hhmm(g.endAt)}`}
                </Button>
              ))}
            </Group>
          </>
        )}
      </Stack>
      <TextInput label="Start time" type="time" withAsterisk value={value.time} error={errors.startAt} disabled={disabled} onChange={(e) => onChange({ time: e.currentTarget.value })} />
    </Stack>
  );
}
