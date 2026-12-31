// Reschedule: move a booked appointment (or one the patient did not come to)
// to another date and slot, with the same doctor or another of the
// department. The old appointment is cancelled as "Moved to another time" and
// the new one booked in one step; if the new slot is taken the old one stays.
// One Idempotency-Key per dialog.
import { useState } from "react";
import { Alert, Button, Group, Modal, NativeSelect, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { useNavigate } from "react-router";
import { hospitalDate, isDateOnly } from "@his/shared/dates";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { formatDay } from "../../../shared/when.js";
import { useDepartmentOptions } from "../opd.queries.js";
import { checkReschedule, serverFormErrors } from "./appointment-form.js";
import { useAppointmentDay, useRescheduleAppointment } from "./appointments.queries.js";
import { bookingRefusalText } from "./words.js";

export function RescheduleDialog({ appointment, onClose }) {
  const navigate = useNavigate();
  const reschedule = useRescheduleAppointment(appointment.id);
  const [key] = useState(() => newAttemptKey());
  const today = hospitalDate();
  const [date, setDate] = useState(() => (appointment.date >= today ? appointment.date : today));
  const [doctorStaffId, setDoctorStaffId] = useState(appointment.doctor.staffId);
  const [slotStart, setSlotStart] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  const options = useDepartmentOptions(appointment.department.id);
  const validDate = isDateOnly(date);
  const day = useAppointmentDay({ date: validDate ? date : null, departmentId: appointment.department.id, doctorStaffId });
  const open = (day.data?.slots ?? []).filter((s) => (!s.department?.id || s.department.id === appointment.department.id) && s.bookable && s.capacity - s.seats.length > 0);
  const serverErrors = reschedule.error?.code === PROBLEM.VALIDATION_FAILED ? serverFormErrors(reschedule.error.errors) : {};
  const fieldError = { ...serverErrors, ...errors };
  const doctors = options.data?.doctors ?? [{ staffId: appointment.doctor.staffId, fullName: appointment.doctor.fullName }];

  function send(body) {
    reschedule.mutate(
      { body, idempotencyKey: key },
      { onSuccess: (answer) => { onClose(); navigate(`/opd/appointments/${answer.appointment.id}`); } },
    );
  }

  function submit() {
    if (reschedule.isPending) return;
    const result = checkReschedule({
      date,
      slotStart,
      doctorStaffId: doctorStaffId !== appointment.doctor.staffId ? doctorStaffId : undefined,
      reason,
      version: appointment.version,
    });
    setErrors(result.errors ?? {});
    if (!result.body) return;
    send(result.body);
  }

  const err = reschedule.error;
  const retryable = err && (RETRYABLE.includes(err.code) || err.status >= 500);

  return (
    <Modal opened onClose={onClose} title="Reschedule appointment" size="lg" closeOnClickOutside={false}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">
            Now: {appointment.doctor.fullName}, {formatDay(appointment.date)} at {appointment.slotStart}.
          </Text>
          <Group align="flex-end">
            <TextInput
              type="date"
              label="New date"
              name="date"
              withAsterisk
              min={today}
              value={date}
              error={validDate ? fieldError.date : "Choose a date"}
              disabled={reschedule.isPending}
              onChange={(e) => {
                setDate(e.currentTarget.value);
                setSlotStart("");
              }}
            />
            <NativeSelect
              label="Doctor"
              name="doctorStaffId"
              data={doctors.map((d) => ({ value: d.staffId, label: d.fullName }))}
              value={doctorStaffId}
              disabled={reschedule.isPending}
              onChange={(e) => {
                setDoctorStaffId(e.currentTarget.value);
                setSlotStart("");
              }}
            />
          </Group>
          <NativeSelect
            label="New slot"
            name="slotStart"
            withAsterisk
            data={[
              { value: "", label: day.isPending ? "Reading the slots" : open.length === 0 ? "No free slot that day" : "Choose a slot" },
              ...open.map((s) => ({ value: s.start, label: `${s.start} to ${s.end} (${s.capacity - s.seats.length} free)` })),
            ]}
            value={slotStart}
            error={fieldError.slotStart}
            disabled={reschedule.isPending}
            onChange={(e) => setSlotStart(e.currentTarget.value)}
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
            disabled={reschedule.isPending}
            onChange={(e) => setReason(e.currentTarget.value)}
          />
          {err && err.code !== PROBLEM.VALIDATION_FAILED && (
            <Alert color={retryable ? "orange" : "red"} role="alert" title={retryable ? "Not sure this was saved" : undefined}>
              <Stack gap="xs">
                <Text size="sm">{retryable ? "The answer did not arrive. Retry will not book a second appointment." : bookingRefusalText(err)}</Text>
                {retryable && (
                  <Group>
                    <Button size="xs" onClick={() => reschedule.variables && send(reschedule.variables.body)}>
                      Retry
                    </Button>
                  </Group>
                )}
              </Stack>
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="subtle" color="gray" disabled={reschedule.isPending} onClick={onClose}>
              Close
            </Button>
            <Button type="submit" loading={reschedule.isPending}>
              Reschedule
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
