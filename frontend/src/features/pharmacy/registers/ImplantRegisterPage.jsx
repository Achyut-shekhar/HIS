// The Implant register (/pharmacy/implants, slice 22): every implant used in an operation, with its item, batch and
// serial number, the patient, the case and the date (POST /ot/implants/search). Read only: nothing here edits a row.
// Filter by serial number and dates (applied on Search); a cancelled line stays listed, struck through.
import { useState } from "react";
import { Alert, Button, Center, Group, Loader, Stack, Table, Text, TextInput } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useImplantRegister } from "../pharmacy.queries.js";
import { implantFilters } from "./implant-filters.js";

const EMPTY = { serial: "", from: "", to: "" };

export function ImplantRegisterPage() {
  const [form, setForm] = useState(EMPTY);
  const [applied, setApplied] = useState({});
  const [errors, setErrors] = useState({});
  const q = useImplantRegister(applied);
  const rows = (q.data?.pages ?? []).flatMap((p) => p.rows ?? []);
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setForm((p) => ({ ...p, [name]: value }));
  };

  function search() {
    const built = implantFilters(form);
    if (built.errors) return setErrors(built.errors);
    setErrors({});
    setApplied(built.filters);
  }

  return (
    <Stack maw={1200}>
      <PageHeader title="Implant register">
        <Text size="sm" c="dimmed">
          Every implant used in an operation: the item, the batch and serial number, the patient and the case. Use it to find the patients who received an implant of one serial number.
        </Text>
      </PageHeader>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <Group align="flex-end">
          <TextInput label="Serial number" name="serial" w={240} autoComplete="off" spellCheck={false} value={form.serial} error={errors.serial} onChange={set("serial")} />
          <TextInput type="date" label="From" name="from" w={180} value={form.from} error={errors.from} onChange={set("from")} />
          <TextInput type="date" label="To" name="to" w={180} value={form.to} error={errors.to} onChange={set("to")} />
          <Button type="submit">Search</Button>
        </Group>
      </form>
      {q.isLoading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {q.isError && !q.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(q.error).message}</Text>
            <Button size="xs" onClick={() => q.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {q.isSuccess && rows.length === 0 && (
        <Alert color="gray" role="status">
          No implant matches.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Implants used" verticalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Used</Table.Th>
              <Table.Th>Implant</Table.Th>
              <Table.Th>Batch</Table.Th>
              <Table.Th>Serial number</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Procedure</Table.Th>
              <Table.Th>Surgeon</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.itemUseId} td={r.status === "CANCELLED" ? "line-through" : undefined}>
                <Table.Td>
                  {formatInstant(r.usedAt)}
                  {r.status === "CANCELLED" && (
                    <Text size="xs" c="red" td="none">
                      Cancelled
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>{r.itemName}</Table.Td>
                <Table.Td ff="monospace">{r.batchNo}</Table.Td>
                <Table.Td ff="monospace">{r.serialNo}</Table.Td>
                <Table.Td>
                  <Text size="sm">{r.patient.fullName}</Text>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(r.patient.uhid)}
                    {r.ipNo ? ` · ${r.ipNo}` : ""}
                  </Text>
                </Table.Td>
                <Table.Td>{r.procedureText}</Table.Td>
                <Table.Td>{r.surgeon?.fullName}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {q.hasNextPage && (
        <Group>
          <Button variant="default" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}
    </Stack>
  );
}
