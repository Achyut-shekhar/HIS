// The Devices tab of the chart (ICU5 to ICU7): the devices in place (ventilator, central lines, urinary catheter) with the day number,
// the removed ones, and the ones entered in error. Record a device, Remove (one time, with a reason) and Mark as entered in error
// follow the server's `youCan` flags. A device is never edited: it is removed, or marked as entered in error. Times are back-entered
// within 48 hours; a device recorded later than that needs a note.
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, NativeSelect, Stack, Table, Text, TextInput, Textarea, Title } from "@mantine/core";
import {
  DEVICE_DETAILS,
  DEVICE_DETAIL_LABELS,
  DEVICE_INSERTED_WHERE,
  DEVICE_INSERTED_WHERE_LABELS,
  DEVICE_KINDS,
  DEVICE_KIND_LABELS,
  DEVICE_NOTE_MAX,
  DEVICE_REMOVAL_REASONS,
  DEVICE_REMOVAL_REASON_LABELS,
  DEVICE_SIDES,
  DEVICE_SIDE_LABELS,
  DEVICE_STATUS_LABELS,
  DEVICE_WINDOW_HOURS,
  SINGLE_ACTIVE_KINDS,
  deviceInsertRequest,
  deviceRemoveRequest,
  deviceSideAllowed,
  deviceSideRequired,
  isLateDeviceRecord,
} from "@his/shared/contracts/icu";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { fieldErrors } from "../../../shared/errors.js";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useAttemptKey } from "../attempt.js";
import { hospitalLocalNow, localToInstant } from "../times.js";
import { InErrorDialog } from "./InErrorDialog.jsx";
import { useDeviceInError, useDevices, useRecordDevice, useRemoveDevice } from "./icu.queries.js";
import { ICU_PERMISSIONS } from "./permissions.js";
import { icuRefusalText } from "./words.js";

const struck = { textDecoration: "line-through" };
const firstIssue = (error) => Object.fromEntries(error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]).reverse());

