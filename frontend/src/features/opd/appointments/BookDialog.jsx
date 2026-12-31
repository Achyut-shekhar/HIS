// Book an appointment on one free place of a slot (opened from the day view).
//
// - The patient: found with the existing patient search (a registered
//   patient), or "Not registered yet" with the caller's name and phone. When
//   the phone matches registered patients, a warning offers them: Use this
//   patient books for the registered one instead. It is a warning, never a
//   refusal. The number goes only in the request and the search body.
// - The source: Phone or At the counter. A booking opened from Follow-ups or
//   Referrals comes with the patient and the source fixed (router state).
// - One Idempotency-Key per dialog, sent again with every retry, so the
//   appointment is made at most once.
// - After booking: the appointment number and Print slip.
import { useState } from "react";
import { Alert, Anchor, Button, Group, Modal, NativeSelect, Paper, Radio, Stack, Text, TextInput } from "@mantine/core";
import { mobileNumber } from "@his/shared/contracts/patients";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatDay } from "../../../shared/when.js";
import { PatientPicker, useLookupPatients } from "../../patients/index.js";
import { checkBooking, serverFormErrors } from "./appointment-form.js";
import { useBookAppointment } from "./appointments.queries.js";
import { AppointmentSlip } from "./AppointmentSlip.jsx";
import { bookingRefusalText, CHOOSABLE_SOURCES, sourceWords } from "./words.js";

const choose = (label) => [{ value: "", label }];

/** The Not registered yet fields, with the duplicate warning when the phone matches registered patients. */
function CallerFields({ values, setValues, errors, pending, mayLookUp, onUsePatient }) {
  const lookup = useLookupPatients();
  const [checked, setChecked] = useState(null);
  function check() {
    const phone = mobileNumber.safeParse(values.phone);
    if (!mayLookUp || !phone.success || checked === phone.data) return;
    setChecked(phone.data);
    lookup.mutate({ request: { by: "mobile", mobile: phone.data } });
  }
  const matches = checked ? (lookup.data?.data ?? []) : [];
  const lookupFailed = checked && lookup.error;
  return (
    <Stack gap="xs">
      <TextInput
        label="Caller's name"
        name="name"
        withAsterisk
        autoComplete="off"
        spellCheck={false}
        value={values.name}
        error={errors.name}
        disabled={pending}
        onChange={(e) => {
          const { value } = e.currentTarget;
          setValues((v) => ({ ...v, name: value }));
        }}
      />
      <TextInput
        label="Phone"
        description="A 10-digit mobile number. The front office calls it to remind the patient."
        name="phone"
        withAsterisk
        autoComplete="off"
        spellCheck={false}
        inputMode="tel"
        value={values.phone}
        error={errors.phone}
        disabled={pending}
        onChange={(e) => {
          const { value } = e.currentTarget;
          setValues((v) => ({ ...v, phone: value }));
        }}
        onBlur={check}
      />
      {lookupFailed && (
        <Text size="sm" c="orange.9" role="status">
          {lookup.error.code === PROBLEM.RATE_LIMITED
            ? "The check for a registered patient with this number is paused for a moment (too many searches). You can still book: the booking answer says if a patient has this number."
            : "Could not check whether a registered patient has this number. You can still book."}
        </Text>
      )}
      {matches.length > 0 && (
        <Alert color="orange" title="This number is already registered" role="status">
          <Stack gap="xs">
            <Text size="sm">A registered patient has this number. Book for that patient instead if it is the same person.</Text>
            {matches.map((p) => (
              <Group key={p.id} justify="space-between" wrap="nowrap">
                <Text size="sm">
                  {p.fullName} <Text span ff="monospace">{formatUhid(p.uhid)}</Text>
                </Text>
                <Button size="compact-sm" variant="light" onClick={() => onUsePatient(p)}>
                  Use this patient
                </Button>
              </Group>
            ))}
          </Stack>
        </Alert>
      )}
    </Stack>
  );
}

function Booked({ appointment, phoneMatches, onClose }) {
  const { printing, print } = usePrint();
  return (
    <Stack>
      <Alert color="green" title="Appointment booked" role="status">
        <Text size="sm">Appointment number</Text>
        <Text ff="monospace" fw={700} size="xl">
          {appointment.appointmentNo}
        </Text>
        <Text size="sm">
          {appointment.doctor.fullName}, {formatDay(appointment.date)} at {appointment.slotStart}
        </Text>
      </Alert>
      {phoneMatches.length > 0 && (
        <Alert color="orange" role="status">
          This phone number also belongs to a registered patient: {phoneMatches.map((p) => `${p.fullName} (${formatUhid(p.uhid)})`).join(", ")}. If it is the
          same person, cancel this booking and book again for the registered patient.
        </Alert>
      )}
      <AppointmentSlip appointment={appointment} />
      <Group justify="space-between">
        <Anchor component={Link} to={`/opd/appointments/${appointment.id}`}>
          Open the appointment
        </Anchor>
        <Group>
          <Button variant="light" onClick={() => print("appointment")}>
            Print slip
          </Button>
          <Button onClick={onClose}>Done</Button>
        </Group>
      </Group>
      {printing === "appointment" && (
        <PrintRoot>
          <AppointmentSlip appointment={appointment} />
        </PrintRoot>
      )}
    </Stack>
  );
}

/**
 * slot: { doctor: { staffId, fullName }, department: { id, name }, date, start }.
 * prefill (optional): { patient: { id, uhid, fullName }, source, sourceEncounterId, referralId } from Follow-ups or Referrals.
 */
