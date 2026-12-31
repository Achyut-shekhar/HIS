// The steps of an incident, each in its own dialog (slice 34): Grade, Change investigator, Change due date, Record findings, Add action, Drop action, Close,
// Decline, Add note, and Mark done (for an action's owner). The server decides who may and in which state (the page shows a button only when the incident's
// youCan says so); a refusal comes back in plain words. Every dialog checks its fields against the shared request schema first. The two creating steps (Add
// action, Add note) keep one Idempotency-Key per attempt. `incident` is an IncidentView: its `version` goes back with each step.
import { useState } from "react";
import { useAuth } from "../../platform/auth/index.js";
import { Checkbox, NativeSelect, Select, Stack, Text, TextInput, Textarea } from "@mantine/core";
import {
  CONTRIBUTING_FACTORS,
  HARM_LEVELS,
  INCIDENT_LIMITS,
  INCIDENT_CATEGORIES,
  actionDoneRequest,
  actionDropRequest,
  addActionRequest,
  closeRequest,
  declineRequest,
  defaultInvestigationDue,
  dueDateRequest,
  findingsRequest,
  gradeRequest,
  investigatorRequest,
  isSeriousHarm,
  noteRequest,
} from "@his/shared/contracts/incidents";
import { hospitalDate } from "@his/shared/dates";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import {
  useActionDone,
  useActionDrop,
  useAddAction,
  useAddNote,
  useChangeDueDate,
  useChangeInvestigator,
  useClose,
  useDecline,
  useGrade,
  useIncidents,
  useRecordFindings,
} from "./incidents.queries.js";
import { PersonPicker } from "./parts.jsx";
import { contributingFactorWords, harmWords, incidentCategoryWords, incidentRefusalText } from "./words.js";

const firstProblem = (parsed) => (parsed.success ? null : parsed.error.issues[0]?.message ?? "Check the form");

/** Closing, the error line and the attempt's key for one dialog. `submit(parsed, variables)` sends the checked body. */
function useStep({ mutation, onClose, onDone }) {
  const attempt = useAttemptKey();
  const [problem, setProblem] = useState(null);
  const close = () => {
    if (mutation.isPending) return;
    mutation.reset();
    setProblem(null);
    onClose();
  };
  const submit = (parsed, creating = false) => {
    if (mutation.isPending) return;
    mutation.reset();
    const message = firstProblem(parsed);
    setProblem(message);
    if (message) return;
    mutation.mutate(creating ? { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) } : { body: parsed.data }, {
      onSuccess: (answer) => {
        attempt.renew();
        mutation.reset();
        onDone?.(answer);
        onClose();
      },
    });
  };
  const error = problem ?? (mutation.isError ? incidentRefusalText(mutation.error) : null);
  return { close, submit, error, pending: mutation.isPending };
}

const Reason = ({ value, onChange, disabled, label = "Reason" }) => (
  <Textarea label={label} name="reason" withAsterisk autosize minRows={2} maxLength={INCIDENT_LIMITS.reasonMax} value={value} onChange={(e) => onChange(e.currentTarget.value)} disabled={disabled} />
);

/** Grade (REPORTED -> INVESTIGATING): the harm as graded, the category, the investigator and the due date (empty: the default of 7 days for a serious incident, 30 otherwise). */
export function GradeDialog({ incident, onClose, onDone }) {
  const mutation = useGrade(incident.id);
  const d = useStep({ mutation, onClose, onDone });
  const [harm, setHarm] = useState(incident.reporterHarm ?? "");
  const [category, setCategory] = useState(incident.category);
  const [investigator, setInvestigator] = useState(null);
  const [dueOn, setDueOn] = useState("");
  const today = hospitalDate();
  const defaultDue = harm ? defaultInvestigationDue(today, isSeriousHarm(harm) || Boolean(incident.serious)) : null;
  return (
    <ConfirmDialog
      opened
      title="Grade the incident"
      confirmLabel="Grade"
      pending={d.pending}
      error={d.error}
      onCancel={d.close}
      onConfirm={() => d.submit(gradeRequest.safeParse({ version: incident.version, harm, category, investigatorStaffId: investigator, investigationDueOn: dueOn === "" ? null : dueOn }))}
    >
      <Stack gap="sm">
        <Text size="sm">
          {incident.number}: the reporter chose {harmWords(incident.reporterHarm)}. A serious harm (Severe or Death) alerts the medical superintendent.
        </Text>
        <NativeSelect label="Harm" name="harm" withAsterisk data={[{ value: "", label: "Choose the harm" }, ...HARM_LEVELS.map((h) => ({ value: h, label: harmWords(h) }))]} value={harm} onChange={(e) => setHarm(e.currentTarget.value)} disabled={d.pending} />
        <NativeSelect label="Category" name="category" withAsterisk data={INCIDENT_CATEGORIES.map((c) => ({ value: c, label: incidentCategoryWords(c) }))} value={category} onChange={(e) => setCategory(e.currentTarget.value)} disabled={d.pending} />
        <PersonPicker label="Investigator" description="Cannot be the person who reported it." name="investigator" value={investigator} onChange={setInvestigator} disabled={d.pending} />
        <TextInput
          type="date"
          label="Investigation due"
          description={defaultDue ? `Leave empty for ${formatDay(defaultDue)}. Any date from today to 90 days ahead.` : "Leave empty for the default. Any date from today to 90 days ahead."}
          name="investigationDueOn"
          min={today}
          value={dueOn}
          onChange={(e) => setDueOn(e.currentTarget.value)}
          disabled={d.pending}
        />
      </Stack>
    </ConfirmDialog>
  );
}

