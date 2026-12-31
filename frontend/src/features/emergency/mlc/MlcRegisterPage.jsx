// The MLC register (/ed/mlc, users with ed.mlc.read): every medico-legal case, newest first: the MLC number, the date,
// the patient, the nature, the police station and the state of the case. A head of department sees only their unit's
// entries (the server decides). Filter by date, nature and whether the case is still open; there is no free-text search.
// Opening an entry shows all its versions, and the open is logged.
import { useState } from "react";
import { Alert, Anchor, Button, Center, Group, Loader, NativeSelect, Stack, Table, Text, TextInput } from "@mantine/core";
import { Link } from "react-router";
import { mlcSearchRequest } from "@his/shared/contracts/emergency";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { hospitalDate } from "@his/shared/dates";
import { useMlcRegister } from "../emergency.queries.js";
import { caseStateWords, MLC_NATURE_OPTIONS, mlcNatureWords } from "../words.js";

const OPEN_OPTIONS = [
  { value: "", label: "Open and closed cases" },
  { value: "open", label: "Cases still open" },
  { value: "closed", label: "Cases handed over" },
];

/** The search body for the typed filters: only what was chosen. Pure. */
export function filtersFrom({ from, to, nature, open }) {
  const body = {};
  if (from) body.from = from;
  if (to) body.to = to;
  if (nature) body.nature = nature;
  if (open === "open") body.caseOpen = true;
  if (open === "closed") body.caseOpen = false;
  return body;
}

export function MlcRegisterPage() {
  const [form, setForm] = useState({ from: "", to: "", nature: "", open: "" });
  const filters = filtersFrom(form);
  const check = mlcSearchRequest.safeParse(filters);
  const list = useMlcRegister(filters, { enabled: check.success });
  const entries = list.data?.pages.flatMap((p) => p.entries) ?? [];
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  return (
    <Stack maw={1200}>
      <PageHeader title="MLC register">
        <Text size="sm" c="dimmed">
          Medico-legal cases, newest first. Opening an entry is logged: who, which record, when. A head of department sees only their own unit&apos;s entries.
        </Text>
      </PageHeader>
      <Group align="flex-end" wrap="wrap">
        <TextInput type="date" label="From" name="from" max={hospitalDate()} value={form.from} onChange={(e) => set({ from: e.currentTarget.value })} />
        <TextInput type="date" label="To" name="to" max={hospitalDate()} value={form.to} onChange={(e) => set({ to: e.currentTarget.value })} />
        <NativeSelect label="Nature" name="nature" data={[{ value: "", label: "Any nature" }, ...MLC_NATURE_OPTIONS]} value={form.nature} onChange={(e) => set({ nature: e.currentTarget.value })} />
        <NativeSelect label="Case" name="open" data={OPEN_OPTIONS} value={form.open} onChange={(e) => set({ open: e.currentTarget.value })} />
      </Group>
      {!check.success && (
        <Alert color="orange" role="alert">
          {check.error.issues[0]?.message}
        </Alert>
      )}
      {list.isLoading && check.success && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {list.isError && !list.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(list.error).message}</Text>
            <Button size="xs" onClick={() => list.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {list.isSuccess && entries.length === 0 && (
        <Alert color="gray" role="status">
          No medico-legal case matches.
        </Alert>
      )}
      {entries.length > 0 && (
        <Table withTableBorder aria-label="Medico-legal cases">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>MLC number</Table.Th>
              <Table.Th>Date</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Nature</Table.Th>
              <Table.Th>Police station</Table.Th>
              <Table.Th>Case</Table.Th>
              <Table.Th>Unit</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {entries.map((m) => (
              <Table.Tr key={m.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/ed/mlc/${m.id}`} ff="monospace" fw={600} aria-label={`Open ${m.mlcNo}`}>
                    {m.mlcNo}
                  </Anchor>
                </Table.Td>
                <Table.Td>{formatDay(hospitalDate(new Date(m.registeredAt)))}</Table.Td>
                <Table.Td>
                  <Text size="sm" fw={600}>
                    {m.patient.fullName}
                  </Text>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(m.patient.uhid)}
                  </Text>
                </Table.Td>
                <Table.Td>{mlcNatureWords(m.nature)}</Table.Td>
                <Table.Td>{m.policeStation}</Table.Td>
                <Table.Td>{caseStateWords(m.caseState)}</Table.Td>
                <Table.Td>{m.unitName}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {list.hasNextPage && (
        <Group justify="center">
          <Button variant="default" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}
    </Stack>
  );
}