export function BookDialog({ slot, prefill = null, mayFindPatient, onClose }) {
  const book = useBookAppointment();
  const [key] = useState(() => newAttemptKey());
  const [mode, setMode] = useState(mayFindPatient || prefill?.patient ? "REGISTERED" : "CALLER");
  const [patient, setPatient] = useState(prefill?.patient ?? null);
  const [values, setValues] = useState({ name: "", phone: "" });
  const [source, setSource] = useState(prefill?.source ?? "");
  const [errors, setErrors] = useState({});
  const fixedSource = Boolean(prefill?.source);
  const pending = book.isPending;
  const serverErrors = book.error?.code === PROBLEM.VALIDATION_FAILED ? serverFormErrors(book.error.errors) : {};
  const fieldError = { ...serverErrors, ...errors };

  function send(body) {
    book.mutate({ body, idempotencyKey: key });
  }

  function submit() {
    if (pending) return;
    const result = checkBooking({
      slot: { doctorStaffId: slot.doctor.staffId, departmentId: slot.department.id, date: slot.date, slotStart: slot.start },
      who: { mode, patientId: patient?.id, name: values.name, phone: values.phone },
      source,
      links: prefill ?? {},
    });
    setErrors(result.errors ?? {});
    if (!result.body) {
      book.reset();
      return;
    }
    send(result.body);
  }

  const err = book.error;
  const retryable = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const title = `Book ${slot.doctor.fullName}, ${formatDay(slot.date)} at ${slot.start}`;

  return (
    <Modal opened onClose={onClose} title={title} size="lg" closeOnClickOutside={false}>
      {book.data ? (
        <Booked appointment={book.data.appointment} phoneMatches={book.data.phoneMatches ?? []} onClose={onClose} />
      ) : (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Stack>
            {!fixedSource && (
              <Radio.Group
                label="Who is booking"
                name="mode"
                value={mode}
                onChange={(m) => {
                  setMode(m);
                  setErrors({});
                }}
              >
                <Group mt={4}>
                  <Radio value="REGISTERED" label="Registered patient" disabled={pending || !mayFindPatient} />
                  <Radio value="CALLER" label="Not registered yet" disabled={pending} />
                </Group>
              </Radio.Group>
            )}
            {mode === "REGISTERED" ? (
              patient ? (
                <Paper withBorder p="sm" aria-label="Patient">
                  <Group justify="space-between">
                    <Text fw={600}>
                      {patient.fullName} <Text span ff="monospace">{formatUhid(patient.uhid)}</Text>
                    </Text>
                    {!fixedSource && (
                      <Button size="compact-sm" variant="subtle" disabled={pending} onClick={() => setPatient(null)}>
                        Change patient
                      </Button>
                    )}
                  </Group>
                </Paper>
              ) : (
                <Stack gap="xs">
                  <PatientPicker label="Find the patient" onPick={(p) => setPatient(p)} />
                  {fieldError.patientId && (
                    <Text size="sm" c="red.8" role="alert">
                      {fieldError.patientId}
                    </Text>
                  )}
                </Stack>
              )
            ) : (
              <CallerFields
                values={values}
                setValues={setValues}
                errors={fieldError}
                pending={pending}
                mayLookUp={mayFindPatient}
                onUsePatient={(p) => {
                  setMode("REGISTERED");
                  setPatient(p);
                }}
              />
            )}
            {fixedSource ? (
              <Text size="sm">
                Booked as: <Text span fw={600}>{sourceWords(source)}</Text>
              </Text>
            ) : (
              <NativeSelect
                label="Source"
                name="source"
                withAsterisk
                data={[...choose("Choose one"), ...CHOOSABLE_SOURCES.map((s) => ({ value: s, label: sourceWords(s) }))]}
                value={source}
                error={fieldError.source}
                disabled={pending}
                onChange={(e) => setSource(e.currentTarget.value)}
              />
            )}
            {fixedSource && (fieldError.source || fieldError.patientId) && (
              <Alert color="red" role="alert">
                {fieldError.source ?? fieldError.patientId} Close this and start again from Follow-ups or Referrals, or choose another slot of the same department.
              </Alert>
            )}
            {err && err.code !== PROBLEM.VALIDATION_FAILED && (
              <Alert color={retryable ? "orange" : "red"} role="alert" title={retryable ? "Not sure this was saved" : undefined}>
                <Stack gap="xs">
                  <Text size="sm">{retryable ? "The answer did not arrive. Retry will not book a second appointment." : bookingRefusalText(err)}</Text>
                  {retryable && describeError(err).reference && <Text size="xs">Reference for IT: {describeError(err).reference}</Text>}
                  {err.code === PROBLEM.APPOINTMENT_EXISTS && err.problem?.appointmentId && (
                    <Anchor component={Link} to={`/opd/appointments/${err.problem.appointmentId}`} size="sm">
                      Open that appointment
                    </Anchor>
                  )}
                  {err.code === PROBLEM.PATIENT_MERGED && err.problem?.mergedInto?.uhid && (
                    <Text size="sm">Use the record with UHID {formatUhid(err.problem.mergedInto.uhid)}.</Text>
                  )}
                  {retryable && (
                    <Group>
                      <Button size="xs" onClick={() => book.variables && send(book.variables.body)}>
                        Retry
                      </Button>
                    </Group>
                  )}
                </Stack>
              </Alert>
            )}
            <Group justify="flex-end">
              <Button variant="subtle" color="gray" disabled={pending} onClick={onClose}>
                Close
              </Button>
              <Button type="submit" loading={pending}>
                Book appointment
              </Button>
            </Group>
          </Stack>
        </form>
      )}
    </Modal>
  );
}
