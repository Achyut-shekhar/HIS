// The buttons of one request and the dialog behind each (slice 32, E2): Assign, Assign to someone else, Start work, Waiting for parts / Parts received, Work
// done, Sign off, Close without sign-off, Cancel the request. Each shows only when the server's youCan flag for it is true (the server decides by state, role and
// the separation rules); the server checks again. A change answers the whole request, which the page shows at once.
import { useState } from "react";
import { Button, Group, NativeSelect, Radio, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { PRIORITIES, assignRequest, cancelRequest, closeWithoutSignOffRequest, reassignRequest, signOffRequest, waitingPartsRequest, workDoneRequest } from "@his/shared/contracts/facilities";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { assigneeRefusalWords, facilitiesRefusalText, priorityWords, signOffOutcomeWords } from "../words.js";
import { PROBLEM } from "@his/shared/problems";
import { formatInstant } from "./parts.jsx";
import { useAssign, useCancel, useCloseWithoutSignOff, useLookups, useReassign, useSignOff, useStart, useWaitingParts, useWorkDone } from "./requests.queries.js";

const text = (v) => v.trim();

/** The dialog of one action: kind is one of assign, reassign, waiting, parts-received, done, sign-off, close, cancel. */
function ActionDialog({ kind, request, onClose }) {
  const lookups = useLookups();
  const mutations = {
    assign: useAssign(),
    reassign: useReassign(),
    waiting: useWaitingParts(),
    "parts-received": useWaitingParts(),
    done: useWorkDone(),
    "sign-off": useSignOff(),
    close: useCloseWithoutSignOff(),
    cancel: useCancel(),
  };
  const mutation = mutations[kind];
  // An assign refusal names its cause (the raiser, not a technician, not a biomedical engineer, not active): say which one.
  const refusal = (err) => (err?.code === PROBLEM.ASSIGNEE_NOT_ALLOWED && err.reason ? assigneeRefusalWords(err.reason) : facilitiesRefusalText(err));
  const biomedical = request.category === "BIOMEDICAL";
  const people = (lookups.data?.technicians ?? []).filter((t) => (!biomedical || t.biomedical) && t.id !== request.raisedBy.id && t.id !== request.assignee?.id);
  const [assigneeId, setAssigneeId] = useState("");
  const [priority, setPriority] = useState(request.priority);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [actionTaken, setActionTaken] = useState("");
  const [partsNote, setPartsNote] = useState("");
  const [outcome, setOutcome] = useState("FIXED");
  const [problem, setProblem] = useState(null);

  const TITLES = {
    assign: "Assign the request",
    reassign: "Assign to someone else",
    waiting: "Waiting for parts",
    "parts-received": "Parts received",
    done: "Work done",
    "sign-off": "Sign off the work",
    close: "Close without sign-off",
    cancel: "Cancel the request",
  };
  const CONFIRM = { assign: "Assign", reassign: "Assign to this person", waiting: "Mark waiting for parts", "parts-received": "Mark parts received", done: "Mark work done", "sign-off": "Sign off", close: "Close the request", cancel: "Cancel the request" };

  function bodyOf() {
    switch (kind) {
      case "assign":
        return assignRequest.safeParse({ assigneeId, priority, note: text(note) || null });
      case "reassign":
        return reassignRequest.safeParse({ assigneeId, priority, reason: text(reason) });
      case "waiting":
        return waitingPartsRequest.safeParse({ waiting: true, note: text(note) || null });
      case "parts-received":
        return waitingPartsRequest.safeParse({ waiting: false, note: text(note) || null });
      case "done":
        return workDoneRequest.safeParse({ actionTaken: text(actionTaken), partsNote: text(partsNote) || null });
      case "sign-off":
        return signOffRequest.safeParse({ outcome, reason: text(reason) || null });
      case "close":
        return closeWithoutSignOffRequest.safeParse({ note: text(note) });
      default:
        return cancelRequest.safeParse({ reason: text(reason) });
    }
  }

  function confirm() {
    mutation.reset();
    const parsed = bodyOf();
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Check the form");
      return;
    }
    setProblem(null);
    mutation.mutate({ id: request.id, body: parsed.data }, { onSuccess: onClose });
  }

  const picker = (
    <>
      <NativeSelect
        label="Technician"
        withAsterisk
        data={[{ value: "", label: "Choose the technician" }, ...people.map((t) => ({ value: t.id, label: `${t.fullName} (${t.employeeNo})` }))]}
        value={assigneeId}
        onChange={(e) => setAssigneeId(e.currentTarget.value)}
      />
      <NativeSelect label="Priority" data={PRIORITIES.map((p) => ({ value: p, label: priorityWords(p) }))} value={priority} onChange={(e) => setPriority(e.currentTarget.value)} />
    </>
  );
  const reasonField = (label = "Reason") => <TextInput label={label} withAsterisk value={reason} onChange={(e) => setReason(e.currentTarget.value)} maxLength={500} />;
  const noteField = (label, required = false) => <TextInput label={label} withAsterisk={required} value={note} onChange={(e) => setNote(e.currentTarget.value)} maxLength={500} />;

  return (
    <ConfirmDialog
      opened
      title={TITLES[kind]}
      confirmLabel={CONFIRM[kind]}
      tone={kind === "cancel" ? "danger" : "normal"}
      cancelLabel={kind === "cancel" ? "Keep the request" : "Cancel"}
      pending={mutation.isPending}
      error={problem ?? (mutation.isError ? refusal(mutation.error) : null)}
      onConfirm={confirm}
      onCancel={() => !mutation.isPending && onClose()}
    >
      <Stack gap="sm">
        {kind === "assign" && (
          <>
            {picker}
            {noteField("Note (optional)")}
          </>
        )}
        {kind === "reassign" && (
          <>
            {picker}
            {reasonField("Why it moves to someone else")}
          </>
        )}
        {kind === "waiting" && noteField("What are you waiting for", true)}
        {kind === "parts-received" && <Text size="sm">The parts have come. Work continues; the time limit never stopped.</Text>}
        {kind === "done" && (
          <>
            <Textarea label="Action taken" withAsterisk autosize minRows={2} value={actionTaken} onChange={(e) => setActionTaken(e.currentTarget.value)} maxLength={1000} />
            <TextInput label="Parts used (optional)" description="A note only. Do not write amounts." value={partsNote} onChange={(e) => setPartsNote(e.currentTarget.value)} maxLength={500} />
          </>
        )}
        {kind === "sign-off" && (
          <>
            <Radio.Group label="Is it fixed?" value={outcome} onChange={setOutcome}>
              <Group mt="xs">
                <Radio value="FIXED" label={signOffOutcomeWords("FIXED")} />
                <Radio value="NOT_FIXED" label={signOffOutcomeWords("NOT_FIXED")} />
              </Group>
            </Radio.Group>
            {outcome === "NOT_FIXED" && (
              <>
                <Text size="sm">It goes back to the same technician.</Text>
                {reasonField("Why it is not fixed")}
              </>
            )}
          </>
        )}
        {kind === "close" && (
          <>
            <Text size="sm">Nobody signed this work off. The request is closed and marked so in the lists.</Text>
            {noteField("Note", true)}
          </>
        )}
        {kind === "cancel" && reasonField("Why the request is cancelled")}
      </Stack>
    </ConfirmDialog>
  );
}

