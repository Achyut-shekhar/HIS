// Refunds (/billing/refunds, POST /billing/refunds/search): the refunds
// proposed in a date range, filtered by status (waiting, approved, paid,
// rejected, withdrawn). A waiting refund can be withdrawn by the billing
// executive who may propose; a paid one shows its voucher number.
import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Center,
  Group,
  Loader,
  NativeSelect,
  Stack,
  Table,
  Text,
} from "@mantine/core";
import { hospitalDate } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useRefunds, useWithdrawRefund } from "../adjustments.queries.js";
import { DateRange, validRange } from "../adjustments/DateRange.jsx";
import { BILLING_PERMISSIONS } from "../permissions.js";
import {
  adjustmentRefusalText,
  REFUND_STATUS_WORDS,
  refundReasonWords,
  refundStatusWords,
} from "../words.js";
import { isDepositRefund, refundForWords } from "../refund-subject.js";

// Badge colours (theme.test.js reads literals from a const map in the file).
const STATUS_COLOUR = {
  PENDING: "orange",
  APPROVED: "blue",
  PAID: "green",
  REJECTED: "red",
  WITHDRAWN: "gray",
};

const STATUS_OPTIONS = [
  { value: "", label: "Any status" },
  ...Object.entries(REFUND_STATUS_WORDS).map(([value, label]) => ({
    value,
    label,
  })),
];

export function RefundsPage() {
  const { can } = useAuth();
  const [from, setFrom] = useState(() => hospitalDate());
  const [to, setTo] = useState(() => hospitalDate());
  const [status, setStatus] = useState("");
  const valid = validRange(from, to);
  const query = useRefunds({ from, to, status, enabled: valid });
  const withdraw = useWithdrawRefund();
  const mayWithdraw = can(BILLING_PERMISSIONS.refundPropose, {
    hospitalWide: true,
  });
  const rows = (query.data?.pages ?? []).flatMap((p) => p.refunds ?? []);
  return (
    <Stack maw={1200}>
      <PageHeader title="Refunds">
        <Text size="sm" c="dimmed">
          Refunds proposed in the dates you choose. The cashier pays an approved
          refund from Refunds to pay.
        </Text>
      </PageHeader>
      <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo}>
        <NativeSelect
          label="Status"
          name="status"
          w={220}
          data={STATUS_OPTIONS}
          value={status}
          onChange={(e) => setStatus(e.currentTarget.value)}
        />
      </DateRange>
      {valid && query.isLoading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {query.isError && !query.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(query.error).message}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {withdraw.error && (
        <Alert color="red" role="alert">
          {adjustmentRefusalText(withdraw.error)}
        </Alert>
      )}
      {valid && query.isSuccess && rows.length === 0 && (
        <Alert color="gray" role="status">
          No refund in these dates.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table striped aria-label="Refunds">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Visit or admission</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Line</Table.Th>
              <Table.Th>Reason</Table.Th>
              <Table.Th ta="right">Refund</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Voucher no.</Table.Th>
              {mayWithdraw && <Table.Th aria-label="Actions" />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>{isDepositRefund(r) ? (r.depositReceipt?.admissionNo ?? "Deposit") : formatDay(r.visit?.serviceDate)}</Table.Td>
                <Table.Td>
                  <Text size="sm" fw={600}>
                    {r.patient?.fullName}
                  </Text>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(r.patient?.uhid)}
                  </Text>
                </Table.Td>
                <Table.Td>{refundForWords(r)}</Table.Td>
                <Table.Td>
                  {refundReasonWords(r.reason?.code)}
                  {r.note && (
                    <Text size="xs" c="dimmed">
                      {r.note}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td ta="right">
                  <Money paise={r.amountPaise} />
                </Table.Td>
                <Table.Td>
                  <Badge
                    color={STATUS_COLOUR[r.status] ?? "gray"}
                    variant="light"
                  >
                    {refundStatusWords(r.status)}
                  </Badge>
                </Table.Td>
                <Table.Td ff="monospace">{r.refundNo ?? "-"}</Table.Td>
                {mayWithdraw && (
                  <Table.Td>
                    {r.status === "PENDING" && r.mine !== false && (
                      <Button
                        size="xs"
                        variant="default"
                        loading={
                          withdraw.isPending && withdraw.variables?.id === r.id
                        }
                        aria-label={`Withdraw the refund for ${r.patient?.fullName}`}
                        onClick={() =>
                          withdraw.mutate({ id: r.id, version: r.version })
                        }
                      >
                        Withdraw
                      </Button>
                    )}
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {query.hasNextPage && (
        <Group>
          <Button
            variant="default"
            loading={query.isFetchingNextPage}
            onClick={() => query.fetchNextPage()}
          >
            Show more
          </Button>
        </Group>
      )}
    </Stack>
  );
}
