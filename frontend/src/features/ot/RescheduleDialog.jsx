// Reschedule (Inpatient care 8): a new theatre, start and duration with a reason, while the booking is Booked or Confirmed. The
// pre-anaesthetic check and the consent stay; a check that is too old for the new date returns the booking to Booked.
import { useState } from "react";
import { Alert, Button, Group, Modal, Stack, Text, Textarea } from "@mantine/core";
import { OT_REASON_MAX, rescheduleBookingRequest, scheduleDateOf } from "@his/shared/contracts/ot";
import { fieldErrors } from "../../shared/errors.js";
import { issuesByField } from "../inpatient/chart/nursing-forms.js";
import { fitsSlot, hhmm, rescheduleBody } from "./ot-forms.js";
import { useBookingPost, useFreeSlots } from "./ot.queries.js";
import { WhenFields, validDuration } from "./WhenFields.jsx";
import { otRefusalText } from "./words.js";

export function RescheduleDialog({ booking, onClose }) {
  const post = useBookingPost(booking.id);
  const [fields, setFields] = useState({ theatreId: booking.theatre.id, date: scheduleDateOf(booking.startAt), time: hhmm(booking.startAt), duration: String(booking.durationMin), reason: "" });
  const [errors, setErrors] = useState({});
  const set = (patch) => setFields((f) => ({ ...f, ...patch }));
  const ready = Boolean(fields.theatreId) && /^\d{4}-\d{2}-\d{2}$/.test(fields.date) && validDuration(fields.duration);
  const slots = useFreeSlots({ date: fields.date, theatreId: fields.theatreId, durationMin: fields.duration }, { enabled: ready });

  function submit() {
    post.reset();
    const parsed = rescheduleBookingRequest.safeParse(rescheduleBody(fields, booking.version));
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error));
      return;
    }
    if (slots.data && !fitsSlot(parsed.data.startAt, parsed.data.durationMin, slots.data.slots)) {
      setErrors({ startAt: "The operation does not fit inside one of the free times shown. Choose a start time inside a free time." });
      return;
    }
    setErrors({});
    post.mutate({ path: "reschedule", body: parsed.data }, { onSuccess: onClose });
  }

  const shown = { ...(post.error?.status === 422 ? fieldErrors(post.error) : {}), ...errors };
  return (
    <Modal opened onClose={() => !post.isPending && onClose()} size="lg" title="Reschedule">
      <Stack gap="sm">
        <Text size="sm">The pre-anaesthetic check and the consent stay. If the check is too old for the new date, the booking goes back to Booked.</Text>
        <WhenFields value={fields} onChange={set} errors={shown} disabled={post.isPending} />
        <Textarea label="Why is it rescheduled?" withAsterisk autosize minRows={2} maxLength={OT_REASON_MAX} value={fields.reason} error={shown.reason} disabled={post.isPending} onChange={(e) => set({ reason: e.currentTarget.value })} />
        {post.isError && (
          <Alert color="red" role="alert">
            {otRefusalText(post.error)}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" disabled={post.isPending} onClick={onClose}>
            Keep the time
          </Button>
          <Button loading={post.isPending} onClick={submit}>
            Reschedule
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
