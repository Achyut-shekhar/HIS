// The nurse's dose dialogs on the Medicines tab (slice 20, Inpatient care 5): Give (the wristband scan, then the label
// scan, from a keyboard-wedge scanner or typed), Hold, Refused, Close missed dose and Entered in error.
//
// The screen never decides a match: the server compares the codes with the patient and the order and says "Wrong patient"
// or "This medicine is not for this order" (never overridable), asks for a timing reason when the dose is outside its
// window, and refuses a label with no units left. This file only shows those words and lets the nurse answer them. A
// scan can be replaced by one of three reasons and a note; the wrong patient or medicine cannot. No price is shown.
import { useRef, useState } from "react";
import { Alert, NativeSelect, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { PROBLEM } from "@his/shared/problems";
import { fieldErrors } from "../../../shared/errors.js";
import {
  HELD_REASONS,
  HELD_REASON_LABELS,
  MED_NOTE_MAX,
  SCAN_OVERRIDE_LABELS,
  SCAN_OVERRIDE_REASONS,
  TIMING_REASON_LABELS,
  TIMING_REASONS,
  administerMedicationRequest,
  medicationEnteredInErrorRequest,
} from "@his/shared/contracts/medication";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { formatInstant, formatTime } from "../../../shared/when.js";
import { drugTitle } from "../../opd/index.js";
import { useAttemptKey } from "../attempt.js";
import { hospitalLocalNow, localToInstant } from "../times.js";
import { medicationRefusalText } from "../words.js";
import { useAdministerMedication, useMedicationEnteredInError } from "./medication-charting.queries.js";
import { medDoseWords } from "./medication-words.js";

const issuesByField = (error) => {
  const out = {};
  for (const i of error.issues) out[String(i.path[0] ?? "form")] ??= i.message;
  return out;
};
const whatDose = (order, slot) => `${drugTitle(order.item)}, ${medDoseWords(order.dose, order.doseUnit)}${slot ? ` at ${formatTime(slot.scheduledFor)}` : " (when needed)"}`;

/** The dose dialogs share one send: parse with the shared schema, send with the attempt's key, close on success. */
function useCharting(order, onClose) {
  const send = useAdministerMedication(order.id);
  const attempt = useAttemptKey();
  const [localErrors, setErrors] = useState({});
  // A 422 with a field (for example a bad Given at) shows on that field as well as in the dialog.
  const errors = { ...fieldErrors(send.error?.code === PROBLEM.VALIDATION_FAILED ? send.error : null), ...localErrors };
  function submit(raw, { onRefused } = {}) {
    send.reset();
    const parsed = administerMedicationRequest.safeParse(raw);
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error));
      return;
    }
    setErrors({});
    send.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          onClose();
        },
        onError: (err) => onRefused?.(err),
      },
    );
  }
  return { send, errors, submit };
}

const close = (send, onClose) => () => {
  if (!send.isPending) onClose();
};

