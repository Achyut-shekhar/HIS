// The upkeep dialogs: Record PM, Record calibration, Log breakdown, Back in service and Expected back. Each checks the form with the shared schema (the server
// decides the rest: dates not in the future, a breakdown at most 24 hours back, one open breakdown per asset) and sends one Idempotency-Key per attempt, the
// same on a Retry. Used by the asset page's cards and by the breakdown page. Times are hospital time.
import { useState } from "react";
import { Alert, NativeSelect, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { backInServiceRequest, logBreakdownRequest, recordCalibrationRequest, recordPmRequest, updateBreakdownRequest } from "@his/shared/contracts/facilities";
import { FAILED_CALIBRATION_REASON } from "@his/shared/facilities-rules";
import { hospitalDate } from "@his/shared/dates";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { hospitalLocalNow, localToInstant } from "../../inpatient/times.js";
import { facilitiesRefusalText } from "../words.js";
import { DoneByFields } from "./parts.jsx";
import { useBackInService, useLogBreakdown, useRecordCalibration, useRecordPm, useUpdateBreakdown } from "./upkeep.queries.js";

const IST_MS = 5.5 * 60 * 60 * 1000;
/** A datetime-local value (hospital time) for an instant; "" for none. */
const localOf = (iso) => (iso ? new Date(new Date(iso).getTime() + IST_MS).toISOString().slice(0, 16) : "");
/** The first message of a failed check, or null. */
const firstProblem = (parsed) => (parsed.success ? null : parsed.error.issues[0]?.message ?? "Check the form");
/** Empty text is none. */
const orNone = (text) => (text.trim() === "" ? null : text.trim());

/** Closing, the shared error line and the attempt's key for one dialog. `send(parsed)` is called with the checked body. */
function useDialog({ mutation, onClose, onDone }) {
  const attempt = useAttemptKey();
  const [problem, setProblem] = useState(null);
  const close = () => {
    if (mutation.isPending) return;
    mutation.reset();
    setProblem(null);
    onClose();
  };
  const submit = (parsed, variables) => {
    mutation.reset();
    const message = firstProblem(parsed);
    setProblem(message);
    if (message) return;
    mutation.mutate(variables(parsed.data, attempt), {
      onSuccess: (answer) => {
        attempt.renew();
        mutation.reset();
        onDone?.(answer);
      },
    });
  };
  const error = problem ?? (mutation.isError ? facilitiesRefusalText(mutation.error) : null);
  return { close, submit, error, pending: mutation.isPending };
}

const RESULTS_PM = [
  { value: "OK", label: "OK" },
  { value: "NEEDS_REPAIR", label: "Needs repair" },
];

/** asset: { id, code, name }. onDone(answer) is the { pm, asset } answer. */
export function RecordPmDialog({ opened, asset, onClose, onDone }) {
  const mutation = useRecordPm();
  const [doneOn, setDoneOn] = useState(() => hospitalDate());
  const [by, setBy] = useState({ doneByKind: "INTERNAL", doneByStaffId: null, vendorName: null });
  const [notes, setNotes] = useState("");
  const [result, setResult] = useState("OK");
  const d = useDialog({ mutation, onClose, onDone });
  return (
    <ConfirmDialog opened={opened} title="Record preventive maintenance" confirmLabel="Record PM" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(recordPmRequest.safeParse({ doneOn, ...by, notes: notes.trim(), result }), (body, attempt) => ({ assetId: asset.id, body, idempotencyKey: attempt.keyFor(body) }))}>
      <Stack gap="sm">
        <Text size="sm">
          {asset.code} {asset.name}. A maintenance done within the last 30 days can be recorded; never a future date.
        </Text>
        <TextInput type="date" label="Done on" name="doneOn" max={hospitalDate()} value={doneOn} onChange={(e) => setDoneOn(e.currentTarget.value)} disabled={d.pending} />
        <DoneByFields value={by} onChange={(patch) => setBy({ ...by, ...patch })} disabled={d.pending} />
        <Textarea label="Checklist notes" name="notes" autosize minRows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} disabled={d.pending} />
        <NativeSelect label="Result" name="result" data={RESULTS_PM} value={result} onChange={(e) => setResult(e.currentTarget.value)} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** onDone(answer) is the { calibration, breakdown, asset } answer. */
export function RecordCalibrationDialog({ opened, asset, onClose, onDone }) {
  const mutation = useRecordCalibration();
  const [doneOn, setDoneOn] = useState(() => hospitalDate());
  const [agency, setAgency] = useState("");
  const [certificateNo, setCertificateNo] = useState("");
  const [result, setResult] = useState("PASS");
  const d = useDialog({ mutation, onClose, onDone });
  return (
    <ConfirmDialog
      opened={opened}
      title="Record calibration"
      confirmLabel="Record calibration"
      tone={result === "FAIL" ? "danger" : "normal"}
      pending={d.pending}
      error={d.error}
      onCancel={d.close}
      onConfirm={() => d.submit(recordCalibrationRequest.safeParse({ doneOn, agency: agency.trim(), certificateNo: certificateNo.trim(), result }), (body, attempt) => ({ assetId: asset.id, body, idempotencyKey: attempt.keyFor(body) }))}
    >
      <Stack gap="sm">
        <Text size="sm">
          {asset.code} {asset.name}. A calibration done within the last 30 days can be recorded; never a future date.
        </Text>
        <TextInput type="date" label="Done on" name="doneOn" max={hospitalDate()} value={doneOn} onChange={(e) => setDoneOn(e.currentTarget.value)} disabled={d.pending} />
        <TextInput label="Agency" name="agency" maxLength={120} value={agency} onChange={(e) => setAgency(e.currentTarget.value)} disabled={d.pending} />
        <TextInput label="Certificate number" name="certificateNo" maxLength={60} value={certificateNo} onChange={(e) => setCertificateNo(e.currentTarget.value)} disabled={d.pending} />
        <NativeSelect label="Result" name="result" data={[{ value: "PASS", label: "Pass" }, { value: "FAIL", label: "Fail" }]} value={result} onChange={(e) => setResult(e.currentTarget.value)} disabled={d.pending} />
        {result === "FAIL" && (
          <Alert color="red" role="status">
            A failed calibration puts the asset out of service at once and opens a breakdown ({FAILED_CALIBRATION_REASON}).
          </Alert>
        )}
      </Stack>
    </ConfirmDialog>
  );
}

/** requestId: the maintenance request that reported it (optional). onDone(answer) is the { breakdown, asset } answer. */
export function LogBreakdownDialog({ opened, asset, requestId = null, onClose, onDone }) {
  const mutation = useLogBreakdown();
  const [startedAt, setStartedAt] = useState("");
  const [description, setDescription] = useState("");
  const [expectedBack, setExpectedBack] = useState("");
  const d = useDialog({ mutation, onClose, onDone });
  const submit = () => {
    const body = { description: description.trim(), expectedBackAt: localToInstant(expectedBack) || null, requestId };
    if (startedAt) body.startedAt = localToInstant(startedAt);
    d.submit(logBreakdownRequest.safeParse(body), (data, attempt) => ({ assetId: asset.id, body: data, idempotencyKey: attempt.keyFor(data) }));
  };
  return (
    <ConfirmDialog opened={opened} title="Log a breakdown" confirmLabel="Log breakdown" tone="danger" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={submit}>
      <Stack gap="sm">
        <Text size="sm">
          {asset.code} {asset.name} will be marked Out of service until you record it back in service.
        </Text>
        {asset.radiologyMachine && (
          <Alert color="orange" role="status">
            This asset is the imaging machine {asset.radiologyMachine.code}. No study can be booked on it while it is out of service; studies already booked stay and the radiology desk moves them by hand.
          </Alert>
        )}
        <TextInput type="datetime-local" label="Started" description="Hospital time. Leave empty for now; a breakdown noticed late can start up to 24 hours back." name="startedAt" max={hospitalLocalNow()} value={startedAt} onChange={(e) => setStartedAt(e.currentTarget.value)} disabled={d.pending} />
        <Textarea label="What is wrong" name="description" autosize minRows={2} maxLength={1000} value={description} onChange={(e) => setDescription(e.currentTarget.value)} disabled={d.pending} />
        <TextInput type="datetime-local" label="Expected back (optional)" description="Hospital time" name="expectedBackAt" value={expectedBack} onChange={(e) => setExpectedBack(e.currentTarget.value)} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** breakdown: a Breakdown. onDone(answer) is the { breakdown, asset } answer. */
export function BackInServiceDialog({ opened, breakdown, onClose, onDone }) {
  const mutation = useBackInService();
  const [repairedAt, setRepairedAt] = useState("");
  const [actionTaken, setActionTaken] = useState("");
  const [by, setBy] = useState({ doneByKind: "INTERNAL", doneByStaffId: null, vendorName: null });
  const d = useDialog({ mutation, onClose, onDone });
  const submit = () => {
    const body = { actionTaken: actionTaken.trim(), ...by };
    if (repairedAt) body.repairedAt = localToInstant(repairedAt);
    d.submit(backInServiceRequest.safeParse(body), (data) => ({ id: breakdown.id, body: data }));
  };
  return (
    <ConfirmDialog opened={opened} title="Back in service" confirmLabel="Put back in service" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={submit}>
      <Stack gap="sm">
        <Text size="sm">
          {breakdown.asset.code} {breakdown.asset.name} goes back to In service, and its downtime stops.
        </Text>
        <TextInput type="datetime-local" label="Repaired at" description="Hospital time. Leave empty for now; not before the breakdown started." name="repairedAt" max={hospitalLocalNow()} value={repairedAt} onChange={(e) => setRepairedAt(e.currentTarget.value)} disabled={d.pending} />
        <Textarea label="Action taken" name="actionTaken" autosize minRows={2} maxLength={1000} value={actionTaken} onChange={(e) => setActionTaken(e.currentTarget.value)} disabled={d.pending} />
        <DoneByFields value={by} onChange={(patch) => setBy({ ...by, ...patch })} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Change when an open breakdown is expected back (empty clears it), or its description. onDone(answer) is { breakdown }. */
export function ExpectedBackDialog({ opened, breakdown, onClose, onDone }) {
  const mutation = useUpdateBreakdown();
  const [expectedBack, setExpectedBack] = useState(localOf(breakdown.expectedBackAt));
  const [description, setDescription] = useState(breakdown.description);
  const d = useDialog({ mutation, onClose, onDone });
  const submit = () => {
    const body = { version: breakdown.version };
    const expected = localToInstant(expectedBack) || null;
    if (expected !== (breakdown.expectedBackAt ? new Date(breakdown.expectedBackAt).toISOString() : null)) body.expectedBackAt = expected;
    if (description.trim() !== breakdown.description) body.description = orNone(description) ?? "";
    d.submit(updateBreakdownRequest.safeParse(body), (data) => ({ id: breakdown.id, body: data }));
  };
  return (
    <ConfirmDialog opened={opened} title="Expected back" confirmLabel="Save" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={submit}>
      <Stack gap="sm">
        <Text size="sm">
          {breakdown.asset.code} {breakdown.asset.name}.
        </Text>
        <TextInput type="datetime-local" label="Expected back" description="Hospital time. Empty means not known." name="expectedBackAt" value={expectedBack} onChange={(e) => setExpectedBack(e.currentTarget.value)} disabled={d.pending} />
        <Textarea label="What is wrong" name="description" autosize minRows={2} maxLength={1000} value={description} onChange={(e) => setDescription(e.currentTarget.value)} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}
