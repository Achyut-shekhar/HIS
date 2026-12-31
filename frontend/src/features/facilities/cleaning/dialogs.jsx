// The cleaning dialogs: Done, Inspect, Cancel round, Ask for cleaning, Add or Edit area, Add or Edit slot and Make inactive or active. Each checks the form with the
// shared schema (the server decides the rest: who may, the window, the state) and sends one Idempotency-Key per attempt on a creating POST, the same on a Retry.
import { useState } from "react";
import { Checkbox, Group, NativeSelect, NumberInput, Stack, Text, Textarea, TextInput } from "@mantine/core";
import {
  cancelRoundRequest,
  createAreaRequest,
  createSlotRequest,
  doneRoundRequest,
  extraRequest,
  inspectRoundRequest,
  updateAreaRequest,
  updateSlotRequest,
} from "@his/shared/contracts/facilities-compliance";
import { defaultWindowFor, EXTRA_URGENCIES, INSPECTION_RESULTS, maskFromWeekdays, RISK_LEVELS, SLOT_KINDS, weekdaysOfMask } from "@his/shared/facilities-compliance-rules";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { extraUrgencyWords, facilitiesRefusalText, inspectionResultWords, riskLevelWords, slotKindWords, weekdayWords } from "../words.js";
import { areaText } from "./parts.jsx";
import { useAddArea, useAddSlot, useAskForCleaning, useCancelRound, useCleaningLookups, useDoneRound, useInspectRound, useUpdateArea, useUpdateSlot } from "./cleaning.queries.js";

const firstProblem = (parsed) => (parsed.success ? null : parsed.error.issues[0]?.message ?? "Check the form");
const orNone = (text) => (text.trim() === "" ? null : text.trim());

/** Closing, the shared error line and the attempt's key for one dialog. `submit(parsed, variables)` sends the checked body. */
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

const roundText = (round) => `${areaText(round.area)}`;

/** Done: an optional note of up to 300 characters; the done time is the server's clock. */
export function DoneDialog({ opened, round, onClose, onDone }) {
  const mutation = useDoneRound();
  const [note, setNote] = useState("");
  const d = useDialog({ mutation, onClose, onDone });
  return (
    <ConfirmDialog opened={opened} title="Mark the round done" confirmLabel="Mark done" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(doneRoundRequest.safeParse({ note: orNone(note) }), (body) => ({ id: round.id, body }))}>
      <Stack gap="sm">
        <Text size="sm">{roundText(round)}. The time done is taken from the server's clock.</Text>
        <Textarea label="Note (optional)" name="note" autosize minRows={2} maxLength={300} value={note} onChange={(e) => setNote(e.currentTarget.value)} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Inspect: Pass or Fail; a Fail needs a reason of 5 to 300 characters and makes a redo round. */
export function InspectDialog({ opened, round, onClose, onDone }) {
  const mutation = useInspectRound();
  const [result, setResult] = useState("PASS");
  const [reason, setReason] = useState("");
  const d = useDialog({ mutation, onClose, onDone });
  return (
    <ConfirmDialog
      opened={opened}
      title="Inspect the round"
      confirmLabel="Record inspection"
      tone={result === "FAIL" ? "danger" : "normal"}
      pending={d.pending}
      error={d.error}
      onCancel={d.close}
      onConfirm={() => d.submit(inspectRoundRequest.safeParse({ result, reason: result === "FAIL" ? orNone(reason) : null }), (body) => ({ id: round.id, body }))}
    >
      <Stack gap="sm">
        <Text size="sm">{roundText(round)}. You cannot inspect a round you cleaned yourself.</Text>
        <NativeSelect label="Result" name="result" data={INSPECTION_RESULTS.map((r) => ({ value: r, label: inspectionResultWords(r) }))} value={result} onChange={(e) => setResult(e.currentTarget.value)} disabled={d.pending} />
        {result === "FAIL" && (
          <>
            <Textarea label="Why it failed" name="reason" autosize minRows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.currentTarget.value)} disabled={d.pending} />
            <Text size="xs" c="dimmed">
              A failed round makes a redo round, due now with a 60-minute window.
            </Text>
          </>
        )}
      </Stack>
    </ConfirmDialog>
  );
}

/** Cancel a due round with a reason (for example a ward closed). */
export function CancelRoundDialog({ opened, round, onClose, onDone }) {
  const mutation = useCancelRound();
  const [reason, setReason] = useState("");
  const d = useDialog({ mutation, onClose, onDone });
  return (
    <ConfirmDialog opened={opened} title="Cancel the round" confirmLabel="Cancel round" cancelLabel="Keep the round" tone="danger" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(cancelRoundRequest.safeParse({ reason: reason.trim() }), (body) => ({ id: round.id, body }))}>
      <Stack gap="sm">
        <Text size="sm">{roundText(round)}. A cancelled round is not counted as due.</Text>
        <Textarea label="Reason" name="reason" autosize minRows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.currentTarget.value)} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Ask for cleaning: an area of a unit the caller may ask for, Urgent or Normal, and a reason. units: the lookups' units this caller may ask for. */