export function GiveDialog({ order, slot, onClose }) {
  const { send, errors, submit } = useCharting(order, onClose);
  const [wristband, setWristband] = useState("");
  const [label, setLabel] = useState("");
  const [noScan, setNoScan] = useState("");
  const [scanNote, setScanNote] = useState("");
  const [timing, setTiming] = useState(null); // null until the server asks for one
  const [timingNote, setTimingNote] = useState("");
  const [givenAt, setGivenAt] = useState("");
  const labelRef = useRef(null);
  const scannerOff = noScan !== "";

  function confirm() {
    const administeredAt = givenAt ? localToInstant(givenAt) : null;
    submit(
      {
        outcome: "GIVEN",
        scheduledFor: slot?.scheduledFor ?? null,
        administeredAt: administeredAt || null,
        wristbandCode: scannerOff ? null : wristband.trim() || null,
        labelCode: scannerOff ? null : label.trim() || null,
        scanOverrideReason: scannerOff ? noScan : null,
        scanOverrideNote: scannerOff ? scanNote.trim() || null : null,
        timingReason: timing || null,
        timingNote: timing ? timingNote.trim() || null : null,
      },
      {
        onRefused: (err) => {
          if (err.code === PROBLEM.WRONG_TIME) setTiming((t) => t ?? (err.reason === "LATE" ? "GIVEN_LATE" : "GIVEN_EARLY"));
          if (err.code === PROBLEM.WRONG_PATIENT || err.code === PROBLEM.WRONG_MEDICINE) {
            // Never overridable: scan again from the start.
            setWristband("");
            setLabel("");
          }
        },
      },
    );
  }

  const blocked = send.isError && (send.error.code === PROBLEM.WRONG_PATIENT || send.error.code === PROBLEM.WRONG_MEDICINE);
  return (
    <ConfirmDialog
      opened
      title="Give this dose"
      confirmLabel="Chart as given"
      pending={send.isPending}
      error={send.isError ? medicationRefusalText(send.error) : null}
      onConfirm={confirm}
      onCancel={close(send, onClose)}
    >
      <Stack gap="sm">
        <Text size="sm" fw={600}>
          {whatDose(order, slot)}
        </Text>
        {order.frequency === "SOS" && (
          <Text size="sm">When needed: {order.indication}, at least {order.minIntervalHours} h apart.</Text>
        )}
        {order.instructions && <Text size="sm">Instructions: {order.instructions}</Text>}
        {!scannerOff && (
          <>
            <TextInput
              label="Scan the wristband"
              description="Scan the patient's wristband, or type the number on it, then press Enter."
              withAsterisk
              autoComplete="off"
              data-autofocus
              value={wristband}
              error={errors.wristbandCode}
              disabled={send.isPending}
              onChange={(e) => setWristband(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  labelRef.current?.focus();
                }
              }}
            />
            <TextInput
              ref={labelRef}
              label="Scan the medicine label"
              description="Scan the label on the medicine, or type its code, then press Enter."
              withAsterisk
              autoComplete="off"
              value={label}
              error={errors.labelCode}
              disabled={send.isPending}
              onChange={(e) => setLabel(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  confirm();
                }
              }}
            />
          </>
        )}
        <NativeSelect
          label="Cannot scan?"
          data={[{ value: "", label: "Scanning works" }, ...SCAN_OVERRIDE_REASONS.map((r) => ({ value: r, label: SCAN_OVERRIDE_LABELS[r] }))]}
          value={noScan}
          error={errors.scanOverrideReason}
          disabled={send.isPending}
          onChange={(e) => setNoScan(e.currentTarget.value)}
        />
        {scannerOff && (
          <Textarea
            label="How was the patient and the medicine checked?"
            withAsterisk
            autosize
            minRows={2}
            maxLength={MED_NOTE_MAX}
            value={scanNote}
            error={errors.scanOverrideNote}
            disabled={send.isPending}
            onChange={(e) => setScanNote(e.currentTarget.value)}
          />
        )}
        {blocked && (
          <Text size="xs" c="dimmed">
            This cannot be overridden. Scan again, or ask the pharmacy.
          </Text>
        )}
        {timing !== null && (
          <>
            <Alert color="orange" role="status">
              This dose is outside its time. Choose Given early or Given late and add a note.
            </Alert>
            <NativeSelect
              label="Timing"
              data={TIMING_REASONS.map((r) => ({ value: r, label: TIMING_REASON_LABELS[r] }))}
              value={timing}
              error={errors.timingReason}
              disabled={send.isPending}
              onChange={(e) => setTiming(e.currentTarget.value)}
            />
            <Textarea
              label="Timing note"
              withAsterisk
              autosize
              minRows={2}
              maxLength={MED_NOTE_MAX}
              value={timingNote}
              error={errors.timingNote}
              disabled={send.isPending}
              onChange={(e) => setTimingNote(e.currentTarget.value)}
            />
          </>
        )}
        <TextInput
          type="datetime-local"
          label="Given at"
          description={`Leave empty for now. Up to 2 hours ago (hospital time, now ${hospitalLocalNow().slice(11)}). A later entry is marked as a late entry.`}
          value={givenAt}
          error={errors.administeredAt}
          disabled={send.isPending}
          onChange={(e) => setGivenAt(e.currentTarget.value)}
        />
      </Stack>
    </ConfirmDialog>
  );
}