/** Change investigator, with a reason. */
export function InvestigatorDialog({ incident, onClose, onDone }) {
  const mutation = useChangeInvestigator(incident.id);
  const d = useStep({ mutation, onClose, onDone });
  const [person, setPerson] = useState(null);
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog opened title="Change the investigator" confirmLabel="Change investigator" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(investigatorRequest.safeParse({ version: incident.version, investigatorStaffId: person, reason: reason.trim() }))}>
      <Stack gap="sm">
        <Text size="sm">Now: {incident.investigator?.fullName ?? "nobody"}.</Text>
        <PersonPicker label="New investigator" name="investigator" value={person} onChange={setPerson} disabled={d.pending} />
        <Reason value={reason} onChange={setReason} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Change the investigation due date, with a reason (today to 90 days ahead). */
export function DueDateDialog({ incident, onClose, onDone }) {
  const mutation = useChangeDueDate(incident.id);
  const d = useStep({ mutation, onClose, onDone });
  const [dueOn, setDueOn] = useState(incident.investigationDueOn ?? "");
  const [reason, setReason] = useState("");
  const today = hospitalDate();
  return (
    <ConfirmDialog opened title="Change the due date" confirmLabel="Change due date" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(dueDateRequest.safeParse({ version: incident.version, investigationDueOn: dueOn, reason: reason.trim() }))}>
      <Stack gap="sm">
        <TextInput type="date" label="Investigation due" description="Any date from today to 90 days ahead." name="investigationDueOn" withAsterisk min={today} value={dueOn} onChange={(e) => setDueOn(e.currentTarget.value)} disabled={d.pending} />
        <Reason value={reason} onChange={setReason} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Record findings and the contributing factors (INVESTIGATING -> FINDINGS_RECORDED). */
export function FindingsDialog({ incident, onClose, onDone }) {
  const mutation = useRecordFindings(incident.id);
  const d = useStep({ mutation, onClose, onDone });
  const [findings, setFindings] = useState("");
  const [factors, setFactors] = useState([]);
  return (
    <ConfirmDialog opened title="Record findings" confirmLabel="Record findings" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(findingsRequest.safeParse({ version: incident.version, findings: findings.trim(), contributingFactors: factors }))}>
      <Stack gap="sm">
        <Textarea label="Findings" description="What the investigation found." name="findings" withAsterisk autosize minRows={4} maxLength={INCIDENT_LIMITS.findingsMax} value={findings} onChange={(e) => setFindings(e.currentTarget.value)} disabled={d.pending} />
        <Checkbox.Group label="Contributing factors" description="Choose every one that applies." withAsterisk value={factors} onChange={setFactors}>
          <Stack gap={4} mt="xs">
            {CONTRIBUTING_FACTORS.map((f) => (
              <Checkbox key={f} value={f} label={contributingFactorWords(f)} disabled={d.pending} />
            ))}
          </Stack>
        </Checkbox.Group>
      </Stack>
    </ConfirmDialog>
  );
}

