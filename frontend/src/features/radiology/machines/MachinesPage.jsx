// Machines (/radiology/machines): the radiology desk adds machines and edits their
// name and whether they are in use (the code and kind never change), enters
// downtime with a reason (the machine is blocked on the calendar; the server
// refuses downtime over a booking: move those bookings first) and ends it early.
// Downtime of today is listed here from the calendar.
import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Card, Checkbox, Group, Modal, Select, SimpleGrid, Stack, Text, TextInput } from "@mantine/core";
import { MODALITIES } from "@his/shared/contracts/radiology";
import { hospitalDate } from "@his/shared/dates";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { ListFeedback } from "../parts.jsx";
import { useAddDowntime, useCalendar, useCreateMachine, useMachines, useUpdateMachine } from "../radiology.queries.js";
import { modalityWords, radiologyRefusalText } from "../words.js";
import { EndDowntimeButton } from "./EndDowntimeButton.jsx";
import { downtimeBody, downtimeProblems, machineBody, machineEditBody, machineEditProblems, machineProblems } from "./machine-form.js";

function useAttempt(open, reset) {
  const keyRef = useRef(newAttemptKey());
  useEffect(() => {
    if (open) {
      keyRef.current = newAttemptKey();
      reset();
    }
  }, [open]);
  return keyRef;
}

