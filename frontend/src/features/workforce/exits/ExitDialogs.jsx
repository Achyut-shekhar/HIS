// The dialogs of an exit (slice 31, exits builder): Record exit, Change last working day, Withdraw exit, End access now, Reopen and Clear an item. Each is
// checked with the shared contract as typed, then sent; a refusal is said in plain words in the dialog. One opening of Record exit is one attempt with one
// Idempotency-Key. Recording and End access now need a fresh password (the re-authentication dialog asks and the same request is sent again).
import { useState } from "react";
import { Modal, NativeSelect, Stack, Text, Textarea, TextInput, Title, Alert, Button, Group } from "@mantine/core";
import {
  changeLastWorkingDateRequest,
  clearItemRequest,
  endAccessRequest,
  recordExitRequest,
  reopenItemRequest,
  withdrawExitRequest,
} from "@his/shared/contracts/hr-lifecycle";
import { CLEARANCE_OUTCOMES, EXIT_KINDS, EXIT_NOTE_MAX, lastWorkingDateProblem } from "@his/shared/exit-rules";
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { fieldErrors } from "../../../shared/errors.js";
import { clearanceItemWords, clearanceOutcomeWords, exitKindWords, workforceRefusalText } from "../words.js";
import { useChangeLastWorkingDate, useClearItem, useEndAccess, useRecordExit, useReopenItem, useWithdrawExit } from "./exits.queries.js";

const issues = (parsed) => {
  const found = {};
  if (!parsed.success) for (const i of parsed.error.issues) found[i.path[0] ?? "form"] ??= i.message;
  return found;
};

/** The server's field errors and the form's own, and the one line for a refusal that has no field. */
function shownErrors(err, own) {
  const serverFields = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err) : {};
  return { shown: { ...serverFields, ...own }, line: err && Object.keys(serverFields).length === 0 ? workforceRefusalText(err) : null };
}

const DATE_WORDS = "YYYY-MM-DD";

// ---- Record exit
export function RecordExitDialog({ staff, opened, onClose }) {
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      closeOnClickOutside={false}
      size="lg"
      title={
        <Title order={4} component="span">
          Record exit
        </Title>
      }
    >
      {opened && <RecordExitForm staff={staff} onCancel={onClose} onDone={onClose} />}
    </Modal>
  );
}

const KIND_OPTIONS = [{ value: "", label: "Choose the kind of exit" }, ...EXIT_KINDS.map((k) => ({ value: k, label: exitKindWords(k) }))];