/** Add an action: what, who owns it, and by when. A creating step: one Idempotency-Key per attempt. */
export function AddActionDialog({ incident, onClose, onDone }) {
  const mutation = useAddAction(incident.id);
  const d = useStep({ mutation, onClose, onDone });
  const [description, setDescription] = useState("");
  const [owner, setOwner] = useState(null);
  const [dueOn, setDueOn] = useState("");
  return (
    <ConfirmDialog opened title="Add an action" confirmLabel="Add action" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(addActionRequest.safeParse({ description: description.trim(), ownerStaffId: owner, dueOn }), true)}>
      <Stack gap="sm">
        <Textarea label="Action" description="What must be done." name="description" withAsterisk autosize minRows={2} maxLength={INCIDENT_LIMITS.actionMax} value={description} onChange={(e) => setDescription(e.currentTarget.value)} disabled={d.pending} />
        <PersonPicker label="Owner" description="The person who will do it and mark it done." name="owner" value={owner} onChange={setOwner} disabled={d.pending} />
        <TextInput type="date" label="Due" name="dueOn" withAsterisk min={hospitalDate()} value={dueOn} onChange={(e) => setDueOn(e.currentTarget.value)} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Drop an open action, with a reason. action: an ActionRow. */
export function DropActionDialog({ action, onClose, onDone }) {
  const mutation = useActionDrop(action.id);
  const d = useStep({ mutation, onClose, onDone });
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog opened title="Drop the action" confirmLabel="Drop action" tone="danger" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(actionDropRequest.safeParse({ version: action.version, reason: reason.trim() }))}>
      <Stack gap="sm">
        <Text size="sm">{action.description}</Text>
        <Reason value={reason} onChange={setReason} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Mark an action done (its owner), with a note of what was done. action: { id, version, description, dueOn }. */
export function ActionDoneDialog({ action, onClose, onDone }) {
  const mutation = useActionDone(action.id);
  const d = useStep({ mutation, onClose, onDone });
  const [note, setNote] = useState("");
  return (
    <ConfirmDialog opened title="Action done" confirmLabel="Mark done" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(actionDoneRequest.safeParse({ version: action.version, note: note.trim() }))}>
      <Stack gap="sm">
        <Text size="sm">
          {action.description} (due {formatDay(action.dueOn)})
        </Text>
        <Textarea label="Note" description="What was done." name="note" withAsterisk autosize minRows={2} maxLength={INCIDENT_LIMITS.doneNoteMax} data-autofocus value={note} onChange={(e) => setNote(e.currentTarget.value)} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Close (FINDINGS_RECORDED -> CLOSED) with the note the reporter reads. Every action must be done or dropped first. */
export function CloseDialog({ incident, onClose, onDone }) {
  const mutation = useClose(incident.id);
  const d = useStep({ mutation, onClose, onDone });
  const [note, setNote] = useState("");
  return (
    <ConfirmDialog opened title="Close the incident" confirmLabel="Close incident" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(closeRequest.safeParse({ version: incident.version, closureNote: note.trim() }))}>
      <Stack gap="sm">
        <Text size="sm">Every action must be done or dropped. After this the incident no longer changes.</Text>
        <Textarea label="Note for the reporter" description="This is what the reporter reads. Do not write names." name="closureNote" withAsterisk autosize minRows={3} maxLength={INCIDENT_LIMITS.closureNoteMax} value={note} onChange={(e) => setNote(e.currentTarget.value)} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Decline (REPORTED or INVESTIGATING -> DECLINED) with a reason, and optionally the incident it duplicates. */
export function DeclineDialog({ incident, onClose, onDone }) {
  const mutation = useDecline(incident.id);
  const d = useStep({ mutation, onClose, onDone });
  const [reason, setReason] = useState("");
  const [duplicateOfId, setDuplicateOfId] = useState(null);
  const { can } = useAuth();
  // The list of incidents to name as the original is read from the hospital-wide incident search, so it needs quality.incident.read (manage alone does not give it).
  const mayList = can("quality.incident.read", { hospitalWide: true });
  const others = useIncidents({}, { enabled: mayList });
  const options = (others.data?.pages ?? []).flatMap((p) => p.rows).filter((r) => r.id !== incident.id).map((r) => ({ value: r.id, label: `${r.number} ${incidentCategoryWords(r.category)}` }));
  return (
    <ConfirmDialog opened title="Decline the incident" confirmLabel="Decline incident" tone="danger" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(declineRequest.safeParse({ version: incident.version, reason: reason.trim(), duplicateOfId }))}>
      <Stack gap="sm">
        <Text size="sm">A declined incident no longer changes.</Text>
        <Reason value={reason} onChange={setReason} disabled={d.pending} />
        {mayList && <Select label="Duplicate of" description="Optional. Choose the incident this repeats." name="duplicateOfId" searchable clearable data={options} value={duplicateOfId} onChange={setDuplicateOfId} disabled={d.pending} />}
      </Stack>
    </ConfirmDialog>
  );
}

/** Add a note (any incident that is not closed or declined). A creating step: one Idempotency-Key per attempt. */
export function NoteDialog({ incident, onClose, onDone }) {
  const mutation = useAddNote(incident.id);
  const d = useStep({ mutation, onClose, onDone });
  const [note, setNote] = useState("");
  return (
    <ConfirmDialog opened title="Add a note" confirmLabel="Add note" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(noteRequest.safeParse({ note: note.trim() }), true)}>
      <Textarea label="Note" name="note" withAsterisk autosize minRows={3} maxLength={INCIDENT_LIMITS.noteMax} value={note} onChange={(e) => setNote(e.currentTarget.value)} disabled={d.pending} />
    </ConfirmDialog>
  );
}
