// Pharmacy > Ward dispensing (slice 20, M6): the admitted patients with verified medicine orders, each with its supply (units
// supplied, given, returned and left, and whether the next 24 hours are covered). Open takes the pharmacist to one patient to
// dispense. Read again every 60 seconds.
import { Alert, Badge, Button, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { MEDICATION_POLL_MS, useWardDispensing } from "./medication.queries.js";
import { uhidText, wardBed } from "./order-words.js";

function Cover({ value }) {
  if (value === true) return <Badge color="green" variant="light">Covers the next 24 hours</Badge>;
  if (value === false) return <Badge color="orange" variant="light">Needs a supply</Badge>;
  return <Badge color="gray" variant="light">Pharmacist decides</Badge>;
}

export function WardDispensingPage() {
  const list = useWardDispensing();
  const rows = list.data?.rows ?? [];
  return (
    <Stack maw={1100}>
      <PageHeader
        title="Ward dispensing"
        action={
          <Button variant="default" loading={list.isFetching && !list.isLoading} onClick={() => list.refetch()}>
            Refresh
          </Button>
        }
      >
        <Text size="sm" c="dimmed">
          Patients in a ward with verified medicine orders, and what has been supplied for each. Open a patient to dispense. The list updates every{" "}
          {MEDICATION_POLL_MS / 1000} seconds.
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
          No patient has a verified medicine order to dispense.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Patients to dispense to" verticalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Ward and bed</Table.Th>
              <Table.Th>Orders and supply</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.admissionId}>
                <Table.Td>
                  <Text fw={600} size="sm">
                    {r.patient.fullName}
                  </Text>
                  <Text size="xs" c="dimmed">
                    UHID <span className="his-mono">{uhidText(r.patient)}</span>, IP no. {r.ipNo}
                  </Text>
                </Table.Td>
                <Table.Td>{wardBed(r.ward, r.bed)}</Table.Td>
                <Table.Td>
                  <Stack gap={4}>
                    {r.orders.map((o) => (
                      <Group key={o.orderId} gap={6}>
                        <Text size="sm">{o.itemName}</Text>
                        {o.highAlert && (
                          <Badge color="red" variant="filled">
                            HIGH ALERT
                          </Badge>
                        )}
                        <Text size="xs" c="dimmed">
                          {o.frequency}: supplied {o.supplied}, given {o.given}, returned {o.returned}, left {o.unitsLeft}
                        </Text>
                        <Cover value={o.coversNext24h} />
                      </Group>
                    ))}
                  </Stack>
                </Table.Td>
                <Table.Td>
                  <Button component={Link} to={`/pharmacy/ward-dispensing/${r.admissionId}`} size="xs" variant="light" aria-label={`Open ward dispensing of ${r.patient.fullName}`}>
                    Open
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
