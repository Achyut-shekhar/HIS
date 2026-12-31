// Prescriptions (pharmacist, /pharmacy/prescriptions): today's signed
// prescriptions, newest first (GET /opd/prescriptions/today). Opening one reads
// the visit's prescriptions and shows its lines in plain words, read-only;
// Dispense (for the pharmacist, pharmacy.dispense) opens the dispense form
// (/pharmacy/prescriptions/:id/dispense). No price, no stock here.
//
// The list is read once and again on Refresh (reading a visit's prescriptions
// is logged by the server as an access, so nothing re-reads on its own).
import { useState } from "react";
import { Alert, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { OPD_PERMISSIONS } from "../permissions.js";
import { SEX_SHORT } from "../words.js";
import { PrescriptionsList } from "./PrescriptionsList.jsx";
import { useTodayPrescriptions, useVisitPrescriptions } from "./prescriptions.queries.js";

function Detail({ row, onClose }) {
  const q = useVisitPrescriptions(row.visitId);
  const one = (q.data?.prescriptions ?? []).filter((p) => p.id === row.id);
  return (
    <Card withBorder aria-label="Prescription lines">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={3} size="h4">
            {row.patient.fullName}
          </Title>
          <Button size="xs" variant="subtle" color="gray" onClick={onClose}>
            Close
          </Button>
        </Group>
        {q.isLoading && (
          <Text size="sm" c="dimmed">
            Reading the prescription...
          </Text>
        )}
        {q.isError && (
          <Alert color="red" role="alert">
            {describeError(q.error).message}
          </Alert>
        )}
        {q.isSuccess && one.length === 0 && (
          <Text size="sm" c="dimmed">
            This prescription is not there any more (it may have been cancelled). Refresh the list.
          </Text>
        )}
        {one.length > 0 && <PrescriptionsList prescriptions={one} />}
      </Stack>
    </Card>
  );
}

export function PrescriptionsPage() {
  const list = useTodayPrescriptions();
  const { can } = useAuth();
  const mayDispense = can(OPD_PERMISSIONS.dispense, { hospitalWide: true });
  const [openId, setOpenId] = useState(null);
  const rows = list.data?.prescriptions ?? [];
  const open = rows.find((r) => r.id === openId) ?? null;

  return (
    <Stack maw={1000}>
      <PageHeader
        title="Prescriptions"
        action={
          <Button variant="default" loading={list.isFetching && !list.isLoading} onClick={() => list.refetch()}>
            Refresh
          </Button>
        }
      >
        <Text size="sm" c="dimmed">
          Today&apos;s signed prescriptions, newest first. Open one to read it, or select Dispense to prepare the medicines.
        </Text>
      </PageHeader>

      {list.isLoading && (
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
      {list.isSuccess && rows.length === 0 && (
        <Alert color="gray" role="status">
          No prescription has been signed today yet.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Today's prescriptions">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Signed</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Doctor</Table.Th>
              <Table.Th>Lines</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>{formatInstant(r.signedAt)}</Table.Td>
                <Table.Td>
                  <Text fw={600}>{r.patient.fullName}</Text>
                  <Text size="sm" c="dimmed">
                    <Text span ff="monospace" inherit>
                      {formatUhid(r.patient.uhid)}
                    </Text>
                    {[r.patient.ageText, SEX_SHORT[r.patient.sex]].filter(Boolean).map((t) => ` · ${t}`)}
                  </Text>
                </Table.Td>
                <Table.Td>{r.doctor?.fullName}</Table.Td>
                <Table.Td>{r.lineCount}</Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    <Button size="xs" variant={r.id === openId ? "filled" : "light"} aria-label={`Open prescription of ${r.patient.fullName}`} onClick={() => setOpenId(r.id === openId ? null : r.id)}>
                      {r.id === openId ? "Close" : "Open"}
                    </Button>
                    {mayDispense && (
                      <Button component={Link} to={`/pharmacy/prescriptions/${r.id}/dispense`} size="xs" aria-label={`Dispense prescription of ${r.patient.fullName}`}>
                        Dispense
                      </Button>
                    )}
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {open && <Detail key={open.id} row={open} onClose={() => setOpenId(null)} />}
    </Stack>
  );
}