function RecordExitForm({ staff, onCancel, onDone }) {
  const record = useRecordExit();
  const [idempotencyKey] = useState(() => crypto.randomUUID()); // one opening, one attempt, one key
  const today = hospitalDate();
  const [values, setValues] = useState({ kind: "", noticeGivenOn: today, lastWorkingDate: "", note: "" });
  const [errors, setErrors] = useState({});
  const pending = record.isPending;
  const set = (field) => (e) => {
    const { value } = e.currentTarget;
    setValues((v) => ({ ...v, [field]: value }));
  };

  function submit(event) {
    event.preventDefault();
    record.reset();
    const parsed = recordExitRequest.safeParse({
      staffId: staff.id,
      kind: values.kind,
      noticeGivenOn: values.noticeGivenOn,
      lastWorkingDate: values.lastWorkingDate,
      note: values.note.trim() === "" ? null : values.note,
    });
    const found = issues(parsed);
    if (parsed.success) {
      const problem = lastWorkingDateProblem(values.lastWorkingDate, values.noticeGivenOn, today);
      if (problem) found.lastWorkingDate = problem === "BEFORE_NOTICE" ? "The last working day is before the notice date" : "The last working day must be today or later";
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    record.mutate({ body: parsed.data, idempotencyKey }, { onSuccess: onDone });
  }

  const { shown, line } = shownErrors(record.error, errors);
  return (
    <form onSubmit={submit} noValidate aria-label="Record exit">
      <Stack>
        <Text size="sm">
          For <strong>{staff.fullName}</strong>. The person keeps their login until 00:00 on the day after the last working day, when it stops working. You will
          be asked for your password.
        </Text>
        {line && (
          <Alert color="red" role="alert">
            {line}
          </Alert>
        )}
        <NativeSelect label="Kind of exit" name="kind" withAsterisk data={KIND_OPTIONS} value={values.kind} error={shown.kind} disabled={pending} onChange={set("kind")} />
        <Group grow align="flex-start">
          <TextInput label="Notice given on" name="noticeGivenOn" type="date" placeholder={DATE_WORDS} withAsterisk value={values.noticeGivenOn} error={shown.noticeGivenOn} disabled={pending} onChange={set("noticeGivenOn")} />
          <TextInput label="Last working day" name="lastWorkingDate" type="date" placeholder={DATE_WORDS} withAsterisk value={values.lastWorkingDate} error={shown.lastWorkingDate} disabled={pending} onChange={set("lastWorkingDate")} />
        </Group>
        <Textarea
          label="Note (optional)"
          description="Private: only people who manage exits can read it"
          name="note"
          autosize
          minRows={2}
          maxLength={EXIT_NOTE_MAX}
          value={values.note}
          error={shown.note}
          disabled={pending}
          onChange={set("note")}
        />
        <Group justify="space-between">
          <Button variant="subtle" color="gray" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" loading={pending}>
            Record exit
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

// ---- A dialog with a reason (and maybe a date)
function ReasonDialog({ opened, title, confirmLabel, tone, intro, mutation, send, parse, onClose, withDate = null, reasonLabel = "Reason" }) {
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(withDate?.initial ?? "");
  const [errors, setErrors] = useState({});

  function close() {
    if (mutation.isPending) return;
    mutation.reset();
    setReason("");
    setErrors({});
    onClose();
  }
  function confirm() {
    mutation.reset();
    const parsed = parse({ reason, date });
    const found = issues(parsed);
    if (parsed.success && withDate) {
      const problem = lastWorkingDateProblem(date, withDate.notice, hospitalDate());
      if (problem) found.lastWorkingDate = problem === "BEFORE_NOTICE" ? "The last working day is before the notice date" : "The last working day must be today or later";
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    send(parsed.data, {
      onSuccess: () => {
        setReason("");
        setErrors({});
        onClose();
      },
    });
  }
  const { shown, line } = shownErrors(mutation.error, errors);
  return (
    <ConfirmDialog opened={opened} title={title} confirmLabel={confirmLabel} tone={tone} pending={mutation.isPending} error={line} onConfirm={confirm} onCancel={close}>
      {opened && (
        <Stack gap="sm">
          <Text size="sm">{intro}</Text>
          {withDate && (
            <TextInput
              label="New last working day"
              name="lastWorkingDate"
              type="date"
              placeholder={DATE_WORDS}
              withAsterisk
              value={date}
              error={shown.lastWorkingDate}
              disabled={mutation.isPending}
              onChange={(e) => setDate(e.currentTarget.value)}
            />
          )}
          <Textarea label={reasonLabel} name="reason" withAsterisk autosize minRows={2} maxLength={300} value={reason} error={shown.reason} disabled={mutation.isPending} onChange={(e) => setReason(e.currentTarget.value)} />
        </Stack>
      )}
    </ConfirmDialog>
  );
}

/** exit: the Exit record (id, version, staff). */
export function ChangeDateDialog({ exit, opened, onClose }) {
  const change = useChangeLastWorkingDate();
  return (
    <ReasonDialog
      opened={opened}
      title="Change the last working day"
      confirmLabel="Change last working day"
      intro={`${exit.staff.fullName}'s login will stop working at 00:00 on the day after the new last working day.`}
      mutation={change}
      withDate={{ initial: exit.lastWorkingDate, notice: exit.noticeGivenOn }}
      parse={({ reason, date }) => changeLastWorkingDateRequest.safeParse({ version: exit.version, lastWorkingDate: date, reason })}
      send={(body, opts) => change.mutate({ id: exit.id, body }, opts)}
      onClose={onClose}
    />
  );
}

export function WithdrawDialog({ exit, opened, onClose }) {
  const withdraw = useWithdrawExit();
  return (
    <ReasonDialog
      opened={opened}
      title="Withdraw this exit?"
      confirmLabel="Withdraw exit"
      intro={`${exit.staff.fullName} stays on the staff. The exit is closed as withdrawn and their access end is cancelled.`}
      mutation={withdraw}
      parse={({ reason }) => withdrawExitRequest.safeParse({ version: exit.version, reason })}
      send={(body, opts) => withdraw.mutate({ id: exit.id, body }, opts)}
      onClose={onClose}
    />
  );
}

export function EndAccessDialog({ exit, opened, onClose }) {
  const end = useEndAccess();
  return (
    <ReasonDialog
      opened={opened}
      title="End access now?"
      confirmLabel="End access now"
      tone="danger"
      intro={`${exit.staff.fullName} is logged out at once and cannot log in again. This cannot be undone. You will be asked for your password.`}
      mutation={end}
      parse={({ reason }) => endAccessRequest.safeParse({ version: exit.version, reason })}
      send={(body, opts) => end.mutate({ id: exit.id, body }, opts)}
      onClose={onClose}
    />
  );
}

/** item: a clearance item of the exit (id, item). */
export function ReopenDialog({ exit, item, onClose }) {
  const reopen = useReopenItem();
  return (
    <ReasonDialog
      opened={Boolean(item)}
      title="Reopen this clearance item?"
      confirmLabel="Reopen item"
      intro={item ? `${clearanceItemWords(item.item)} of ${exit.staff.fullName} goes back to waiting.` : ""}
      mutation={reopen}
      parse={({ reason }) => reopenItemRequest.safeParse({ reason })}
      send={(body, opts) => reopen.mutate({ id: exit.id, itemId: item.id, body }, opts)}
      onClose={onClose}
    />
  );
}

// ---- Clear an item
const OUTCOME_OPTIONS = CLEARANCE_OUTCOMES.map((o) => ({ value: o, label: clearanceOutcomeWords(o) }));

/** target: { exitId, itemId, item, personName } or null (closed). */
export function ClearItemDialog({ target, onClose }) {
  const clear = useClearItem();
  const [outcome, setOutcome] = useState("CLEAR");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});

  function close() {
    if (clear.isPending) return;
    clear.reset();
    setOutcome("CLEAR");
    setNote("");
    setErrors({});
    onClose();
  }
  function confirm() {
    clear.reset();
    const parsed = clearItemRequest.safeParse({ outcome, note: note.trim() === "" ? null : note });
    const found = issues(parsed);
    setErrors(found);
    if (!parsed.success) return;
    clear.mutate(
      { id: target.exitId, itemId: target.itemId, body: parsed.data },
      {
        onSuccess: () => {
          setOutcome("CLEAR");
          setNote("");
          onClose();
        },
      },
    );
  }
  const { shown, line } = shownErrors(clear.error, errors);
  return (
    <ConfirmDialog opened={Boolean(target)} title="Clear this item" confirmLabel="Save" pending={clear.isPending} error={line} onConfirm={confirm} onCancel={close}>
      {target && (
        <Stack gap="sm">
          <Text size="sm">
            {clearanceItemWords(target.item)} for <strong>{target.personName}</strong>.
          </Text>
          <NativeSelect label="Outcome" name="outcome" data={OUTCOME_OPTIONS} value={outcome} error={shown.outcome} disabled={clear.isPending} onChange={(e) => setOutcome(e.currentTarget.value)} />
          <Textarea
            label={outcome === "DUES_NOTED" ? "What is due" : "Note (optional)"}
            description="Words only: do not write amounts"
            name="note"
            withAsterisk={outcome === "DUES_NOTED"}
            autosize
            minRows={2}
            maxLength={300}
            value={note}
            error={shown.note}
            disabled={clear.isPending}
            onChange={(e) => setNote(e.currentTarget.value)}
          />
        </Stack>
      )}
    </ConfirmDialog>
  );
}

