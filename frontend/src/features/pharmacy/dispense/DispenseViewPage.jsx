// A dispense (/pharmacy/dispenses/:dispenseId): what was prepared, from which
// batches, the amount and whether it is paid.
//
// - Hand over is on only when the medicines are paid, billed to a panel or free
//   (the server checks the same: 409 payment_due). Handing over writes the H1
//   and narcotic register rows. A dispense waiting for payment is read again
//   every 15 seconds, and on Refresh.
// - Cancel (with a reason) only while prepared and unpaid: stock goes back.
// - Print pharmacy slip prints from what the screen read (shared/print.jsx).
// Reading a dispense is logged as an access, so nothing else re-reads it.
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { Link, useParams } from "react-router";
import { PROBLEM } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { drugTitle } from "../../opd/index.js";
import { TO_HAND_OVER } from "../crumbs.js";
import { useDispense, useHandOver } from "../pharmacy.queries.js";
import { bounceReasonWords, dispenseActionRefusalText, dispenseStatusWords, isPayLater, mayHandOverDispense, paymentStatusWords } from "../words.js";
import { CancelDispenseDialog } from "./CancelDispenseDialog.jsx";
import { sumPaise } from "./dispense-money.js";
import { PharmacySlip } from "./PharmacySlip.jsx";

const STATUS_COLOR = Object.freeze({ PREPARED: "blue", HANDED_OVER: "green", CANCELLED: "red" });
const PAYMENT_COLOR = Object.freeze({ DUE: "orange", PAID: "green", PANEL: "blue", FREE: "gray" });

