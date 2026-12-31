// New OPD visit (front office), for one patient: department, then an
// eligible doctor of it, the visit type, the consultation, and the payer
// (Cash, or a panel with its reference number). No price is chosen or shown:
// the server prices the consultation from the tariff when it saves the visit.
// "Last visit to this department" helps decide New or Follow-up.
//
// - Enter moves to the next field; Ctrl+Enter creates the visit.
// - The attempt's Idempotency-Key is made when the page opens and sent again
//   with every retry, so the visit is made at most once ("Not sure this was
//   saved" then Retry is safe).
// - From Referrals, Start visit opens this page with the referral's
//   department (and doctor) filled in (router state: ids only), and the
//   request carries referralId so the referral becomes Visited.
// - After saving: the visit's page (its token, or the fee due at the cashier).
import { useRef, useState } from "react";
import { Alert, Anchor, Button, Card, Group, NativeSelect, Stack, Text } from "@mantine/core";
import { getHotkeyHandler } from "@mantine/hooks";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { patientIdParams } from "@his/shared/contracts/patients";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { newAttemptKey, isAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { enterMovesToNextField, focusField } from "../../../shared/keyboard.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { PatientBanner, PatientLoadState, usePatient } from "../../patients/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { FIND_A_PATIENT, patientRecordCrumb } from "../crumbs.js";
import { useCreateVisit, useDepartmentOptions, useOpdDepartments, usePatientVisits } from "../opd.queries.js";
import { OPD_PERMISSIONS } from "../permissions.js";
import { newVisitRefusalText } from "../words.js";
import {
  checkVisitForm,
  EMPTY_VISIT_FORM,
  firstVisitError,
  lastVisitTo,
  serverVisitErrors,
  withDepartment,
  withSingleChoices,
} from "./new-visit-form.js";
import { VisitFields } from "./VisitFields.jsx";

const choose = (label) => [{ value: "", label }];

function Outcome({ create, onRetry }) {
  const err = create.error;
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
        <Text size="sm">{newVisitRefusalText(err)}</Text>
        {isAttemptKey(visitId) && (
          <Group>
            <Button size="xs" component={Link} to={`/opd/visits/${visitId}`}>
              Open the visit
            </Button>
          </Group>
        )}
      </Stack>
    </Alert>
  );
}

/** The referral Start visit passed along (router state), as { id, departmentId, doctorStaffId } of ids, or null. */
function referralFrom(state) {
  const r = state?.referral;
  if (!r || !isUuid(r.id) || !isUuid(r.departmentId)) return null;
  return { id: r.id, departmentId: r.departmentId, doctorStaffId: isUuid(r.doctorStaffId) ? r.doctorStaffId : "" };
}