export function RequestActions({ request }) {
  const [dialog, setDialog] = useState(null);
  const start = useStart();
  const can = request.youCan;
  const open = (kind) => () => setDialog(kind);
  return (
    <Stack gap="xs">
      <Group gap="xs">
        {can.assign && <Button onClick={open("assign")}>Assign</Button>}
        {can.reassign && (
          <Button variant="default" onClick={open("reassign")}>
            Assign to someone else
          </Button>
        )}
        {can.start && (
          <Button loading={start.isPending} onClick={() => start.mutate({ id: request.id, body: {} })}>
            Start work
          </Button>
        )}
        {can.waitingParts && (
          <Button variant="default" onClick={open(request.waitingForParts ? "parts-received" : "waiting")}>
            {request.waitingForParts ? "Parts received" : "Waiting for parts"}
          </Button>
        )}
        {can.workDone && <Button onClick={open("done")}>Work done</Button>}
        {can.signOff && <Button onClick={open("sign-off")}>Sign off</Button>}
        {can.closeWithoutSignOff && (
          <Button variant="default" onClick={open("close")}>
            Close without sign-off
          </Button>
        )}
        {can.cancel && (
          <Button variant="default" color="red" onClick={open("cancel")}>
            Cancel the request
          </Button>
        )}
      </Group>
      {request.state === "DONE" && request.closeWithoutSignOffOpensAt && !can.closeWithoutSignOff && (
        <Text size="xs" c="dimmed">
          It can be closed without sign-off from {formatInstant(request.closeWithoutSignOffOpensAt)}.
        </Text>
      )}
      {start.isError && (
        <Text size="sm" c="red" role="alert">
          {facilitiesRefusalText(start.error)}
        </Text>
      )}
      {dialog && <ActionDialog key={dialog} kind={dialog} request={request} onClose={() => setDialog(null)} />}
    </Stack>
  );
}