export function DispenseViewPage() {
  const { dispenseId } = useParams();
  const valid = isUuid(dispenseId);
  const query = useDispense(dispenseId, { enabled: valid });
  const handOver = useHandOver(dispenseId);
  const [cancelling, setCancelling] = useState(false);
  const { printing, print } = usePrint();
  const dispense = query.data?.dispense;
  const header = <PageHeader title="Dispense" parents={[TO_HAND_OVER]} />;

  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        {header}
        <Alert color="gray" role="status" maw={520}>
          There is no dispense at this address.
        </Alert>
      </Stack>
    );
  }
  if (!dispense) {
    return (
      <Stack maw={900}>
        {header}
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Stack gap="xs">
              <Text size="sm">{describeError(query.error).message}</Text>
              <Group>
                <Button size="xs" onClick={() => query.refetch()}>
                  Try again
                </Button>
              </Group>
            </Stack>
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }

  const prepared = dispense.status === "PREPARED";
  const paidOk = mayHandOverDispense(dispense);
  const payLater = isPayLater(dispense);
  const total = sumPaise(dispense.lines.map((l) => l.amountPaise));
  const err = handOver.error;
  return (
    <Stack maw={1000}>
      <PageHeader
        title="Dispense"
        parents={[TO_HAND_OVER]}
        action={
          <>
            <Button variant="default" loading={query.isFetching && !query.isLoading} onClick={() => query.refetch()}>
              Refresh
            </Button>
            <Button leftSection={<IconPrinter size={16} aria-hidden="true" />} variant="default" onClick={() => print("slip")}>
              Print pharmacy slip
            </Button>
          </>
        }
      />
      <Card withBorder aria-label="Patient">
        <Group justify="space-between" align="flex-start">
          <div>
            <Title order={3} size="h4">
              {dispense.patient?.fullName}
            </Title>
            <Text size="sm" c="dimmed">
              UHID{" "}
              <Text span ff="monospace" inherit>
                {formatUhid(dispense.patient?.uhid)}
              </Text>
            </Text>
            <Text size="sm">Prescribed by {dispense.doctor?.fullName}</Text>
            <Text size="sm" c="dimmed">
              Prepared {formatInstant(dispense.preparedAt)}
              {dispense.handedOverAt ? `. Handed over ${formatInstant(dispense.handedOverAt)}` : ""}
              {dispense.cancelledAt ? `. Cancelled ${formatInstant(dispense.cancelledAt)}: ${dispense.cancelReason}` : ""}
            </Text>
          </div>
          <Group gap="xs">
            <Badge variant="light" color={STATUS_COLOR[dispense.status] ?? "gray"}>
              {dispenseStatusWords(dispense.status)}
            </Badge>
            {dispense.emergency === true && (
              <Badge color="red" variant="filled">
                Emergency
              </Badge>
            )}
            <Badge variant="light" color={payLater ? "orange" : (PAYMENT_COLOR[dispense.payment?.status] ?? "gray")}>
              {payLater ? "Pay later" : paymentStatusWords(dispense.payment?.status)}
            </Badge>
          </Group>
        </Group>
      </Card>
      <Table withTableBorder aria-label="Medicines">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Medicine</Table.Th>
            <Table.Th>Batch and expiry</Table.Th>
            <Table.Th ta="right">Quantity</Table.Th>
            <Table.Th ta="right">Amount</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {dispense.lines.map((l, i) => (
            <Table.Tr key={`${l.item.code}-${i}`}>
              <Table.Td>{drugTitle(l.item)}</Table.Td>
              <Table.Td>
                {l.batches.map((b) => (
                  <Text key={b.batchNo} size="sm">
                    {b.batchNo}, expires {formatDay(b.expiryDate)} ({b.quantity})
                  </Text>
                ))}
              </Table.Td>
              <Table.Td ta="right">{l.quantity}</Table.Td>
              <Table.Td ta="right">
                <Money paise={l.amountPaise} />
              </Table.Td>
            </Table.Tr>
          ))}
          <Table.Tr>
            <Table.Td colSpan={3} fw={700}>
              Total
            </Table.Td>
            <Table.Td ta="right" fw={700}>
              <Money paise={total} aria-label="Total amount" />
            </Table.Td>
          </Table.Tr>
        </Table.Tbody>
      </Table>
      {dispense.bounces.length > 0 && (
        <Card withBorder aria-label="Bounced lines">
          <Stack gap={4}>
            <Title order={4}>Bounced</Title>
            {dispense.bounces.map((b, i) => (
              <Text key={`${b.item.code}-${i}`} size="sm">
                {drugTitle(b.item)}: {bounceReasonWords(b.reason)}
                {b.note ? ` (${b.note})` : ""}
              </Text>
            ))}
          </Stack>
        </Card>
      )}
      {prepared && payLater && (
        <Alert color="orange" role="status" title="Pay later">
          This is an emergency patient: care is never held for payment. Hand over now; the patient pays at the cashier (Medicines due) at any time.
        </Alert>
      )}
      {prepared && !paidOk && (
        <Alert color="orange" role="status" title="Waiting for payment">
          The patient pays at the cashier (Medicines due). This page updates every 15 seconds. If the patient will not pay, cancel the dispense.
        </Alert>
      )}
      {err && (
        <Alert color="red" role="alert">
          {dispenseActionRefusalText(err)}
        </Alert>
      )}
      {prepared && (
        <Group>
          <Button disabled={!paidOk} loading={handOver.isPending} onClick={() => handOver.mutate({ version: dispense.version })}>
            Hand over
          </Button>
          {dispense.payment?.status === "DUE" && (
            <Button color="red" variant="default" disabled={handOver.isPending} onClick={() => setCancelling(true)}>
              Cancel
            </Button>
          )}
        </Group>
      )}
      <Group>
        <Button component={Link} to="/pharmacy/dispenses" variant="default">
          Back to To hand over
        </Button>
      </Group>
      <CancelDispenseDialog dispense={cancelling ? dispense : null} onClose={() => setCancelling(false)} />
      {printing === "slip" && (
        <PrintRoot>
          <PharmacySlip dispense={dispense} />
        </PrintRoot>
      )}
    </Stack>
  );
}
