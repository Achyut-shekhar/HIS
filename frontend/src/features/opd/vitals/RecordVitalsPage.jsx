// Record vitals for one visit (OPD nurse, doctor):
// height, weight (BMI worked out as they are typed), BP, pulse, temperature
// (°C or °F; stored in °C) and SpO2. Every value is optional; at least one
// is needed. As each value is typed it is shown against the range in force
// for the patient's age: LOW, HIGH, in range, or "No range for this age"
// (never a false "normal"). "Provisional ranges" shows while the hospital's
// clinicians have not approved the ranges. The server works the flags out
// again when it saves the set, and stores them with the range version.
//
// - The attempt's Idempotency-Key is made when the form starts and sent again
//   with every retry ("Not sure this was saved" then Retry is safe); a new one
//   after each saved set.
// - The visit's earlier sets are listed, newest first, each with Entered in error.
// - Enter moves to the next field; Ctrl+Enter saves.
import { useRef, useState } from "react";
import { Alert, Anchor, Button, Card, Center, Group, Loader, Stack, Text, Title } from "@mantine/core";
import { getHotkeyHandler } from "@mantine/hooks";
import { Link, useParams } from "react-router";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError, fieldErrors } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { enterMovesToNextField } from "../../../shared/keyboard.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PatientBanner } from "../../patients/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { OPD_PERMISSIONS } from "../permissions.js";
import { clinicalRefusalText, visitStatusWords } from "../words.js";
import { ProvisionalBadge, VitalsSetView } from "./parts.jsx";
import { VitalsFields } from "./VitalsFields.jsx";
import { VitalsInErrorDialog } from "./VitalsInErrorDialog.jsx";
import { useRecordVitals, useVisitVitals } from "./vitals.queries.js";
import { checkVitals, EMPTY_VITALS } from "./vitals-form.js";

const VITALS_CRUMB = Object.freeze({ label: "Vitals", to: "/opd/vitals" });

function Outcome({ record, onRetry }) {
  const err = record.error;
  if (!err) return null;
  if (RETRYABLE.includes(err.code) || err.status >= 500) {
    const { reference } = describeError(err);
    return (
      <Alert color="orange" title="Not sure this was saved" role="alert">
        <Stack gap="xs">
          <Text size="sm">The answer did not arrive. Retry will not record the vitals twice.</Text>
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
  if (err.code === PROBLEM.VALIDATION_FAILED && Object.keys(fieldErrors(err)).length > 0) return null;
  return (
    <Alert color="red" role="alert">
      {clinicalRefusalText(err, "vitals")}
    </Alert>
  );
}

function VitalsForm({ visit, vitals }) {
  const formRef = useRef(null);
  const [key, setKey] = useState(() => newAttemptKey());
  const [values, setValues] = useState(EMPTY_VITALS);
  const [errors, setErrors] = useState({});
  const [saved, setSaved] = useState(false);
  const record = useRecordVitals(visit.id);
  const pending = record.isPending;
  const known = Boolean(vitals.data);
  const ranges = vitals.data?.ranges ?? {};
  const serverErrors = record.error?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(record.error) : {};
  const shownErrors = { ...serverErrors, ...Object.fromEntries(Object.entries(errors).filter(([, m]) => m)) };

  const set = (field, value) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined, form: undefined }));
    setSaved(false);
  };

  function send(body) {
    record.mutate(
      { body, idempotencyKey: key },
      {
        onSuccess: () => {
          record.reset();
          setValues((v) => ({ ...EMPTY_VITALS, unit: v.unit }));
          setErrors({});
          setKey(newAttemptKey());
          setSaved(true);
        },
        onError: (err) => {
          if (err.code === PROBLEM.IDEMPOTENCY_KEY_REUSED || err.code === PROBLEM.INVALID_STATE) vitals.refetch();
        },
      },
    );
  }

  function submit() {
    if (pending) return;
    record.reset();
    setSaved(false);
    const { body, errors: found } = checkVitals(values);
    setErrors(found ?? {});
    if (body) send(body);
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
          <Group justify="space-between">
            <Title order={3} size="h4">
              Record vitals
            </Title>
            <ProvisionalBadge rangeSet={vitals.data?.rangeSet} />
          </Group>
          {vitals.data && !vitals.data.rangeSet && (
            <Alert color="gray" role="status">
              No vital ranges are in force: no value is flagged. Tell the clinical head.
            </Alert>
          )}
          {vitals.data?.rangeSet?.status === "PROVISIONAL" && (
            <Text size="sm" c="dimmed">
              The ranges (version {vitals.data.rangeSet.version}) are provisional: the hospital&apos;s clinicians have not approved them yet.
            </Text>
          )}
          <VitalsFields values={values} errors={shownErrors} onSet={set} ranges={ranges} known={known} disabled={pending} />
          {errors.form && (
            <Alert color="red" role="alert">
              {errors.form}
            </Alert>
          )}
          {saved && (
            <Alert color="green" role="status">
              Vitals saved. They are listed below, and the doctor sees them now.
            </Alert>
          )}
          <Outcome record={record} onRetry={() => record.variables && send(record.variables.body)} />
          <Group justify="space-between">
            <Button component={Link} to="/opd/vitals" variant="subtle" color="gray" disabled={pending}>
              Back to the list
            </Button>
            <Button type="submit" loading={pending}>
              Save vitals (Ctrl+Enter)
            </Button>
          </Group>
        </Stack>
      </Card>
    </form>
  );
}

