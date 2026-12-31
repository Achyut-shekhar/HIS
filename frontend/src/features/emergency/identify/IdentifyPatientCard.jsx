// Identify patient: gives an unknown emergency patient their identity. It shows on the patient's page and on the case
// page, for users with ed.patient.identify (emergency desk, front office), only for a patient who is still unknown.
//
// Search first, for an existing record (UHID, mobile, or name and age):
// - The patient HAS a record already: choose it, and the existing UHID is noted on the case. Merging the temporary
//   record into the existing one is proposed from the case page (Propose merge into UHID X) and approved by a second person.
// - NO other record: enter the name, birth date or age, sex, mobile and relative. The record keeps its UHID and loses the
//   Unknown badge.
// An unknown patient is identified once. One Idempotency-Key per attempt: Retry after a lost answer never saves twice.
import { useRef, useState } from "react";
import { Alert, Button, Card, Group, Stack, Text, Title } from "@mantine/core";
import { RETRYABLE, PROBLEM } from "@his/shared/problems";
import { hospitalDate } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { PatientForm, PatientPicker, EMPTY_PATIENT_FORM, mapPatientFormErrors, readPatientForm, usePatient } from "../../patients/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { useIdentifyPatient } from "../emergency.queries.js";
import { ED_PERMISSIONS } from "../permissions.js";
import { edRefusalText } from "../words.js";

export const MERGE_LATER = "The existing UHID is noted on the case; the desk then proposes merging the temporary record into it, and a second person approves.";

function IdentifyForm({ patient, version, onDone }) {
  const today = hospitalDate();
  const identify = useIdentifyPatient(patient.id);
  const keyRef = useRef(newAttemptKey());
  const [mode, setMode] = useState("search"); // search | has-record | no-record
  const [picked, setPicked] = useState(null);
  const [pickError, setPickError] = useState(null);
  const [values, setValues] = useState({ ...EMPTY_PATIENT_FORM });
  const [errors, setErrors] = useState({});

  const change = (field, value) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
    keyRef.current = newAttemptKey();
    identify.reset();
  };

  function send(body) {
    // mutateAsync, not mutate(..., { onSuccess }): the save re-reads the patient, whose new version remounts this form before the
    // mutation settles, and a per-call callback is dropped once its component unmounts. The promise still runs; onDone lives in the parent.
    identify.mutateAsync({ body, idempotencyKey: keyRef.current }).then((answer) => onDone(body.kind, answer), () => {}); // a failure shows from the mutation's own error state
  }

  function pick(p) {
    if (p.id === patient.id) {
      setPickError("That is this same record. Search for the person's other record.");
      return;
    }
    setPickError(null);
    setPicked(p);
    setMode("has-record");
    identify.reset();
    keyRef.current = newAttemptKey();
  }

  function noteUhid() {
    if (identify.isPending || !picked) return;
    send({ kind: "HAS_RECORD", version, existingUhid: picked.uhid });
  }

  function saveIdentity() {
    if (identify.isPending) return;
    const { patient: fields, errors: found } = readPatientForm(values, today, { withLegacyMrn: false });
    setErrors(found);
    if (fields) send({ kind: "NO_OTHER_RECORD", version, patient: fields });
  }

  const err = identify.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const serverFields = err?.code === PROBLEM.VALIDATION_FAILED ? mapPatientFormErrors((err.errors ?? []).map((e) => ({ ...e, field: String(e.field ?? "").replace(/^patient\./, "") }))).fields : {};
  const shownErrors = { ...serverFields, ...Object.fromEntries(Object.entries(errors).filter(([, m]) => m)) };
  const refusal = err && !uncertain && !(err.code === PROBLEM.VALIDATION_FAILED && Object.keys(serverFields).length > 0) ? err : null;

  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        First search for an existing record: the patient may already have a UHID.
      </Text>
      <PatientPicker label="Search for an existing record" onPick={pick} />
      {pickError && (
        <Alert color="orange" role="alert">
          {pickError}
        </Alert>
      )}
      {mode === "has-record" && picked && (
        <Alert color="blue" title="The patient has a record already" role="status">
          <Stack gap="xs">
            <Text size="sm">
              {picked.fullName}, UHID <Text span ff="monospace">{formatUhid(picked.uhid)}</Text>
            </Text>
            <Text size="sm">{MERGE_LATER}</Text>
            <Group>
              <Button loading={identify.isPending} onClick={noteUhid}>
                Note this UHID on the case
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
      {mode !== "no-record" && (
        <Group>
          <Button variant="default" onClick={() => { setMode("no-record"); identify.reset(); }}>
            Nothing found: no other record
          </Button>
        </Group>
      )}
      {mode === "no-record" && (
        <Card withBorder aria-label="Identity">
          <Stack gap="sm">
            <Title order={5} component="h4">
              No other record: enter who the patient is
            </Title>
            <PatientForm values={values} errors={shownErrors} onChange={change} onBlur={() => {}} today={today} disabled={identify.isPending} withLegacyMrn={false} />
            <Group justify="flex-end">
              <Button loading={identify.isPending} onClick={saveIdentity}>
                Identify patient
              </Button>
            </Group>
          </Stack>
        </Card>
      )}
      {err && uncertain && (
        <Alert color="orange" title="Not sure this was saved" role="alert">
          <Group>
            <Text size="sm">The answer did not arrive. Retry will not save it twice.</Text>
            <Button size="xs" onClick={() => identify.variables && send(identify.variables.body)}>
              Retry
            </Button>
          </Group>
        </Alert>
      )}
      {refusal && (
        <Alert color="red" role="alert">
          {edRefusalText(refusal)}
        </Alert>
      )}
    </Stack>
  );
}

/**
 * patient: anything with the patient's id (the patient page's record, or the case's patient). The patient's record is
 * read for its version and for whether it is still unknown. onIdentified: called after a save (the case page reads the case again).
 */
export function IdentifyPatientCard({ patient, onIdentified = null }) {
  const { can } = useAuth();
  const record = usePatient(patient.id, { enabled: can(ED_PERMISSIONS.patientIdentify) && patient.isUnknown !== false });
  const [done, setDone] = useState(null);
  if (!can(ED_PERMISSIONS.patientIdentify)) return null;

  if (done) {
    return (
      <Alert color="green" role="status" title="Saved" aria-label="Identify patient">
        {done.kind === "HAS_RECORD"
          ? `The existing UHID ${formatUhid(done.notedUhid)} is noted on the case. Propose the merge from the case page; a second person approves it.`
          : "The patient is identified. The record keeps its UHID and is no longer marked Unknown."}
      </Alert>
    );
  }
  const detail = record.data;
  if (!detail || detail.isUnknown !== true) return null;
  return (
    <Card withBorder aria-label="Identify patient">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Identify patient
        </Title>
        <IdentifyForm
          key={detail.version}
          patient={detail}
          version={detail.version}
          onDone={(kind, answer) => {
            setDone({ kind, notedUhid: answer?.notedUhid ?? null });
            onIdentified?.();
          }}
        />
      </Stack>
    </Card>
  );
}
