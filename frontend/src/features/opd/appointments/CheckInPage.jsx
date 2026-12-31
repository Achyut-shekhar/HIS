// Check in (front office, today's booked appointment): makes the OPD visit.
//
// - A booked appointment without a patient (booked by phone) first needs one:
//   "Find or register the patient". Find uses the patient search here; Register
//   opens the register screen, which returns here with the new patient (router
//   state: ids only).
// - Then the visit form: the doctor and department come from the appointment
//   and cannot be changed; the visit type is preselected (Follow-up for a
//   follow-up booking), then the consultation and payer as for a new visit.
//   No price is chosen or shown: the server prices the consultation.
// - One Idempotency-Key per attempt, sent again with every retry: the visit is
//   made at most once. If the patient already has a visit with this doctor
//   today, the answer says so and the appointment stays booked.
// - After saving: the visit's page (its token, or the fee due at the cashier).
import { useRef, useState } from "react";
import { Alert, Button, Card, Center, Group, Loader, Stack, Text } from "@mantine/core";
import { getHotkeyHandler } from "@mantine/hooks";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { appointmentIdParams } from "@his/shared/contracts/appointments";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { isAttemptKey, newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { enterMovesToNextField, focusField } from "../../../shared/keyboard.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { PatientBanner, PatientLoadState, PatientPicker, usePatient } from "../../patients/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { useDepartmentOptions } from "../opd.queries.js";
import { serverVisitErrors } from "../visits/new-visit-form.js";
import { VisitFields } from "../visits/VisitFields.jsx";
import { checkCheckIn, checkInDefaults, firstError, withOnlyChoices } from "./appointment-form.js";
import { useAppointment, useCheckIn } from "./appointments.queries.js";
import { checkInRefusalText, listRefusalText, sourceWords } from "./words.js";

const FIELD_ORDER = Object.freeze(["visitType", "serviceId", "payerKind", "priceListId", "reference"]);
const crumbs = (id) => [{ label: "Appointments", to: "/opd/appointments" }, { label: "Appointment", to: `/opd/appointments/${id}` }];

function Outcome({ checkIn, onRetry }) {
  const err = checkIn.error;
  if (!err || err.code === PROBLEM.VALIDATION_FAILED) return null;
  if (RETRYABLE.includes(err.code) || err.status >= 500) {
    const { reference } = describeError(err);
    return (
      <Alert color="orange" title="Not sure this was saved" role="alert">
        <Stack gap="xs">
          <Text size="sm">The answer did not arrive. Retry will not create a second visit.</Text>
          {reference && <Text size="xs">Reference for IT: {reference}</Text>}
          <Group>
            <Button size="xs" onClick={onRetry}>
              Retry
            </Button>
          </Group>
        </Stack>
      </Alert>
    );
  }
  const visitId = err.code === PROBLEM.VISIT_EXISTS ? err.problem?.visitId : err.code === PROBLEM.IDEMPOTENCY_KEY_REUSED ? err.problem?.resourceId : null;
  return (
    <Alert color="red" role="alert">
      <Stack gap="xs">
        <Text size="sm">{checkInRefusalText(err)}</Text>
        {isAttemptKey(visitId) && (
          <Group>
            <Button size="xs" component={Link} to={`/opd/visits/${visitId}`}>
              Open the visit
            </Button>
          </Group>
        )}
        {err.code === PROBLEM.APPOINTMENT_EXISTS && isAttemptKey(err.problem?.appointmentId) && (
          <Group>
            <Button size="xs" component={Link} to={`/opd/appointments/${err.problem.appointmentId}`}>
              Open that appointment
            </Button>
          </Group>
        )}
      </Stack>
    </Alert>
  );
}

function CheckInForm({ appointment, patientId }) {
  const navigate = useNavigate();
  const formRef = useRef(null);
  const [key] = useState(() => newAttemptKey());
  const options = useDepartmentOptions(appointment.department.id);
  const opts = options.data ?? null;
  const [values, setValues] = useState(() => checkInDefaults(appointment, null));
  const [errors, setErrors] = useState({});
  const checkIn = useCheckIn(appointment.id);
  const pending = checkIn.isPending;
  const shown = withOnlyChoices(values, opts);
  const serverErrors = checkIn.error?.code === PROBLEM.VALIDATION_FAILED ? serverVisitErrors(checkIn.error.errors) : {};
  const fieldError = (f) => errors[f] ?? serverErrors[f];

  const set = (field, value) => {
    setValues((v) => withOnlyChoices({ ...v, [field]: value }, opts));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  function send(body) {
    checkIn.mutate(
      { body, idempotencyKey: key },
      {
        onSuccess: ({ visit }) => navigate(`/opd/visits/${visit.id}`, { state: { justCreated: true } }),
        onError: (err) => {
          if (err.code === PROBLEM.DOCTOR_NOT_ELIGIBLE) options.refetch();
          if (err.code === PROBLEM.VALIDATION_FAILED) focusField(formRef.current, firstError(serverVisitErrors(err.errors), FIELD_ORDER));
        },
      },
    );
  }

  function submit() {
    if (pending) return;
    const { body, errors: found = {} } = checkCheckIn(shown, { patientId, version: appointment.version, options: opts });
    setValues(shown);
    setErrors(found);
    if (!body) {
      checkIn.reset();
      focusField(formRef.current, firstError(found, FIELD_ORDER));
      return;
    }
    send(body);
  }

  const hotkeys = getHotkeyHandler([["ctrl+Enter", submit]]);
  function onKeyDown(event) {
    hotkeys(event);
    if (!event.defaultPrevented) enterMovesToNextField(event);
  }

  return (
    <form
      ref={formRef}
      noValidate
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Card withBorder>
        <Stack>
          <Text size="sm" role="status">
            Appointment {appointment.appointmentNo}: {appointment.doctor.fullName}, {appointment.department.name}, {formatDay(appointment.date)} at{" "}
            {appointment.slotStart}. The doctor and department come from the appointment.
          </Text>
          {options.error && (
            <Alert color="red" role="alert">
              {describeError(options.error).message}
            </Alert>
          )}
          <VisitFields shown={shown} options={opts} pending={pending} fieldError={fieldError} set={set} />
          <Text size="sm" c="dimmed">
            The system works out the fee from the price list. A cash patient with a fee pays at the cashier, who gives the token; a panel patient, or a
            visit without a fee, gets the token at once.
          </Text>
          <Outcome checkIn={checkIn} onRetry={() => checkIn.variables && send(checkIn.variables.body)} />
          <Group justify="space-between">
            <Button component={Link} to={`/opd/appointments/${appointment.id}`} variant="subtle" color="gray" disabled={pending}>
              Back to the appointment
            </Button>
            <Button type="submit" loading={pending}>
              Check in (Ctrl+Enter)
            </Button>
          </Group>
        </Stack>
      </Card>
    </form>
  );
}

/** The patient the visit is for: the appointment's, or the one found or just registered. */
function PatientStep({ appointment, patientId, onPick }) {
  const query = usePatient(patientId, { enabled: Boolean(patientId) });
  const { can } = useAuth();
  const mayRegister = can("patients.patient.register", { hospitalWide: true });
  if (!patientId) {
    return (
      <Card withBorder>
        <Stack>
          <Text fw={600}>Find or register the patient</Text>
          <Text size="sm">
            {appointment.caller?.name ? `${appointment.caller.name} booked by phone` : "This appointment has no patient yet"}. Find the patient's record, or register
            a new one. You come back here after.
          </Text>
          <PatientPicker label="Find the patient" onPick={(p) => onPick(p.id)} />
          {mayRegister && (
            <Group>
              <Button component={Link} to="/patients/new" state={{ checkInAppointmentId: appointment.id }} variant="light">
                Register a new patient
              </Button>
            </Group>
          )}
        </Stack>
      </Card>
    );
  }
  if (!query.data) return <PatientLoadState query={query} valid />;
  return (
    <Stack>
      <PatientBanner patient={query.data} />
      {!appointment.patient && (
        <Group>
          <Button size="compact-sm" variant="subtle" onClick={() => onPick(null)}>
            Choose another patient
          </Button>
        </Group>
      )}
      {query.data.status !== "ACTIVE" && (
        <Alert color="red" role="alert">
          This record was merged into another and cannot take a visit. Choose the surviving record.
        </Alert>
      )}
    </Stack>
  );
}

export function CheckInPage() {
  const { appointmentId } = useParams();
  const location = useLocation();
  const valid = appointmentIdParams.safeParse({ id: appointmentId }).success;
  const query = useAppointment(appointmentId, { enabled: valid });
  const a = query.data;
  const [picked, setPicked] = useState(() => (isUuid(location.state?.patientId) ? location.state.patientId : null));
  const header = <PageHeader title="Check in" parents={valid ? crumbs(appointmentId) : [{ label: "Appointments", to: "/opd/appointments" }]} />;

  if (!valid || !a) {
    return (
      <Stack maw={760}>
        {header}
        {!valid ? (
          <Alert color="red" role="alert">
            This is not a valid appointment address.
          </Alert>
        ) : query.error ? (
          <Alert color="red" role="alert">
            {listRefusalText(query.error)}
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }

  const canCheckIn = a.status === "BOOKED" && a.dayState === "TODAY";
  const patientId = a.patient?.id ?? picked;
  return (
    <Stack maw={760}>
      {header}
      {!canCheckIn ? (
        <Alert color="orange" role="alert">
          <Stack gap="xs">
            <Text size="sm">
              {a.status !== "BOOKED"
                ? "This appointment is not booked any more, so it cannot be checked in."
                : "An appointment can be checked in only on its own day."}
            </Text>
            <Group>
              <Button size="xs" component={Link} to={`/opd/appointments/${a.id}`}>
                Open the appointment
              </Button>
              {a.visit && (
                <Button size="xs" variant="light" component={Link} to={`/opd/visits/${a.visit.id}`}>
                  Open the visit
                </Button>
              )}
            </Group>
          </Stack>
        </Alert>
      ) : (
        <>
          <Text size="sm" c="dimmed">
            Booked as {sourceWords(a.source)}.
          </Text>
          <PatientStep appointment={a} patientId={patientId} onPick={setPicked} />
          {patientId && <CheckInForm key={patientId} appointment={a} patientId={a.patient ? undefined : patientId} />}
        </>
      )}
    </Stack>
  );
}
