// To hand over (/pharmacy/dispenses): prepared dispenses, oldest first, with
// their payment status (GET /pharmacy/dispenses?status=PREPARED). Read again
// every 15 seconds, so a dispense the patient has just paid shows as Paid.
// Open takes the pharmacist to the dispense page: Hand over, Cancel, Print.
import { Alert, Badge, Button, Center, Group, Loader, Stack, Table, Text } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { DISPENSE_POLL_MS, useDispenses } from "../pharmacy.queries.js";
import { isPayLater, paymentStatusWords } from "../words.js";

const PAYMENT_COLOR = Object.freeze({ DUE: "orange", PAID: "green", PANEL: "blue", FREE: "gray" });

export function ToHandOverPage() {
  const list = useDispenses("PREPARED");
  // Emergency dispenses first (never held for payment), then the server's order (oldest first); the sort is stable.
  const rows = [...(list.data?.dispenses ?? [])].sort((a, b) => Number(b.emergency === true) - Number(a.emergency === true));
  return (
    <Stack maw={1000}>
      <PageHeader
        title="To hand over"
        action={
          <Button variant="default" loading={list.isFetching && !list.isLoading} onClick={() => list.refetch()}>
            Refresh
          </Button>
        }
      >
        <Text size="sm" c="dimmed">
          Prepared medicines waiting for the patient, emergency patients first, then oldest first. Hand over once they show Paid, Billed to the panel or No charge; an emergency dispense is handed over at once and shows Pay later. The list updates every{" "}
          {DISPENSE_POLL_MS / 1000} seconds.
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
          No dispense is waiting to be handed over.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Dispenses to hand over">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Prepared</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Payment</Table.Th>
              <Table.Th ta="right">Amount</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((d) => (
              <Table.Tr key={d.id}>
                <Table.Td>{formatInstant(d.preparedAt)}</Table.Td>
                <Table.Td>
                  <Group gap={6}>
                    <Text fw={600} size="sm">
                      {d.patient.fullName}
                    </Text>
                    {d.emergency === true && (
                      <Badge color="red" variant="filled">
                        Emergency
                      </Badge>
                    )}
                  </Group>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(d.patient.uhid)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Badge variant="light" color={isPayLater(d) ? "orange" : (PAYMENT_COLOR[d.payment.status] ?? "gray")}>
                    {isPayLater(d) ? "Pay later" : paymentStatusWords(d.payment.status)}
                  </Badge>
                </Table.Td>
                <Table.Td ta="right">
                  <Money paise={d.payment.amountPaise} />
                </Table.Td>
                <Table.Td>
                  <Button component={Link} to={`/pharmacy/dispenses/${d.id}`} size="xs" variant="light" aria-label={`Open dispense of ${d.patient.fullName}`}>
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