export function EarlierVitals({ visitId, vitals, mayMark }) {
  const [marking, setMarking] = useState(null);
  const sets = vitals.data?.sets ?? [];
  return (
    <Card withBorder>
      <Stack gap="sm">
        <Title order={3} size="h4">
          Vitals of this visit
        </Title>
        {vitals.isPending && <Loader size="sm" aria-label="Reading the vitals" />}
        {vitals.error && (
          <Alert color="red" role="alert">
            <Group justify="space-between">
              <Text size="sm">{describeError(vitals.error).message}</Text>
              <Button size="xs" onClick={() => vitals.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        )}
        {vitals.data && sets.length === 0 && (
          <Text size="sm" c="dimmed">
            None recorded yet.
          </Text>
        )}
        {sets.map((s) => (
          <VitalsSetView
            key={s.id}
            set={s}
            action={
              mayMark &&
              s.status === "ACTIVE" && (
                <Button size="compact-sm" variant="subtle" color="gray" onClick={() => setMarking(s)}>
                  Entered in error
                </Button>
              )
            }
          />
        ))}
      </Stack>
      {mayMark && <VitalsInErrorDialog visitId={visitId} set={marking} onClose={() => setMarking(null)} onRefused={() => vitals.refetch()} />}
    </Card>
  );
}

export function RecordVitalsPage() {
  const { visitId } = useParams();
  const valid = isUuid(visitId);
  const { can } = useAuth();
  const mayRecord = can(OPD_PERMISSIONS.vitalsRecord, { hospitalWide: true });
  const vitals = useVisitVitals(visitId, { enabled: valid });
  const visit = vitals.data?.visit ?? null;
  const openForVitals = visit && (visit.status === "WAITING" || visit.status === "IN_CONSULTATION");
  const header = <PageHeader title="Record vitals" parents={[VITALS_CRUMB]} />;

  if (!valid || vitals.error?.code === PROBLEM.NOT_FOUND || vitals.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={1000}>
        {header}
        <Alert color="gray" role="status" maw={560}>
          There is no visit at this address.{" "}
          <Anchor component={Link} to="/opd/vitals">
            Open the Vitals list
          </Anchor>
        </Alert>
      </Stack>
    );
  }
  if (!visit) {
    return (
      <Stack maw={1000}>
        {header}
        {vitals.error ? (
          <Alert color="red" role="alert" maw={560}>
            <Stack gap="xs">
              <Text size="sm">{describeError(vitals.error).message}</Text>
              <Group>
                <Button size="xs" onClick={() => vitals.refetch()}>
                  Try again
                </Button>
              </Group>
            </Stack>
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }
  return (
    <Stack maw={1000}>
      {header}
      <PatientBanner patient={visit.patient} visitId={visit.id} />
      <Text>
        {visit.token ? (
          <>
            Token{" "}
            <Text span fw={800} inherit>
              {visit.token.no}
            </Text>{" "}
            ·{" "}
          </>
        ) : null}
        {visit.doctor?.fullName ? `${visit.doctor.fullName} · ` : ""}
        {visitStatusWords(visit.status)}
      </Text>
      {mayRecord && openForVitals ? (
        <VitalsForm visit={visit} vitals={vitals} />
      ) : (
        <Alert color="gray" role="status">
          Vitals are recorded only while a patient is waiting or with the doctor.
        </Alert>
      )}
      <EarlierVitals visitId={visit.id} vitals={vitals} mayMark={mayRecord && (openForVitals || visit.status === "COMPLETED")} />
    </Stack>
  );
}
