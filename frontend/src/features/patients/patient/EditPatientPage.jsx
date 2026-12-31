// Correct a patient's registration details (PATCH /patients/:id), with a
// reason. Only the fields this user changed are sent, with the version the
// edit was made on: if someone else saved in between, the server answers 409
// and nothing is overwritten. Reload then rebases the edit on the record as
// saved now: the form takes the fresh values, with only this user's changes
// on top, and each field both of them changed is shown side by side (theirs,
// yours). The next save sends only this user's changes, on the fresh version,
// so it cannot quietly undo the other edit. If the record already holds what
// was sent (an earlier save whose answer was lost), it says Saved.
//
// Keys: Enter next field, Ctrl+Enter save.
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Group, NativeSelect, Paper, Stack, Table, Text, TextInput } from "@mantine/core";
import { getHotkeyHandler } from "@mantine/hooks";
import { useNavigate, useParams } from "react-router";
import { CHANGE_REASONS, patientIdParams, updatePatientRequest } from "@his/shared/contracts/patients";
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { enterMovesToNextField, focusField } from "../../../shared/keyboard.js";
import { PatientBanner } from "../banner/PatientBanner.jsx";
import { FIND_A_PATIENT } from "../crumbs.js";
import { formatAge, formatDate, SEPARATOR } from "../format.js";
import {
  birthTouched,
  conflictRows,
  editChanges,
  firstErrorField,
  formFromPatient,
  mapErrors,
  readPatientForm,
  rebaseForm,
  sameAsSaved,
} from "../patient-form.js";
import { usePatient, useUpdatePatient } from "../patients.queries.js";
import { PatientForm } from "../registration/PatientForm.jsx";
import { PatientLoadState } from "./PatientPage.jsx";

const REASON_LABEL = Object.freeze({
  SPELLING_CORRECTION: "Spelling correction",
  ENTRY_ERROR: "Typed wrongly at registration",
  DOCUMENT_SEEN: "Corrected from a document",
  NAME_CHANGE: "Name changed (for example after marriage)",
  CONTACT_UPDATE: "New contact details",
  OTHER: "Other (write a note)",
});
const REASON_OPTIONS = [{ value: "", label: "Choose the reason" }, ...CHANGE_REASONS.map((r) => ({ value: r, label: REASON_LABEL[r] ?? r }))];

export function EditPatientPage() {
  const { patientId } = useParams();
  const valid = patientIdParams.safeParse({ id: patientId }).success;
  const query = usePatient(patientId, { enabled: valid });
  // Only the first load decides what is shown: a failed reload keeps the form and its typing.
  if (!valid || !query.data) {
    return (
      <Stack maw={760}>
        <EditHeader patientId={valid ? patientId : null} />
        <PatientLoadState query={query} valid={valid} />
      </Stack>
    );
  }
  return <EditPatientForm key={query.data.id} loaded={query.data} refetch={query.refetch} />;
}

/** The page header; the record crumb only for a valid patient id (a breadcrumb never links to anything typed). */
function EditHeader({ patientId }) {
  const parents = patientId ? [FIND_A_PATIENT, { label: "Patient record", to: `/patients/${patientId}` }] : [FIND_A_PATIENT];
  return <PageHeader title="Correct registration details" parents={parents} current="Correct details" />;
}

function birthNoteFor(p, values, today) {
  if (!p.birthDateEstimated || birthTouched(values, p)) return undefined;
  return `${formatDate(p.birthDate)}${SEPARATOR}${formatAge(p.birthDate, today, { estimated: true })} (recorded from an age: estimated)`;
}

const NOTE_MIN = 3;

/** The form's errors, as the API would find them, plus the reason and its note. */
function editErrors(values, reason, note, today) {
  const read = readPatientForm(values, today, { withLegacyMrn: false });
  const errors = { ...read.errors };
  if (reason === "") errors.reason = "Choose the reason for the change";
  else if (reason === "OTHER" && note.trim().length < NOTE_MIN) errors.note = "Add a note of at least 3 characters when the reason is Other";
  return { read, errors };
}

