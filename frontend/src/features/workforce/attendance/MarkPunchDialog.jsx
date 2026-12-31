// "Mark in" / "Mark out": one manual punch with a reason (POST /hr/attendance/punches, one Idempotency-Key per attempt). The time is in hospital time and
// starts at the shift's start (in) or end (out) clamped to now; the server refuses the future, anything over 62 days old, a time after the person's last
// working day (422 punch_not_allowed), and your own attendance (403 own_attendance). Nothing here is kept in the URL or the browser.
import { useRef, useState } from "react";
import { Alert, Button, Group, Modal, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { manualPunchRequest } from "@his/shared/contracts/workforce";
import { parseHospitalTime } from "@his/shared/attendance-rules";
import { HOSPITAL_TIME_ZONE } from "@his/shared/dates";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { formatDay, formatTime } from "../../../shared/when.js";
import { shiftWords, workforceRefusalText } from "../words.js";
import { useMarkPunch } from "./attendance.queries.js";

const FORMAT = new Intl.DateTimeFormat("en-GB", { timeZone: HOSPITAL_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "YYYY-MM-DDTHH:MM" in hospital time for an instant (what a datetime-local field holds). */
export function hospitalInputValue(instant) {
  const p = Object.fromEntries(FORMAT.formatToParts(instant).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export function MarkPunchDialog({ row, direction, onClose, now = () => new Date() }) {
  const mark = useMarkPunch();
  const keyRef = useRef(newAttemptKey());
  const start = direction === "in" ? new Date(row.startsAt) : new Date(row.endsAt);
  const initial = start.getTime() > now().getTime() ? now() : start;
  const [at, setAt] = useState(hospitalInputValue(initial));
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const err = mark.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const word = direction === "in" ? "Mark in" : "Mark out";

  function touched() {
    keyRef.current = newAttemptKey();
    mark.reset();
  }
  function submit(e) {
    e.preventDefault();
    if (mark.isPending) return;
    const punchedAt = parseHospitalTime(at);
    if (!punchedAt) {
      setError("Enter the date and time");
      return;
    }
    const parsed = manualPunchRequest.safeParse({ staffId: row.staff.id, punchedAt, reason: reason.trim() });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the time and the reason");
      return;
    }
    setError(null);
    mark.mutate({ body: parsed.data, idempotencyKey: keyRef.current }, { onSuccess: () => onClose() });
  }
  return (
    <Modal opened onClose={onClose} title={`${word}: ${row.staff.fullName}`}>
      <form noValidate onSubmit={submit}>
        <Stack>
          <Text size="sm" c="dimmed">
            {formatDay(row.date)}, {shiftWords(row.shift)} shift, {formatTime(row.startsAt)} to {formatTime(row.endsAt)}. This records one punch by hand and says why; it is kept
            with your name.
          </Text>
          <TextInput
            type="datetime-local"
            label="Time (hospital time)"
            name="punchedAt"
            value={at}
            disabled={mark.isPending}
            onChange={(e) => {
              setAt(e.currentTarget.value);
              touched();
            }}
          />
          <Textarea
            label="Reason"
            name="reason"
            description="For example: the device was down, or forgot to punch"
            autosize
            minRows={2}
            maxLength={200}
            autoComplete="off"
            value={reason}
            disabled={mark.isPending}
            onChange={(e) => {
              setReason(e.currentTarget.value);
              touched();
            }}
          />
          {error && (
            <Alert color="red" role="alert">
              {error}
            </Alert>
          )}
          {err && (
            <Alert color={uncertain ? "orange" : "red"} role="alert">
              {uncertain ? "Not sure this was saved. Press the button again: it will not be recorded twice." : workforceRefusalText(err)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={mark.isPending}>
              {word}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