function AddMachineDialog({ opened, onClose }) {
  const [form, setForm] = useState({ code: "", name: "", modality: null });
  const [shown, setShown] = useState(false);
  const create = useCreateMachine();
  const keyRef = useAttempt(opened, () => {
    setForm({ code: "", name: "", modality: null });
    setShown(false);
    create.reset();
  });
  const problems = machineProblems(form);
  const set = (patch) => {
    create.reset();
    keyRef.current = newAttemptKey();
    setForm({ ...form, ...patch });
  };
  function submit() {
    setShown(true);
    if (Object.keys(problems).length > 0) return;
    create.mutate({ body: machineBody(form), idempotencyKey: keyRef.current }, { onSuccess: onClose });
  }
  const err = create.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <Modal opened={opened} onClose={onClose} title="Add a machine">
      <Stack>
        <TextInput label="Code" description="Like CT-2. It cannot be changed later." autoComplete="off" value={form.code} error={shown ? problems.code : undefined} onChange={(e) => set({ code: e.currentTarget.value })} />
        <TextInput label="Name" autoComplete="off" value={form.name} error={shown ? problems.name : undefined} onChange={(e) => set({ name: e.currentTarget.value })} />
        <Select label="Kind of machine" placeholder="Choose" data={MODALITIES.map((m) => ({ value: m, label: modalityWords(m) }))} value={form.modality} allowDeselect={false} error={shown ? problems.modality : undefined} onChange={(v) => set({ modality: v })} />
        {err && (
          <Alert color={uncertain ? "orange" : "red"} role="alert">
            {uncertain ? "Not sure the machine was added. Retry will not add it twice." : radiologyRefusalText(err)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={create.isPending} onClick={submit}>
            {uncertain ? "Retry" : "Add machine"}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function EditMachineDialog({ machine, onClose }) {
  const [form, setForm] = useState({ name: "", active: true });
  const [shown, setShown] = useState(false);
  const update = useUpdateMachine(machine?.id);
  useEffect(() => {
    if (machine) {
      setForm({ name: machine.name, active: machine.active });
      setShown(false);
      update.reset();
    }
  }, [machine?.id]);
  const problems = machineEditProblems(form);
  function submit() {
    setShown(true);
    if (Object.keys(problems).length > 0) return;
    update.mutate(machineEditBody({ version: machine.version, ...form }), { onSuccess: onClose });
  }
  return (
    <Modal opened={Boolean(machine)} onClose={onClose} title={machine ? `Edit ${machine.code}` : ""}>
      {machine && (
        <Stack>
          <TextInput label="Name" autoComplete="off" value={form.name} error={shown ? problems.name : undefined} onChange={(e) => { update.reset(); setForm({ ...form, name: e.currentTarget.value }); }} />
          <Checkbox label="In use (a machine not in use cannot be booked)" checked={form.active} onChange={(e) => setForm({ ...form, active: e.currentTarget.checked })} />
          {update.isError && (
            <Alert color="red" role="alert">
              {radiologyRefusalText(update.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button loading={update.isPending} onClick={submit}>
              Save
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

const EMPTY_DOWNTIME = { fromDate: "", fromTime: "", toDate: "", toTime: "", reason: "" };

function DowntimeDialog({ machine, onClose }) {
  const [form, setForm] = useState(EMPTY_DOWNTIME);
  const [shown, setShown] = useState(false);
  const add = useAddDowntime(machine?.id);
  const keyRef = useAttempt(Boolean(machine), () => {
    const today = hospitalDate();
    setForm({ ...EMPTY_DOWNTIME, fromDate: today, toDate: today });
    setShown(false);
    add.reset();
  });
  const problems = downtimeProblems(form);
  const set = (patch) => {
    add.reset();
    keyRef.current = newAttemptKey();
    setForm({ ...form, ...patch });
  };
  function submit() {
    setShown(true);
    if (Object.keys(problems).length > 0) return;
    add.mutate({ body: downtimeBody(form), idempotencyKey: keyRef.current }, { onSuccess: onClose });
  }
  const err = add.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <Modal opened={Boolean(machine)} onClose={onClose} title={machine ? `Add downtime: ${machine.name}` : ""} size="lg">
      {machine && (
        <Stack>
          <Group grow align="flex-start">
            <TextInput label="From date" type="date" value={form.fromDate} error={shown ? problems.from : undefined} onChange={(e) => set({ fromDate: e.currentTarget.value })} />
            <TextInput label="From time" type="time" step={300} value={form.fromTime} onChange={(e) => set({ fromTime: e.currentTarget.value })} />
          </Group>
          <Group grow align="flex-start">
            <TextInput label="To date" type="date" value={form.toDate} error={shown ? problems.to : undefined} onChange={(e) => set({ toDate: e.currentTarget.value })} />
            <TextInput label="To time" type="time" step={300} value={form.toTime} onChange={(e) => set({ toTime: e.currentTarget.value })} />
          </Group>
          <TextInput label="Reason" placeholder="Tube replacement" autoComplete="off" maxLength={200} value={form.reason} error={shown ? problems.reason : undefined} onChange={(e) => set({ reason: e.currentTarget.value })} />
          <Text size="xs" c="dimmed">
            The machine cannot be booked in this period. If a booking falls inside it, move or cancel that booking first.
          </Text>
          {err && (
            <Alert color={uncertain ? "orange" : "red"} role="alert">
              {uncertain ? "Not sure the downtime was saved. Retry will not add it twice." : radiologyRefusalText(err)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button loading={add.isPending} onClick={submit}>
              {uncertain ? "Retry" : "Add downtime"}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

export function MachinesPage() {
  const machines = useMachines();
  const today = hospitalDate();
  const calendar = useCalendar(today, undefined);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [downtimeFor, setDowntimeFor] = useState(null);
  const list = machines.data?.machines ?? [];
  const downtimeOf = (id) => (calendar.data?.machines ?? []).find((e) => e.machine.id === id)?.downtime.filter((d) => !d.endedAt && Date.parse(d.to) > Date.now()) ?? [];
  return (
    <Stack maw={1000}>
      <PageHeader
        title="Machines"
        action={
          <Button onClick={() => setAdding(true)}>Add machine</Button>
        }
      >
        <Text size="sm" c="dimmed">
          The machines studies are booked on. Downtime blocks the calendar for a period with a reason, for example a tube replacement.
        </Text>
      </PageHeader>
      <ListFeedback query={machines} count={list.length} empty="No machine yet. Select Add machine." />
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        {list.map((m) => (
          <Card withBorder key={m.id} aria-label={m.name}>
            <Stack gap="xs">
              <Group justify="space-between">
                <Stack gap={0}>
                  <Text fw={700}>{m.name}</Text>
                  <Text size="xs" c="dimmed">
                    {m.code} · {modalityWords(m.modality)}
                  </Text>
                </Stack>
                <Group gap={4}>
                  {m.outOfServiceSince && (
                    <Badge color="red" variant="filled">
                      Out of service
                    </Badge>
                  )}
                  <Badge color={m.active ? "green" : "gray"} variant="light">
                    {m.active ? "In use" : "Not in use"}
                  </Badge>
                </Group>
              </Group>
              {m.outOfServiceSince && (
                <Alert color="red" variant="light" p="xs" role="status" aria-label={`${m.name} out of service`}>
                  <Text size="sm">
                    Out of service since {formatInstant(m.outOfServiceSince)} for a breakdown. Nothing new can be booked on it. Studies already booked stay: move each to another machine on the Machine calendar. It is back in use when biomedical engineering puts it back in service.
                  </Text>
                </Alert>
              )}
              {downtimeOf(m.id).map((d) => (
                <Alert key={d.id} color="gray" variant="light" p="xs">
                  <Group justify="space-between" wrap="nowrap">
                    <Text size="sm">
                      Down {formatInstant(d.from)} to {formatInstant(d.to)}: {d.reason}
                    </Text>
                    <EndDowntimeButton machineId={m.id} downtime={d} />
                  </Group>
                </Alert>
              ))}
              <Group>
                <Button size="xs" variant="default" onClick={() => setEditing(m)} aria-label={`Edit ${m.name}`}>
                  Edit
                </Button>
                <Button size="xs" variant="default" onClick={() => setDowntimeFor(m)} aria-label={`Add downtime for ${m.name}`}>
                  Add downtime
                </Button>
              </Group>
            </Stack>
          </Card>
        ))}
      </SimpleGrid>
      <AddMachineDialog opened={adding} onClose={() => setAdding(false)} />
      <EditMachineDialog machine={editing} onClose={() => setEditing(null)} />
      <DowntimeDialog machine={downtimeFor} onClose={() => setDowntimeFor(null)} />
    </Stack>
  );
}