export function AskDialog({ opened, units, onClose, onDone }) {
  const mutation = useAskForCleaning();
  const lookups = useCleaningLookups();
  const [unitId, setUnitId] = useState(units.length === 1 ? units[0].id : "");
  const [areaId, setAreaId] = useState("");
  const [urgency, setUrgency] = useState("NORMAL");
  const [reason, setReason] = useState("");
  const d = useDialog({ mutation, onClose, onDone });
  const areas = (lookups.data?.areas ?? []).filter((a) => a.active && a.unit.id === unitId);
  return (
    <ConfirmDialog
      opened={opened}
      title="Ask for cleaning"
      confirmLabel="Ask for cleaning"
      pending={d.pending}
      error={d.error}
      onCancel={d.close}
      onConfirm={() => d.submit(extraRequest.safeParse({ unitId, areaId, urgency, reason: reason.trim() }), (body, attempt) => ({ body, idempotencyKey: attempt.keyFor(body) }))}
    >
      <Stack gap="sm">
        <NativeSelect label="Unit" name="unitId" data={[{ value: "", label: "Choose the unit" }, ...units.map((u) => ({ value: u.id, label: u.name }))]} value={unitId} onChange={(e) => { setUnitId(e.currentTarget.value); setAreaId(""); }} disabled={d.pending} />
        <NativeSelect label="Area" name="areaId" data={[{ value: "", label: "Choose the area" }, ...areas.map((a) => ({ value: a.id, label: a.name }))]} value={areaId} onChange={(e) => setAreaId(e.currentTarget.value)} disabled={d.pending} />
        <NativeSelect label="How soon" name="urgency" data={EXTRA_URGENCIES.map((u) => ({ value: u, label: extraUrgencyWords(u) }))} value={urgency} onChange={(e) => setUrgency(e.currentTarget.value)} disabled={d.pending} />
        <Textarea label="Why" description="For example: Blood spill near bed 4. Do not write patient names." name="reason" autosize minRows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.currentTarget.value)} disabled={d.pending} />
        <Text size="xs" c="dimmed">
          Urgent: done within 30 minutes. Normal: within 2 hours.
        </Text>
      </Stack>
    </ConfirmDialog>
  );
}

