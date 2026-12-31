// The steps of a complaint, each in its own dialog (slice 35): Reply, Close, Reassign, Change due date, Withdraw and Add note. The server decides who may and in which
// state (the page shows a button only when the complaint's youCan says so); a refusal comes back in plain words. Every dialog checks its fields against the shared
// request schema first. Add note keeps one Idempotency-Key per attempt. `complaint` is a ComplaintView: its `version` goes back with each step.
import { useState } from "react";
import { NativeSelect, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { COMPLAINT_LIMITS, COMPLAINT_OUTCOMES, REPLY_DUE_MAX_DAYS, REPLY_METHODS, closeRequest, dueDateRequest, noteRequest, reassignRequest, replyRequest, withdrawRequest } from "@his/shared/contracts/complaints";
import { addDays } from "@his/shared/dates";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { useAddNote, useChangeDueDate, useClose, useComplaintLookups, useReassign, useReply, useWithdraw } from "./complaints.queries.js";
import { complaintRefusalText, outcomeWords, replyMethodWords } from "./words.js";

const firstProblem = (parsed) => (parsed.success ? null : parsed.error.issues[0]?.message ?? "Check the form");
const L = COMPLAINT_LIMITS;

/** Closing, the error line and the attempt's key for one dialog. `submit(parsed, creating)` sends the checked body. */
function useStep({ mutation, onClose }) {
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
      onSuccess: () => {
        attempt.renew();
        mutation.reset();
        onClose();
      },
    });
  };
  const error = problem ?? (mutation.isError ? complaintRefusalText(mutation.error) : null);
  return { close, submit, error, pending: mutation.isPending };
}

const Words = ({ label, value, onChange, disabled, max, name, description }) => (
  <Textarea label={label} description={description} name={name} withAsterisk autosize minRows={3} maxLength={max} value={value} onChange={(e) => onChange(e.currentTarget.value)} disabled={disabled} />
);

