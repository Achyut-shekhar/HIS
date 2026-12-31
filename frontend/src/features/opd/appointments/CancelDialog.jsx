// Cancel appointment: why (a kind and a few words). Only a booked appointment
// can be cancelled; the version guards against a change on another screen.
import { useState } from "react";
import { Alert, Button, Group, Modal, NativeSelect, Stack, Text, Textarea } from "@mantine/core";
import { PROBLEM } from "@his/shared/problems";
import { CANCEL_REASON_KINDS } from "@his/shared/contracts/appointments";
import { formatDay } from "../../../shared/when.js";
import { checkCancel, serverFormErrors } from "./appointment-form.js";
import { useCancelAppointment } from "./appointments.queries.js";
import { appointmentRefusalText, cancelKindWords } from "./words.js";

const KINDS = CANCEL_REASON_KINDS.filter((k) => k !== "RESCHEDULED");

export function CancelDialog({ appointment, onClose }) {
  const cancel = useCancelAppointment(appointment.id);
  const [reasonKind, setReasonKind] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  const serverErrors = cancel.error?.code === PROBLEM.VALIDATION_FAILED ? serverFormErrors(cancel.error.errors) : {};
  const fieldError = { ...serverErrors, ...errors };

  function submit() {
    if (cancel.isPending) return;
    const result = checkCancel({ reasonKind, reason, version: appointment.version });
    setErrors(result.errors ?? {});
    if (!result.body) return;
    cancel.mutate(result.body, { onSuccess: onClose });
  }

  return (
    <Modal opened onClose={onClose} title="Cancel appointment" closeOnClickOutside={false}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">
            Appointment {appointment.appointmentNo}: {appointment.doctor.fullName}, {formatDay(appointment.date)} at {appointment.slotStart}.
          </Text>
          <NativeSelect
            label="Why"
            name="reasonKind"
            withAsterisk
            data={[{ value: "", label: "Choose one" }, ...KINDS.map((k) => ({ value: k, label: cancelKindWords(k) }))]}
            value={reasonKind}
            error={fieldError.reasonKind}
            disabled={cancel.isPending}
            onChange={(e) => setReasonKind(e.currentTarget.value)}
          />
          <Textarea
            label="Reason"
            description="3 to 200 characters"
            name="reason"
            withAsterisk
            autosize
            minRows={2}
            maxLength={200}
            value={reason}
            error={fieldError.reason}
            disabled={cancel.isPending}
            onChange={(e) => setReason(e.currentTarget.value)}
          />
          {cancel.error && cancel.error.code !== PROBLEM.VALIDATION_FAILED && (
            <Alert color="red" role="alert">
              {appointmentRefusalText(cancel.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="subtle" color="gray" disabled={cancel.isPending} onClick={onClose}>
              Keep it
            </Button>
            <Button type="submit" color="red" loading={cancel.isPending}>
              Confirm cancellation
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
