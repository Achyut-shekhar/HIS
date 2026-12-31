// Refunds to pay (GET /billing/refunds/to-pay): approved refunds not yet paid,
// oldest first, read again every 15 seconds. Pay refund opens the payment from
// the cashier's own open session; paid, the refund voucher opens.
import { useState } from "react";
import { Alert, Button, Card, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { useNavigate } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { formatDay } from "../../../shared/when.js";
import { useRefundsToPay } from "../adjustments.queries.js";
import { useCurrentSession } from "../payments.queries.js";
import { refundReasonWords } from "../words.js";
import { isDepositRefund, refundForWords } from "../refund-subject.js";
import { PayRefundDialog } from "./PayRefundDialog.jsx";

/** stale: the session is of an earlier day (no payment can be taken in it). */
export function RefundsToPay({ session, stale }) {
  const navigate = useNavigate();
  const current = useCurrentSession({ enabled: Boolean(session) });
  const query = useRefundsToPay({ enabled: Boolean(session) });
  const [paying, setPaying] = useState(null);
  const rows = (query.data?.pages ?? []).flatMap((p) => p.refunds ?? []);
  // The live row replaces the one the dialog opened with, as the list is read again.
  const payingRow = paying ? (rows.find((r) => r.id === paying.id) ?? paying) : null;
  return (
    <Card withBorder aria-label="Refunds to pay">
      <Stack gap="sm">
        <div>
          <Title order={3} size="h4">
            Refunds to pay ({rows.length}
            {query.hasNextPage ? "+" : ""})
          </Title>
          <Text size="sm" c="dimmed">
            Refunds the billing head has approved, oldest first. Pay each one from your session and give the patient the refund voucher.
          </Text>
        </div>
        {query.error && !query.data && (
          <Alert color="red" role="alert">
            <Group justify="space-between">
              <Text size="sm">{describeError(query.error).message}</Text>
              <Button size="xs" onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        )}
        {query.isPending && !query.error && <Loader size="sm" />}
        {query.data && rows.length === 0 && (
          <Text c="dimmed" role="status">
            No refund is waiting to be paid.
          </Text>
        )}
        {rows.length > 0 && (
          <Table striped highlightOnHover aria-label="Refunds to pay">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Visit or admission</Table.Th>
                <Table.Th>Patient</Table.Th>
                <Table.Th>For</Table.Th>
                <Table.Th>Reason</Table.Th>
                <Table.Th ta="right">Refund</Table.Th>
                <Table.Th aria-label="Actions" />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>{isDepositRefund(r) ? (r.depositReceipt?.admissionNo ?? "Deposit") : formatDay(r.visit?.serviceDate)}</Table.Td>
                  <Table.Td>
                    <Text fw={600} size="sm">
                      {r.patient?.fullName}
                    </Text>
                    <Text size="xs" c="dimmed" ff="monospace">
                      {formatUhid(r.patient?.uhid)}
                    </Text>
                  </Table.Td>
                  <Table.Td>{refundForWords(r)}</Table.Td>
                  <Table.Td>{refundReasonWords(r.reason?.code)}</Table.Td>
                  <Table.Td ta="right">
                    <Money paise={r.amountPaise} fw={600} />
                  </Table.Td>
                  <Table.Td>
                    <Button size="sm" onClick={() => setPaying(r)} disabled={stale} aria-label={`Pay refund to ${r.patient?.fullName}`}>
                      Pay refund
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
        {query.hasNextPage && (
          <Group>
            <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
              Show more
            </Button>
          </Group>
        )}
      </Stack>
      {payingRow && (
        <PayRefundDialog
          key={payingRow.id}
          refund={payingRow}
          onClose={() => setPaying(null)}
          onPaid={({ refund }) => {
            setPaying(null);
            navigate(`/billing/cashier/refunds/${refund.id}`, { state: { justPaid: true } });
          }}
          onStale={() => {
            query.refetch();
            current.refetch();
          }}
        />
      )}
    </Card>
  );
}