function RecordForm({ admissionId, chart, devices, me, people, onDone }) {
  const record = useRecordDevice(admissionId);
  const attempt = useAttemptKey();
  const [f, setF] = useState(() => ({ kind: "VENTILATOR", detail: DEVICE_DETAILS.VENTILATOR[0], side: "", insertedAtText: hospitalLocalNow(), insertedWhere: "THIS_UNIT", insertedBy: "", note: "" }));
  const [errors, setErrors] = useState({});
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setF((x) => ({ ...x, [name]: value }));
  };
  const setKind = (e) => {
    const kind = e.currentTarget.value;
    setF((x) => ({ ...x, kind, detail: DEVICE_DETAILS[kind][0], side: "" }));
  };
  const insertedAt = localToInstant(f.insertedAtText);
  const late = insertedAt !== "" && isLateDeviceRecord(insertedAt, new Date().toISOString());
  const alreadyIn = SINGLE_ACTIVE_KINDS.includes(f.kind) && devices.some((d) => d.kind === f.kind && d.status === "IN_PLACE");
  // Who put it in: the signed-in person, the consultant, and the people the devices answer lists (`inserters`, when the server sends it).
  const inserters = [];
  const seen = new Set();
  const offer = (staffId, label) => {
    if (!staffId || seen.has(staffId)) return;
    seen.add(staffId);
    inserters.push({ value: staffId, label });
  };
  offer(me, "Me");
  offer(chart.consultant?.staffId, chart.consultant?.fullName);
  for (const p of people) offer(p.staffId, p.fullName);

  function submit() {
    record.reset();
    if (!insertedAt) {
      setErrors({ insertedAt: "Enter when the device was put in" });
      return;
    }
    const body = {
      kind: f.kind,
      detail: f.detail,
      side: f.side || null,
      insertedAt,
      insertedWhere: f.insertedWhere,
      insertedByStaffId: f.insertedBy || null,
      note: f.note.trim() || null,
    };
    const parsed = deviceInsertRequest.safeParse(body);
    if (!parsed.success) {
      setErrors(firstIssue(parsed.error));
      return;
    }
    setErrors({});
    record.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          onDone();
        },
      },
    );
  }

  const err = record.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const shown = { ...(err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err) : {}), ...errors };
  const busy = record.isPending;
  const sideShown = deviceSideAllowed(f.kind) && deviceSideRequired(f.kind, f.detail);
  return (
    <Card withBorder aria-label="Record a device">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Record a device
        </Title>
        <Group grow align="flex-start">
          <NativeSelect label="Device" data={DEVICE_KINDS.map((k) => ({ value: k, label: DEVICE_KIND_LABELS[k] }))} value={f.kind} error={shown.kind} disabled={busy} onChange={setKind} />
          <NativeSelect label={f.kind === "CENTRAL_LINE" ? "Site" : "Type"} data={DEVICE_DETAILS[f.kind].map((d) => ({ value: d, label: DEVICE_DETAIL_LABELS[d] }))} value={f.detail} error={shown.detail} disabled={busy} onChange={set("detail")} />
          {deviceSideAllowed(f.kind) && (
            <NativeSelect
              label="Side"
              withAsterisk={sideShown}
              data={[{ value: "", label: sideShown ? "Choose" : "Not recorded" }, ...DEVICE_SIDES.map((s) => ({ value: s, label: DEVICE_SIDE_LABELS[s][0].toUpperCase() + DEVICE_SIDE_LABELS[s].slice(1) }))]}
              value={f.side}
              error={shown.side}
              disabled={busy}
              onChange={set("side")}
            />
          )}
        </Group>
        {alreadyIn && (
          <Text size="sm" c="orange.8" role="status">
            A {DEVICE_KIND_LABELS[f.kind].toLowerCase()} is already in place. Remove it first; only one at a time.
          </Text>
        )}
        <Group grow align="flex-start">
          <TextInput type="datetime-local" label="Put in at" withAsterisk value={f.insertedAtText} error={shown.insertedAt} disabled={busy} onChange={set("insertedAtText")} description={`Back-entered up to ${DEVICE_WINDOW_HOURS} hours ago.`} />
          <NativeSelect label="Where" data={DEVICE_INSERTED_WHERE.map((w) => ({ value: w, label: DEVICE_INSERTED_WHERE_LABELS[w] }))} value={f.insertedWhere} error={shown.insertedWhere} disabled={busy} onChange={set("insertedWhere")} />
          <NativeSelect
            label="Put in by"
            data={[{ value: "", label: "Not named" }, ...inserters]}
            value={f.insertedBy}
            error={shown.insertedByStaffId}
            disabled={busy}
            onChange={set("insertedBy")}
            description="Not needed when it was put in outside the hospital or in the emergency."
          />
        </Group>
        {late && (
          <Textarea label="Why is it recorded late?" withAsterisk description={`It was put in more than ${DEVICE_WINDOW_HOURS} hours ago.`} autosize minRows={1} maxLength={DEVICE_NOTE_MAX} value={f.note} error={shown.note} disabled={busy} onChange={set("note")} />
        )}
        {err && uncertain && (
          <Alert color="orange" title="Not sure the device was saved" role="alert">
            The answer did not arrive. Selecting Save device again will not save it twice.
          </Alert>
        )}
        {err && !uncertain && (
          <Alert color="red" role="alert">
            {icuRefusalText(err)}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" disabled={busy} onClick={onDone}>
            Cancel
          </Button>
          <Button loading={busy} onClick={submit}>
            Save device
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function RemoveDialog({ device, onClose }) {
  const remove = useRemoveDevice(device.id);
  const [f, setF] = useState(() => ({ removedAtText: hospitalLocalNow(), reason: "NO_LONGER_NEEDED", reasonNote: "" }));
  const [errors, setErrors] = useState({});
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setF((x) => ({ ...x, [name]: value }));
  };
  function confirm() {
    remove.reset();
    const removedAt = localToInstant(f.removedAtText);
    if (!removedAt) {
      setErrors({ removedAt: "Enter when the device was taken out" });
      return;
    }
    const parsed = deviceRemoveRequest.safeParse({ version: device.version, removedAt, reason: f.reason, reasonNote: f.reasonNote.trim() || null });
    if (!parsed.success) {
      setErrors(firstIssue(parsed.error));
      return;
    }
    setErrors({});
    remove.mutate(parsed.data, { onSuccess: onClose });
  }
  const shown = { ...(remove.error?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(remove.error) : {}), ...errors };
  return (
    <ConfirmDialog
      opened
      title={`Remove ${device.label}?`}
      confirmLabel="Remove device"
      cancelLabel="Keep it in place"
      pending={remove.isPending}
      error={remove.isError ? icuRefusalText(remove.error) : null}
      onConfirm={confirm}
      onCancel={() => {
        if (!remove.isPending) onClose();
      }}
    >
      <Stack gap="sm">
        <Text size="sm">
          Put in {formatInstant(device.insertedAt)}. The removal is recorded once and the device cannot be changed afterwards, except to mark it as entered in error.
        </Text>
        <TextInput type="datetime-local" label="Taken out at" withAsterisk value={f.removedAtText} error={shown.removedAt} disabled={remove.isPending} onChange={set("removedAtText")} description={`Back-entered up to ${DEVICE_WINDOW_HOURS} hours ago.`} />
        <NativeSelect label="Why" withAsterisk data={DEVICE_REMOVAL_REASONS.map((r) => ({ value: r, label: DEVICE_REMOVAL_REASON_LABELS[r] }))} value={f.reason} error={shown.reason} disabled={remove.isPending} onChange={set("reason")} />
        {f.reason === "OTHER" && <TextInput label="Say why" withAsterisk maxLength={DEVICE_NOTE_MAX} value={f.reasonNote} error={shown.reasonNote} disabled={remove.isPending} onChange={set("reasonNote")} />}
      </Stack>
    </ConfirmDialog>
  );
}

function MarkDevice({ device, onClose }) {
  const mutation = useDeviceInError(device.id);
  return <InErrorDialog mutation={mutation} row={device} what={`The ${device.label.toLowerCase()} record`} onClose={onClose} />;
}

function DeviceRow({ d, onRemove, onMark }) {
  const inError = d.status === "ENTERED_IN_ERROR";
  const cell = { style: inError ? struck : undefined };
  return (
    <Table.Tr>
      <Table.Td {...cell}>
        <Text size="sm" fw={600}>
          {d.label}
        </Text>
        <Group gap={4}>
          {d.status === "IN_PLACE" && d.dayNow !== null && (
            <Badge size="xs" color="blue" variant="light">
              Day {d.dayNow}
            </Badge>
          )}
          {d.lateRecord && (
            <Badge size="xs" color="gray" variant="light">
              Late record
            </Badge>
          )}
          {inError && (
            <Badge size="xs" color="gray" variant="filled">
              Entered in error
            </Badge>
          )}
        </Group>
      </Table.Td>
      <Table.Td {...cell}>
        <Text size="sm">{formatInstant(d.insertedAt)}</Text>
        <Text size="xs" c="dimmed">
          {DEVICE_INSERTED_WHERE_LABELS[d.insertedWhere] ?? d.insertedWhere}
          {d.insertedBy ? ` · ${d.insertedBy.fullName}` : ""}
        </Text>
        {d.note && <Text size="xs">{d.note}</Text>}
      </Table.Td>
      <Table.Td {...cell}>
        {d.status === "REMOVED" ? (
          <>
            <Text size="sm">{formatInstant(d.removedAt)}</Text>
            <Text size="xs" c="dimmed">
              {DEVICE_REMOVAL_REASON_LABELS[d.removalReason] ?? d.removalReason}
              {d.removalReasonNote ? `: ${d.removalReasonNote}` : ""}
              {d.removedBy ? ` · ${d.removedBy.fullName}` : ""}
            </Text>
          </>
        ) : (
          <Text size="sm">{DEVICE_STATUS_LABELS[d.status] ?? d.status}</Text>
        )}
        {inError && d.enteredInError && (
          <Text size="xs" c="dimmed">
            {d.enteredInError.reason} · {d.enteredInError.by.fullName}, {formatInstant(d.enteredInError.at)}
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        <Text size="xs" c="dimmed">
          {d.recordedBy.fullName}, {formatInstant(d.recordedAt)}
        </Text>
      </Table.Td>
      <Table.Td ta="right">
        <Group gap={4} justify="flex-end" wrap="nowrap">
          {d.youCan?.remove && (
            <Button size="compact-xs" variant="light" aria-label={`Remove ${d.label}`} onClick={() => onRemove(d)}>
              Remove
            </Button>
          )}
          {d.youCan?.enteredInError && (
            <Button size="compact-xs" color="gray" variant="subtle" aria-label={`Mark ${d.label} as entered in error`} onClick={() => onMark(d)}>
              Mark as entered in error
            </Button>
          )}
        </Group>
      </Table.Td>
    </Table.Tr>
  );
}

function Section({ title, devices, ...handlers }) {
  if (devices.length === 0) return null;
  return (
    <Stack gap="xs">
      <Title order={4} component="h3">
        {title}
      </Title>
      <Table.ScrollContainer minWidth={760}>
        <Table aria-label={title} verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Device</Table.Th>
              <Table.Th>Put in</Table.Th>
              <Table.Th>{title === "Devices in place" ? "Status" : "Taken out"}</Table.Th>
              <Table.Th>Recorded</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {devices.map((d) => (
              <DeviceRow key={d.id} d={d} {...handlers} />
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Stack>
  );
}

/** chart: the chart answer. */
export function DevicesTab({ chart }) {
  const { can, user } = useAuth();
  const query = useDevices(chart.admissionId);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [marking, setMarking] = useState(null);
  const data = query.data;
  const devices = data?.devices ?? [];
  const canRecord = Boolean(data?.youCan?.record) && can(ICU_PERMISSIONS.deviceRecord);
  const byStatus = (s) => devices.filter((d) => d.status === s);

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center">
        <Title order={3} size="h4">
          Devices
        </Title>
        {canRecord && !adding && <Button onClick={() => setAdding(true)}>Record a device</Button>}
      </Group>
      {adding && <RecordForm admissionId={chart.admissionId} chart={chart} devices={devices} me={user?.staffId ?? null} people={data?.inserters ?? []} onDone={() => setAdding(false)} />}
      {query.error && !data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{icuRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isPending && !query.error && (
        <Center>
          <Loader size="sm" />
        </Center>
      )}
      {data && devices.length === 0 && (
        <Text c="dimmed" role="status">
          No device recorded for this admission.
        </Text>
      )}
      <Section title="Devices in place" devices={byStatus("IN_PLACE")} onRemove={setRemoving} onMark={setMarking} />
      <Section title="Removed devices" devices={byStatus("REMOVED")} onRemove={setRemoving} onMark={setMarking} />
      <Section title="Entered in error" devices={byStatus("ENTERED_IN_ERROR")} onRemove={setRemoving} onMark={setMarking} />
      {data && (
        <Text size="xs" c="dimmed">
          Day 1 is the day the device was put in. Ventilator, central line and urinary catheter days are counted at the midnight census. It updates every minute.
        </Text>
      )}
      {removing && <RemoveDialog device={removing} onClose={() => setRemoving(null)} />}
      {marking && <MarkDevice device={marking} onClose={() => setMarking(null)} />}
    </Stack>
  );
}