export function HoldDialog({ order, slot, onClose }) {
  const { send, errors, submit } = useCharting(order, onClose);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  return (
    <ConfirmDialog
      opened
      title="Hold this dose"
      confirmLabel="Chart as held"
      pending={send.isPending}
      error={send.isError ? medicationRefusalText(send.error) : null}
      onConfirm={() => submit({ outcome: "HELD", scheduledFor: slot.scheduledFor, heldReason: reason || undefined, note: note.trim() || null })}
      onCancel={close(send, onClose)}
    >
      <Stack gap="sm">
        <Text size="sm" fw={600}>
          {whatDose(order, slot)}
        </Text>
        <NativeSelect
          label="Why is it held?"
          withAsterisk
          data={[{ value: "", label: "Choose a reason" }, ...HELD_REASONS.map((r) => ({ value: r, label: HELD_REASON_LABELS[r] }))]}
          value={reason}
          error={errors.heldReason}
          disabled={send.isPending}
          onChange={(e) => setReason(e.currentTarget.value)}
        />
        <Textarea label="Note" withAsterisk={reason === "OTHER"} autosize minRows={2} maxLength={MED_NOTE_MAX} value={note} error={errors.note} disabled={send.isPending} onChange={(e) => setNote(e.currentTarget.value)} />
      </Stack>
    </ConfirmDialog>
  );
}

export function RefusedDialog({ order, slot, onClose }) {
  const { send, errors, submit } = useCharting(order, onClose);
  const [note, setNote] = useState("");
  return (
    <ConfirmDialog
      opened
      title="Patient refused this dose"
      confirmLabel="Chart as refused"
      pending={send.isPending}
      error={send.isError ? medicationRefusalText(send.error) : null}
      onConfirm={() => submit({ outcome: "REFUSED", scheduledFor: slot.scheduledFor, note: note.trim() || undefined })}
      onCancel={close(send, onClose)}
    >
      <Stack gap="sm">
        <Text size="sm" fw={600}>
          {whatDose(order, slot)}
        </Text>
        <Textarea label="What did the patient say or do?" withAsterisk autosize minRows={2} maxLength={MED_NOTE_MAX} value={note} error={errors.note} disabled={send.isPending} onChange={(e) => setNote(e.currentTarget.value)} />
      </Stack>
    </ConfirmDialog>
  );
}

export function CloseMissedDialog({ order, slot, onClose }) {
  const { send, errors, submit } = useCharting(order, onClose);
  const [note, setNote] = useState("");
  return (
    <ConfirmDialog
      opened
      title="Close this missed dose"
      confirmLabel="Close missed dose"
      pending={send.isPending}
      error={send.isError ? medicationRefusalText(send.error) : null}
      onConfirm={() => submit({ outcome: "MISSED", scheduledFor: slot.scheduledFor, note: note.trim() || undefined })}
      onCancel={close(send, onClose)}
    >
      <Stack gap="sm">
        <Text size="sm" fw={600}>
          {whatDose(order, slot)}
        </Text>
        <Text size="sm">The dose was not given. Closing it records why; nothing is given now.</Text>
        <Textarea
          label="Why was it not given?"
          description="For example: Patient in theatre"
          withAsterisk
          autosize
          minRows={2}
          maxLength={MED_NOTE_MAX}
          value={note}
          error={errors.note}
          disabled={send.isPending}
          onChange={(e) => setNote(e.currentTarget.value)}
        />
      </Stack>
    </ConfirmDialog>
  );
}

/** Entered in error on a charted dose: it no longer counts (the tab shows only live records); a given dose does not put units back. */
export function MedicationInErrorDialog({ record, what, onClose }) {
  const mark = useMedicationEnteredInError(record.id);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);
  function confirm() {
    mark.reset();
    const parsed = medicationEnteredInErrorRequest.safeParse({ version: record.version, reason: reason.trim() });
    if (!parsed.success) {
      setProblem("Say why it was entered in error (at least 3 characters)");
      return;
    }
    setProblem(null);
    mark.mutate(parsed.data, { onSuccess: onClose });
  }
  return (
    <ConfirmDialog
      opened
      title="Mark as entered in error?"
      confirmLabel="Mark as entered in error"
      cancelLabel="Keep the entry"
      tone="danger"
      pending={mark.isPending}
      error={mark.isError ? medicationRefusalText(mark.error) : null}
      onConfirm={confirm}
      onCancel={close(mark, onClose)}
    >
      <Stack gap="sm">
        <Text size="sm">
          {what} charted {formatInstant(record.recordedAt)} stays on the chart struck through, marked as entered in error, and no longer counts, so the dose goes back to waiting. A dose marked given in error does not put the units back on the label.
        </Text>
        <Textarea label="Why was it entered in error?" withAsterisk autosize minRows={2} maxLength={MED_NOTE_MAX} value={reason} error={problem} disabled={mark.isPending} onChange={(e) => setReason(e.currentTarget.value)} />
      </Stack>
    </ConfirmDialog>
  );
}