function EditPatientForm({ loaded, refetch }) {
  const navigate = useNavigate();
  const today = hospitalDate();
  const [base, setBase] = useState(loaded); // the version this edit is made on (its values are what "changed" is measured from)
  const [values, setValues] = useState(() => formFromPatient(loaded));
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(() => new Set());
  const [submitted, setSubmitted] = useState(false);
  const [nothingChanged, setNothingChanged] = useState(false);
  const [reloaded, setReloaded] = useState(null); // { before, saved } after a 409 and Reload; `before` is the record the edit was made on
  const update = useUpdatePatient(base.id);
  const formId = `edit-${base.id}`;
  // The field to focus once a save has ended: the fields are disabled while it
  // is pending, and the mutation's callbacks run before they are re-rendered
  // enabled, so the effect below focuses after that render.
  const focusAfterSave = useRef(null);
  useEffect(() => {
    if (update.isPending || focusAfterSave.current === null) return;
    const name = focusAfterSave.current;
    focusAfterSave.current = null;
    focusField(document.getElementById(formId), name);
  });

  const check = editErrors(values, reason, note, today);
  const errors = {};
  for (const [f, m] of Object.entries(check.errors)) if (submitted || touched.has(f)) errors[f] = m;
  const server = update.error?.code === PROBLEM.VALIDATION_FAILED ? mapErrors(update.error.errors) : { fields: {}, other: [] };
  for (const [f, m] of Object.entries(server.fields)) if (!(f in errors)) errors[f] = m;

  function change(field, value) {
    setValues((v) => ({ ...v, [field]: value }));
    setNothingChanged(false);
  }
  function blur(field) {
    setTouched((s) => (s.has(field) ? s : new Set(s).add(field)));
  }
  const form = () => document.getElementById(formId);

  function save() {
    if (update.isPending || base.status !== "ACTIVE") return;
    setSubmitted(true);
    const { read, errors: found } = editErrors(values, reason, note, today);
    if (Object.keys(found).length > 0) {
      focusField(form(), firstErrorField(found));
      return;
    }
    const changes = editChanges(values, read.patient, base);
    if (Object.keys(changes).length === 0) {
      setNothingChanged(true);
      return;
    }
    const parsed = updatePatientRequest.safeParse({ version: base.version, reason, note: note.trim() === "" ? null : note, changes });
    if (!parsed.success) {
      const { fields } = mapErrors(parsed.error.issues);
      focusField(form(), firstErrorField(fields));
      return;
    }
    setReloaded(null);
    update.mutate(
      { body: parsed.data },
      {
        onSuccess: ({ patient }) => navigate(`/patients/${patient.id}`),
        onError: (err) => {
          if (err.code === PROBLEM.VALIDATION_FAILED) focusAfterSave.current = firstErrorField(mapErrors(err.errors).fields);
        },
      },
    );
  }

  /**
   * After a 409: read the record again and rebase the edit on it. The form
   * takes the fresh values, keeping only the fields this user changed (typing
   * done while the read ran included: the form is updated from its latest state).
   */
  async function reload() {
    const sent = update.variables?.body.changes ?? {};
    const before = base;
    const result = await refetch();
    const fresh = result.data;
    if (!fresh) return; // the read failed: its error shows on the next render of the page
    setValues((current) => rebaseForm(current, before, fresh));
    setBase(fresh);
    update.reset();
    setReloaded({ before, saved: sameAsSaved(sent, fresh, today) });
  }

  const hotkeys = getHotkeyHandler([["ctrl+Enter", save]]);
  function onKeyDown(event) {
    hotkeys(event);
    if (!event.defaultPrevented) enterMovesToNextField(event);
  }

  const conflict = update.error?.code === PROBLEM.CONFLICT;
  const otherError = update.error && !conflict && update.error.code !== PROBLEM.VALIDATION_FAILED ? describeError(update.error) : null;
  const merged = base.status !== "ACTIVE";
  // Fields both this user and someone else changed, as the form holds them now.
  const bothChanged = reloaded && !reloaded.saved ? conflictRows(values, reloaded.before, base, today) : [];

  return (
    <Stack maw={760}>
      <EditHeader patientId={base.id} />
      <PatientBanner patient={base} today={today} />

      {merged && (
        <Alert color="red" role="alert">
          This record was merged and cannot be changed. Open the surviving record.
        </Alert>
      )}
      {conflict && (
        <Alert color="orange" title="Someone else changed this patient; your changes were not saved." role="alert">
          <Stack gap="xs">
            <Text size="sm">{update.error.message}</Text>
            <Group>
              <Button autoFocus onClick={reload}>
                Reload (your typing is kept)
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
      {reloaded?.saved && (
        <Alert color="green" title="Saved" role="status">
          <Stack gap="xs">
            <Text size="sm">The record already holds these changes.</Text>
            <Group>
              <Button autoFocus onClick={() => navigate(`/patients/${base.id}`)}>
                Open the patient
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
      {reloaded && !reloaded.saved && (
        <Alert color="yellow" title="Compare, then save again" role="status">
          <Stack gap="xs">
            <Text size="sm">The form now shows the record as saved by someone else, with your changes on top. Saving sends only your changes.</Text>
            {bothChanged.length > 0 ? (
              <>
                <Text size="sm" fw={600}>
                  Changed by both of you: yours will replace theirs
                </Text>
                <Table withRowBorders={false} fz="sm" aria-label="Changed by both of you">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th />
                      <Table.Th>Theirs (saved now)</Table.Th>
                      <Table.Th>Yours</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {bothChanged.map((r) => (
                      <Table.Tr key={r.label}>
                        <Table.Td c="dimmed">{r.label}</Table.Td>
                        <Table.Td>{r.theirs || "-"}</Table.Td>
                        <Table.Td>{r.yours || "-"}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </>
            ) : (
              <Text size="sm">None of the fields you changed was changed by them.</Text>
            )}
          </Stack>
        </Alert>
      )}
      {otherError && (
        <Alert color="red" role="alert">
          {otherError.message}
          {otherError.reference && <Text size="xs">Reference for IT: {otherError.reference}</Text>}
        </Alert>
      )}
      {(server.other.length > 0 || nothingChanged) && (
        <Alert color="orange" role="alert">
          {nothingChanged ? "Nothing was changed." : server.other.join(" ")}
        </Alert>
      )}

      <Paper withBorder p="md">
        <form
          id={formId}
          noValidate
          autoComplete="off"
          aria-label="Correct registration details"
          onKeyDown={onKeyDown}
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Stack>
            <PatientForm
              values={values}
              errors={errors}
              onChange={change}
              onBlur={blur}
              today={today}
              disabled={update.isPending || merged}
              withLegacyMrn={false}
              birthNote={birthNoteFor(base, values, today)}
            />
            <NativeSelect
              name="reason"
              label="Reason for the change"
              withAsterisk
              data={REASON_OPTIONS}
              value={reason}
              error={errors.reason}
              disabled={update.isPending || merged}
              onChange={(e) => {
                const { value } = e.currentTarget;
                setReason(value);
              }}
            />
            <TextInput
              name="note"
              label="Note"
              description="Needed when the reason is Other"
              autoComplete="off"
              value={note}
              error={errors.note}
              disabled={update.isPending || merged}
              onChange={(e) => {
                const { value } = e.currentTarget;
                setNote(value);
              }}
            />
            <Group justify="space-between">
              <Button variant="subtle" color="gray" onClick={() => navigate(`/patients/${base.id}`)}>
                Cancel
              </Button>
              <Button type="submit" loading={update.isPending} disabled={merged}>
                Save (Ctrl+Enter)
              </Button>
            </Group>
          </Stack>
        </form>
      </Paper>
    </Stack>
  );
}