function VisitForm({ patient }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [referral] = useState(() => referralFrom(location.state));
  const { can } = useAuth();
  const formRef = useRef(null);
  const [key] = useState(() => newAttemptKey());
  const [values, setValues] = useState(() =>
    referral ? { ...EMPTY_VISIT_FORM, departmentId: referral.departmentId, doctorStaffId: referral.doctorStaffId } : EMPTY_VISIT_FORM,
  );
  const [errors, setErrors] = useState({});
  const departments = useOpdDepartments();
  const options = useDepartmentOptions(values.departmentId || null);
  const history = usePatientVisits(patient.id, { enabled: can(OPD_PERMISSIONS.visitRead, { hospitalWide: true }) });
  const create = useCreateVisit(patient.id);
  const opts = values.departmentId && options.data ? options.data : null;
  const last = lastVisitTo(history.data, values.departmentId);
  const pending = create.isPending;

  const set = (field, value) => {
    setValues((v) => withSingleChoices({ ...v, [field]: value }, opts));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  // The only doctor, consultation or panel is chosen as soon as the department's options arrive.
  const shown = withSingleChoices(values, opts);
  const serverErrors = create.error?.code === PROBLEM.VALIDATION_FAILED ? serverVisitErrors(create.error.errors) : {};
  const fieldError = (f) => errors[f] ?? serverErrors[f];

  function send(body) {
    create.mutate(
      { body, idempotencyKey: key },
      {
        onSuccess: (visit) => navigate(`/opd/visits/${visit.id}`, { state: { justCreated: true } }),
        onError: (err) => {
          if (err.code === PROBLEM.DOCTOR_NOT_ELIGIBLE) options.refetch();
          if (err.code === PROBLEM.VALIDATION_FAILED) focusField(formRef.current, firstVisitError(serverVisitErrors(err.errors)));
        },
      },
    );
  }

  function submit() {
    if (pending) return;
    const { body, errors: found = {} } = checkVisitForm(shown, opts);
    setValues(shown);
    setErrors(found);
    if (!body) {
      create.reset();
      focusField(formRef.current, firstVisitError(found));
      return;
    }
    send(referral ? { ...body, referralId: referral.id } : body);
  }

  const hotkeys = getHotkeyHandler([["ctrl+Enter", submit]]);
  function onKeyDown(event) {
    hotkeys(event);
    if (!event.defaultPrevented) enterMovesToNextField(event);
  }

  const departmentData = [...choose("Choose one"), ...(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))];
  const doctorData = [...choose(opts ? "Choose one" : "Choose the department first"), ...(opts?.doctors ?? []).map((d) => ({ value: d.staffId, label: d.fullName }))];
  const noDoctor = opts && opts.doctors.length === 0;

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
          {referral && (
            <Alert color="blue" role="status">
              This visit is made from a referral: the department{referral.doctorStaffId ? " and doctor are" : " is"} filled in from it.
            </Alert>
          )}
          {departments.error && <Alert color="red" role="alert">{describeError(departments.error).message}</Alert>}
          {departments.data?.length === 0 && (
            <Alert color="gray" role="status">
              No department takes OPD visits yet: no department has an active consultation service. Ask billing.
            </Alert>
          )}
          <NativeSelect
            label="Department"
            name="departmentId"
            withAsterisk
            data={departmentData}
            value={shown.departmentId}
            error={fieldError("departmentId")}
            disabled={pending}
            onChange={(e) => {
              const { value } = e.currentTarget;
              setValues((v) => withDepartment(v, value));
              setErrors({});
              create.reset();
            }}
          />
          {last && (
            <Text size="sm" role="status">
              Last visit to this department: {formatDay(last.serviceDate)}
            </Text>
          )}
          {options.error && values.departmentId && <Alert color="red" role="alert">{describeError(options.error).message}</Alert>}
          {noDoctor && (
            <Alert color="orange" role="status">
              No doctor in this department can see patients now. A doctor needs to be active, have a working login, hold the doctor role and have a
              current verified medical registration. Ask HR or IT.
            </Alert>
          )}
          <NativeSelect
            label="Doctor"
            description="Only doctors who can see patients now are listed"
            name="doctorStaffId"
            withAsterisk
            data={doctorData}
            value={shown.doctorStaffId}
            error={fieldError("doctorStaffId")}
            disabled={pending || !opts || noDoctor}
            onChange={(e) => {
              const { value } = e.currentTarget;
              set("doctorStaffId", value);
            }}
          />
          <VisitFields shown={shown} options={opts} pending={pending} fieldError={fieldError} set={set} />
          <Text size="sm" c="dimmed">
            The system works out the fee from the price list. A cash patient with a fee pays at the cashier, who gives the token; a panel patient, or a
            visit without a fee, gets the token at once.
          </Text>
          <Outcome create={create} onRetry={() => create.variables && send(create.variables.body)} />
          <Group justify="space-between">
            <Button component={Link} to={`/patients/${patient.id}`} variant="subtle" color="gray" disabled={pending}>
              Back to the patient
            </Button>
            <Button type="submit" loading={pending}>
              Create visit (Ctrl+Enter)
            </Button>
          </Group>
        </Stack>
      </Card>
    </form>
  );
}

export function NewVisitPage() {
  const { patientId } = useParams();
  const valid = patientIdParams.safeParse({ id: patientId }).success;
  const query = usePatient(patientId, { enabled: valid });
  const patient = query.data;
  const header = <PageHeader title="New OPD visit" parents={valid ? [FIND_A_PATIENT, patientRecordCrumb(patientId)] : [FIND_A_PATIENT]} />;
  if (!valid || !patient) {
    return (
      <Stack maw={760}>
        {header}
        <PatientLoadState query={query} valid={valid} />
      </Stack>
    );
  }
  return (
    <Stack maw={760}>
      {header}
      <PatientBanner patient={patient} />
      {patient.status === "ACTIVE" ? (
        <VisitForm patient={patient} />
      ) : (
        <Alert color="red" role="alert">
          This record was merged into another and cannot take a visit.{" "}
          {patient.mergedInto && (
            <Anchor component={Link} to={`/patients/${patient.mergedInto.id}`}>
              Open the surviving record
            </Anchor>
          )}
        </Alert>
      )}
    </Stack>
  );
}
