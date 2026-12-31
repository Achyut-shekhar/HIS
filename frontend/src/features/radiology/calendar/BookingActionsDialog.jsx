// One booking on the machine calendar (radiology desk): what it is, and what can
// still be done with it.
// - Reschedule: a new machine of the same kind, date and time (refused once the
//   study has started). Cancel booking: needs a reason; the order stays ready to
//   book again. Did not come: only after the booked time has ended.
// - An order that was cancelled (a refund or an order cancel) shows "Order
//   cancelled": the desk must cancel the booking, and Start is refused.
// - Print slip prints the appointment slip.
import { useEffect, useState } from "react";
import { Alert, Badge, Button, Group, Modal, Select, Stack, Text, TextInput } from "@mantine/core";
import { hospitalDate } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { InpatientPlace } from "../../../shared/InpatientPlace.jsx";
import { formatDay, formatTime } from "../../../shared/when.js";
import { PrintSlipButton } from "../print/PrintSlipButton.jsx";
import { useCancelBooking, useMachines, useNoShow, useReschedule } from "../radiology.queries.js";
import { BOOKING_STATUS_COLOR, bookingStatusWords, modalityWords, radiologyRefusalText } from "../words.js";
import { bookingProblems, bookingWindow, machinesFor, reasonProblem, rescheduleBody, tidyReason, timeOf } from "./booking-form.js";

const CAN_CHANGE = new Set(["BOOKED", "CHECKED_IN"]);

function Reschedule({ cell, machineId, onDone }) {
  const [form, setForm] = useState({ machineId, date: hospitalDate(new Date(cell.startsAt)), time: timeOf(cell.startsAt) });
  const [shown, setShown] = useState(false);
  const machines = useMachines();
  const move = useReschedule(cell.id);
  const slotMinutes = Math.round((Date.parse(cell.endsAt) - Date.parse(cell.startsAt)) / 60_000);
  const problems = bookingProblems({ orderItemId: cell.id, machineId: form.machineId, date: form.date, time: form.time, slotMinutes });
  const window = bookingWindow();
  const choices = machinesFor(machines.data?.machines, cell.modality);
  const set = (patch) => {
    move.reset();
    setForm({ ...form, ...patch });
  };
  function submit() {
    setShown(true);
    if (Object.keys(problems).length > 0) return;
    move.mutate(rescheduleBody({ version: cell.version, ...form }), { onSuccess: onDone });
  }
  return (
    <Stack gap="xs" role="group" aria-label="Reschedule">
      <Select label="Machine" data={choices.map((m) => ({ value: m.id, label: m.name }))} value={form.machineId} allowDeselect={false} error={shown ? problems.machineId : undefined} onChange={(v) => set({ machineId: v })} />
      <Group grow align="flex-start">
        <TextInput label="New date" type="date" min={window.min} max={window.max} value={form.date} error={shown ? problems.date : undefined} onChange={(e) => set({ date: e.currentTarget.value })} />
        <TextInput label="New time" type="time" step={300} value={form.time} error={shown ? problems.time : undefined} onChange={(e) => set({ time: e.currentTarget.value })} />
      </Group>
      {move.isError && (
        <Alert color="red" role="alert">
          {radiologyRefusalText(move.error)}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button loading={move.isPending} onClick={submit}>
          Move booking
        </Button>
      </Group>
    </Stack>
  );
}

function CancelForm({ cell, onDone }) {
  const [reason, setReason] = useState("");
  const [shown, setShown] = useState(false);
  const cancel = useCancelBooking(cell.id);
  const problem = reasonProblem(reason);
  function submit() {
    setShown(true);
    if (problem) return;
    cancel.mutate({ version: cell.version, reason: tidyReason(reason) }, { onSuccess: onDone });
  }
  return (
    <Stack gap="xs" role="group" aria-label="Cancel booking">
      <TextInput label="Reason for cancelling" autoComplete="off" maxLength={200} value={reason} error={shown ? problem : undefined} onChange={(e) => { cancel.reset(); setReason(e.currentTarget.value); }} />
      {cancel.isError && (
        <Alert color="red" role="alert">
          {radiologyRefusalText(cancel.error)}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button color="red" loading={cancel.isPending} onClick={submit}>
          Cancel booking
        </Button>
      </Group>
    </Stack>
  );
}

/** cell: a calendar BookingCell; machine: the machine (column) it is on. */
export function BookingActionsDialog({ cell, machine, canBook = false, onClose }) {
  const [mode, setMode] = useState(null); // "reschedule" | "cancel"
  const noShow = useNoShow(cell?.id);
  useEffect(() => {
    setMode(null);
    noShow.reset();
  }, [cell?.id]);
  const open = Boolean(cell);
  const changeable = cell && canBook && CAN_CHANGE.has(cell.status);
  const ended = cell && Date.parse(cell.endsAt) <= Date.now();
  return (
    <Modal opened={open} onClose={onClose} title={cell ? `${cell.studyName}: ${cell.patient.fullName}` : ""} size="md">
      {cell && (
        <Stack>
          <Group gap="xs">
            <Badge color={BOOKING_STATUS_COLOR[cell.status] ?? "gray"} variant="light">
              {bookingStatusWords(cell.status)}
            </Badge>
            {cell.orderCancelled && (
              <Badge color="red" variant="filled">
                Order cancelled
              </Badge>
            )}
          </Group>
          <Text size="sm">
            <strong className="his-mono">{cell.accession}</strong> · {modalityWords(cell.modality)} on {machine?.name} · {formatDay(hospitalDate(new Date(cell.startsAt)))}, {formatTime(cell.startsAt)} to {formatTime(cell.endsAt)}
          </Text>
          <Text size="sm">
            {cell.patient.fullName} · <span className="his-mono">{formatUhid(cell.patient.uhid)}</span> · {cell.patient.ageText}, {cell.patient.sex}
          </Text>
          <InpatientPlace inpatient={cell.inpatient} />
          {cell.orderCancelled && changeable && (
            <Alert color="red" role="alert">
              The order for this study was cancelled. Cancel the booking: the study cannot be started.
            </Alert>
          )}
          {noShow.isError && (
            <Alert color="red" role="alert">
              {radiologyRefusalText(noShow.error)}
            </Alert>
          )}
          {mode === "reschedule" && <Reschedule cell={cell} machineId={machine?.id ?? null} onDone={onClose} />}
          {mode === "cancel" && <CancelForm cell={cell} onDone={onClose} />}
          <Group justify="space-between">
            {canBook ? <PrintSlipButton bookingId={cell.id} size="sm" /> : <span />}
            {changeable && (
              <Group gap="xs">
                {ended && (
                  <Button variant="default" loading={noShow.isPending} onClick={() => noShow.mutate({ version: cell.version }, { onSuccess: onClose })}>
                    Did not come
                  </Button>
                )}
                {!cell.orderCancelled && (
                  <Button variant="default" onClick={() => setMode(mode === "reschedule" ? null : "reschedule")}>
                    Reschedule
                  </Button>
                )}
                <Button variant="default" color="red" onClick={() => setMode(mode === "cancel" ? null : "cancel")}>
                  Cancel booking
                </Button>
              </Group>
            )}
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