/** Reply (OPEN -> REPLIED): how the patient was told, or that they could not be reached, and what was said. */
export function ReplyDialog({ complaint, onClose }) {
  const mutation = useReply(complaint.id);
  const d = useStep({ mutation, onClose });
  const [method, setMethod] = useState("");
  const [text, setText] = useState("");
  return (
    <ConfirmDialog opened title="Reply to the complaint" confirmLabel="Save reply" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(replyRequest.safeParse({ version: complaint.version, method, text: text.trim() }))}>
      <Stack gap="sm">
        <Text size="sm">
          {complaint.number}: write down how the reply was given. {complaint.wantsContact ? "The patient asked to be contacted." : "The patient did not ask to be contacted."}
        </Text>
        <NativeSelect label="How you replied" name="method" withAsterisk data={[{ value: "", label: "Choose how you replied" }, ...REPLY_METHODS.map((m) => ({ value: m, label: replyMethodWords(m) }))]} value={method} onChange={(e) => setMethod(e.currentTarget.value)} disabled={d.pending} />
        <Words label="Reply" name="text" value={text} onChange={setText} max={L.replyMax} disabled={d.pending} description={`What was said or sent, at least ${L.replyMin} characters.`} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Close (REPLIED -> CLOSED, or OPEN -> CLOSED when the patient did not want contact): the outcome and a closing note. */
export function CloseDialog({ complaint, onClose }) {
  const mutation = useClose(complaint.id);
  const d = useStep({ mutation, onClose });
  const [outcome, setOutcome] = useState("");
  const [note, setNote] = useState("");
  return (
    <ConfirmDialog opened title="Close the complaint" confirmLabel="Close complaint" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(closeRequest.safeParse({ version: complaint.version, outcome, note: note.trim() }))}>
      <Stack gap="sm">
        <Text size="sm">{complaint.number}: a closed complaint cannot be changed.</Text>
        <NativeSelect label="Outcome" name="outcome" withAsterisk data={[{ value: "", label: "Choose the outcome" }, ...COMPLAINT_OUTCOMES.map((o) => ({ value: o, label: outcomeWords(o) }))]} value={outcome} onChange={(e) => setOutcome(e.currentTarget.value)} disabled={d.pending} />
        <Words label="Closing note" name="note" value={note} onChange={setNote} max={L.closeNoteMax} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Reassign (OPEN): move to another department, with a reason. The old head's alert is cancelled and the new department's head is told. */
export function ReassignDialog({ complaint, onClose }) {
  const mutation = useReassign(complaint.id);
  const d = useStep({ mutation, onClose });
  const lookups = useComplaintLookups();
  const [departmentId, setDepartmentId] = useState("");
  const [reason, setReason] = useState("");
  const options = (lookups.data?.departments ?? []).filter((x) => x.id !== complaint.department.id);
  return (
    <ConfirmDialog opened title="Move to another department" confirmLabel="Move complaint" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(reassignRequest.safeParse({ version: complaint.version, departmentId, reason: reason.trim() }))}>
      <Stack gap="sm">
        <Text size="sm">Now with {complaint.department.name}. The head of the new department is told.</Text>
        <NativeSelect label="New department" name="departmentId" withAsterisk data={[{ value: "", label: "Choose the department" }, ...options.map((x) => ({ value: x.id, label: x.name }))]} value={departmentId} onChange={(e) => setDepartmentId(e.currentTarget.value)} disabled={d.pending} />
        <Words label="Reason" name="reason" value={reason} onChange={setReason} max={L.reasonMax} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Change the reply due date (OPEN): not before it was received and at most 30 days after, with a reason. */
export function DueDateDialog({ complaint, onClose }) {
  const mutation = useChangeDueDate(complaint.id);
  const d = useStep({ mutation, onClose });
  const [dueOn, setDueOn] = useState(complaint.replyDueOn);
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog opened title="Change the reply due date" confirmLabel="Change due date" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(dueDateRequest.safeParse({ version: complaint.version, replyDueOn: dueOn, reason: reason.trim() }))}>
      <Stack gap="sm">
        <TextInput
          type="date"
          label="Reply due"
          description={`Any date from the day it was received (${formatDay(complaint.receivedOn)}) to ${REPLY_DUE_MAX_DAYS} days after (${formatDay(addDays(complaint.receivedOn, REPLY_DUE_MAX_DAYS))}).`}
          name="replyDueOn"
          withAsterisk
          min={complaint.receivedOn}
          max={addDays(complaint.receivedOn, REPLY_DUE_MAX_DAYS)}
          value={dueOn}
          onChange={(e) => setDueOn(e.currentTarget.value)}
          disabled={d.pending}
        />
        <Words label="Reason" name="reason" value={reason} onChange={setReason} max={L.reasonMax} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Withdraw (OPEN or REPLIED), with a reason: the complaint was made in error or by mistake. */
export function WithdrawDialog({ complaint, onClose }) {
  const mutation = useWithdraw(complaint.id);
  const d = useStep({ mutation, onClose });
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog opened title="Withdraw the complaint" confirmLabel="Withdraw complaint" tone="danger" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(withdrawRequest.safeParse({ version: complaint.version, reason: reason.trim() }))}>
      <Stack gap="sm">
        <Text size="sm">{complaint.number}: a withdrawn complaint cannot be changed.</Text>
        <Words label="Reason" name="reason" value={reason} onChange={setReason} max={L.reasonMax} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Add a note (OPEN or REPLIED). One Idempotency-Key per attempt. */
export function NoteDialog({ complaint, onClose }) {
  const mutation = useAddNote(complaint.id);
  const d = useStep({ mutation, onClose });
  const [note, setNote] = useState("");
  return (
    <ConfirmDialog opened title="Add a note" confirmLabel="Add note" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(noteRequest.safeParse({ note: note.trim() }), true)}>
      <Words label="Note" name="note" value={note} onChange={setNote} max={L.noteMax} disabled={d.pending} description="Notes are on the complaint's timeline, with your name." />
    </ConfirmDialog>
  );
}