/** Add an area (area null) or edit one (rename, change the risk level). units: the unit choices when adding. */
export function AreaDialog({ opened, area, units, onClose, onDone }) {
  const add = useAddArea();
  const update = useUpdateArea();
  const [unitId, setUnitId] = useState(units.length === 1 ? units[0].id : "");
  const [name, setName] = useState(area?.name ?? "");
  const [riskLevel, setRiskLevel] = useState(area?.riskLevel ?? "MODERATE");
  const d = useDialog({ mutation: area ? update : add, onClose, onDone });
  const send = () => {
    if (area) {
      const body = {};
      if (name.trim() !== area.name) body.name = name.trim();
      if (riskLevel !== area.riskLevel) body.riskLevel = riskLevel;
      d.submit(updateAreaRequest.safeParse({ version: area.version, ...body }), (data) => ({ id: area.id, body: data }));
    } else {
      d.submit(createAreaRequest.safeParse({ unitId, name: name.trim(), riskLevel }), (data, attempt) => ({ body: data, idempotencyKey: attempt.keyFor(data) }));
    }
  };
  return (
    <ConfirmDialog opened={opened} title={area ? "Edit the area" : "Add an area"} confirmLabel={area ? "Save the area" : "Add area"} pending={d.pending} error={d.error} onCancel={d.close} onConfirm={send}>
      <Stack gap="sm">
        {area ? (
          <Text size="sm">{area.unit.name}</Text>
        ) : (
          <NativeSelect label="Unit" name="unitId" data={[{ value: "", label: "Choose the unit" }, ...units.map((u) => ({ value: u.id, label: u.name }))]} value={unitId} onChange={(e) => setUnitId(e.currentTarget.value)} disabled={d.pending} />
        )}
        <TextInput label="Name" description="For example Patient bays, Toilets or Corridor." name="name" maxLength={80} value={name} onChange={(e) => setName(e.currentTarget.value)} disabled={d.pending} />
        <NativeSelect label="Risk level" name="riskLevel" data={RISK_LEVELS.map((r) => ({ value: r, label: riskLevelWords(r) }))} value={riskLevel} onChange={(e) => setRiskLevel(e.currentTarget.value)} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Make an area inactive or active again. An inactive area takes no new slot and no extra cleaning; its due rounds stay. */
export function AreaActiveDialog({ opened, area, onClose, onDone }) {
  const mutation = useUpdateArea();
  const d = useDialog({ mutation, onClose, onDone });
  const making = area.active ? "inactive" : "active";
  return (
    <ConfirmDialog
      opened={opened}
      title={area.active ? "Make the area inactive" : "Make the area active"}
      confirmLabel={area.active ? "Make inactive" : "Make active"}
      tone={area.active ? "danger" : "normal"}
      pending={d.pending}
      error={d.error}
      onCancel={d.close}
      onConfirm={() => d.submit(updateAreaRequest.safeParse({ version: area.version, active: !area.active }), (body) => ({ id: area.id, body }))}
    >
      {`${areaText(area)} will be made ${making}. ${area.active ? "It takes no new rounds from tomorrow; rounds already due stay." : "Its slots make rounds again from tomorrow."}`}
    </ConfirmDialog>
  );
}

const DAY_INDEXES = [0, 1, 2, 3, 4, 5, 6];

/** Add a slot to `area` (slot null) or edit one: time, kind, the weekdays and the window. The change applies from the next day's rounds. */
export function SlotDialog({ opened, area, slot, onClose, onDone }) {
  const add = useAddSlot();
  const update = useUpdateSlot();
  const [timeOfDay, setTimeOfDay] = useState(slot?.timeOfDay ?? "");
  const [kind, setKind] = useState(slot?.kind ?? "ROUTINE");
  const [days, setDays] = useState(slot ? weekdaysOfMask(slot.weekdayMask) : DAY_INDEXES);
  const [windowText, setWindowText] = useState(slot ? String(slot.windowMinutes) : "");
  const d = useDialog({ mutation: slot ? update : add, onClose, onDone });
  const windowMinutes = windowText === "" ? undefined : Number(windowText);
  const send = () => {
    const mask = days.length === 0 ? 0 : maskFromWeekdays(days);
    if (slot) {
      const body = { version: slot.version, timeOfDay, kind, weekdayMask: mask };
      if (windowMinutes !== undefined) body.windowMinutes = windowMinutes;
      d.submit(updateSlotRequest.safeParse(body), (data) => ({ id: slot.id, body: data }));
    } else {
      const body = { timeOfDay, kind, weekdayMask: mask };
      if (windowMinutes !== undefined) body.windowMinutes = windowMinutes;
      d.submit(createSlotRequest.safeParse(body), (data, attempt) => ({ id: area.id, body: data, idempotencyKey: attempt.keyFor(data) }));
    }
  };
  const toggle = (i) => setDays((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort()));
  return (
    <ConfirmDialog opened={opened} title={slot ? "Edit the slot" : "Add a slot"} confirmLabel={slot ? "Save the slot" : "Add slot"} pending={d.pending} error={d.error} onCancel={d.close} onConfirm={send}>
      <Stack gap="sm">
        <Text size="sm">{areaText(area)}. A new or changed slot makes rounds from tomorrow.</Text>
        <TextInput type="time" label="Time of day" name="timeOfDay" value={timeOfDay} onChange={(e) => setTimeOfDay(e.currentTarget.value)} disabled={d.pending} />
        <NativeSelect label="Kind" name="kind" data={SLOT_KINDS.map((k) => ({ value: k, label: slotKindWords(k) }))} value={kind} onChange={(e) => setKind(e.currentTarget.value)} disabled={d.pending} />
        <Stack gap={4} role="group" aria-label="Days">
          <Text size="sm" fw={500}>
            Days
          </Text>
          <Group gap="sm">
            {DAY_INDEXES.map((i) => (
              <Checkbox key={i} label={weekdayWords(i)} disabled={d.pending} onChange={() => toggle(i)} checked={days.includes(i)} />
            ))}
          </Group>
        </Stack>
        <NumberInput
          label="Window in minutes"
          description={`The time after the due time within which the round counts as on time. Leave empty for ${defaultWindowFor(kind)} minutes.`}
          name="windowMinutes"
          min={15}
          max={720}
          allowDecimal={false}
          value={windowText}
          onChange={(v) => setWindowText(v === "" ? "" : String(v))}
          disabled={d.pending}
        />
      </Stack>
    </ConfirmDialog>
  );
}

/** Make a slot inactive or active again (applies from the next day's rounds). */
export function SlotActiveDialog({ opened, area, slot, onClose, onDone }) {
  const mutation = useUpdateSlot();
  const d = useDialog({ mutation, onClose, onDone });
  return (
    <ConfirmDialog
      opened={opened}
      title={slot.active ? "Make the slot inactive" : "Make the slot active"}
      confirmLabel={slot.active ? "Make inactive" : "Make active"}
      tone={slot.active ? "danger" : "normal"}
      pending={d.pending}
      error={d.error}
      onCancel={d.close}
      onConfirm={() => d.submit(updateSlotRequest.safeParse({ version: slot.version, active: !slot.active }), (body) => ({ id: slot.id, body }))}
    >
      {`The ${slot.timeOfDay} slot of ${areaText(area)} will be made ${slot.active ? "inactive" : "active"} from tomorrow.`}
    </ConfirmDialog>
  );
}
