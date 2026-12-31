// One admission's deposits (/billing/deposits/:admissionId): the deposit status against the bed class's minimum, the
// balance (deposits, refunds paid, charges so far), every deposit receipt, Take deposit (cashier: top-ups at any time
// while the admission is live) and, for a CANCELLED admission, Propose refund on each deposit receipt (billing
// executive; the whole receipt, a reason; the billing head approves and the cashier pays it from Refunds to pay).
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, SimpleGrid, Stack, Table, Text, Title } from "@mantine/core";
import { Link, useNavigate, useParams } from "react-router";
import { PROBLEM } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { ProposeRefundDialog } from "../adjustments/ProposeRefundDialog.jsx";
import { useAdmissionDeposits } from "../deposits.queries.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { SignedMoney } from "../ip-bill/signed-money.jsx";
import { depositStatusLine, paymentModeWords, refundStatusWords } from "../words.js";
import { TakeDepositDialog } from "./TakeDepositDialog.jsx";

const STATUS_COLOR = Object.freeze({ MET: "green", SHORT: "red", NOT_NEEDED_EMERGENCY: "gray", NOT_NEEDED_PANEL: "gray", WAIVED: "green", WAIVER_PENDING: "orange" });
const LIVE = new Set(["STARTED", "ALLOTTED", "IN_WARD"]);
// Refund states that block a second proposal (the server allows one live refund per receipt).
const REFUND_LIVE = new Set(["PENDING", "APPROVED", "PAID"]);

function Fact({ label, children }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      {children}
    </div>
  );
}

export function DepositPage() {
  const { admissionId } = useParams();
  const valid = isUuid(admissionId);
  const navigate = useNavigate();
  const { can } = useAuth();
  const mayTake = can(BILLING_PERMISSIONS.depositCollect, { hospitalWide: true });
  const mayRefund = can(BILLING_PERMISSIONS.refundPropose, { hospitalWide: true });
  const mayOpenBill = can(BILLING_PERMISSIONS.ipBillRead, { hospitalWide: true });
  const query = useAdmissionDeposits(admissionId, { enabled: valid });
  const [taking, setTaking] = useState(false);
  const [refunding, setRefunding] = useState(null);
  const [notice, setNotice] = useState(null);
  const data = query.data;
  const header = <PageHeader title={data ? `Deposits of ${data.admissionNo}` : "Deposits"} parents={[{ label: "Deposits", to: "/billing/deposits" }]} current="Admission" />;

  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        {header}
        <Alert color="gray" role="status" maw={520}>
          There is no admission at this address.
        </Alert>
      </Stack>
    );
  }
  if (!data) {
    return (
      <Stack maw={900}>
        {header}
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Group justify="space-between">
              <Text size="sm">{describeError(query.error).message}</Text>
              <Button size="xs" onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }
  const { deposit, balance, receipts = [] } = data;
  const patient = data.patient ?? receipts[0]?.patient ?? null;
  const live = LIVE.has(data.status);
  return (
    <Stack maw={1000}>
      {header}
      {patient && (
        <Text size="sm">
          <Text span fw={700}>
            {patient.fullName}
          </Text>
          , UHID{" "}
          <Text span ff="monospace" inherit>
            {formatUhid(patient.uhid)}
          </Text>
          {data.status === "CANCELLED" ? ". The admission was cancelled." : ""}
        </Text>
      )}
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <Card withBorder aria-label="Deposit status">
          <Stack gap="sm">
            <Title order={3} size="h4">
              Deposit
            </Title>
            <Group gap="md">
              <Badge size="lg" variant="light" color={STATUS_COLOR[deposit?.status] ?? "gray"}>
                {depositStatusLine(deposit?.status, deposit?.shortByPaise)}
              </Badge>
            </Group>
            <Group gap="xl">
              <Fact label="Minimum for this bed class">
                <Money paise={deposit?.minimumPaise} />
              </Fact>
              <Fact label="Deposited">
                <Money paise={deposit?.depositedPaise} />
              </Fact>
            </Group>
            {deposit?.waiver && (
              <Text size="sm">
                Waiver: {deposit.waiver.status === "PENDING" ? "waiting for the billing head" : deposit.waiver.status === "APPROVED" ? "approved" : "not approved"}. Reason: {deposit.waiver.reason}
              </Text>
            )}
            <Group>
              {mayTake && live && <Button onClick={() => setTaking(true)}>Take deposit</Button>}
              {mayOpenBill && (
                <Button component={Link} to={`/billing/inpatient-bills/${data.admissionId}`} variant="default">
                  Open the inpatient bill
                </Button>
              )}
            </Group>
          </Stack>
        </Card>
        <Card withBorder aria-label="Balance">
          <Stack gap="sm">
            <Title order={3} size="h4">
              Balance
            </Title>
            <Group gap="xl">
              <Fact label="Deposits taken">
                <Money paise={balance?.depositsPaise} />
              </Fact>
              <Fact label="Deposits refunded">
                <Money paise={balance?.depositRefundsPaidPaise} />
              </Fact>
              <Fact label="Charges so far">
                <SignedMoney paise={balance?.netChargesPaise} />
              </Fact>
            </Group>
            <Group gap="sm" align="center">
              <Fact label="Balance">
                <SignedMoney paise={balance?.balancePaise} fz={24} fw={800} />
              </Fact>
              {balance?.isLow && (
                <Badge color="red" variant="filled">
                  Low
                </Badge>
              )}
            </Group>
            {Number.isSafeInteger(balance?.lowBalancePaise) && (
              <Text size="xs" c="dimmed">
                Low when the balance is under <Money paise={balance.lowBalancePaise} /> (cash admissions only).
              </Text>
            )}
          </Stack>
        </Card>
      </SimpleGrid>
      <Card withBorder aria-label="Deposit receipts">
        <Stack gap="sm">
          <Title order={3} size="h4">
            Deposit receipts ({receipts.length})
          </Title>
          {receipts.length === 0 && (
            <Text c="dimmed" role="status">
              No deposit has been taken.
            </Text>
          )}
          {receipts.length > 0 && (
            <Table striped aria-label="Deposit receipts">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Receipt no.</Table.Th>
                  <Table.Th>Taken</Table.Th>
                  <Table.Th ta="right">Amount</Table.Th>
                  <Table.Th>Paid by</Table.Th>
                  <Table.Th>Refund</Table.Th>
                  <Table.Th aria-label="Actions" />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {receipts.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td ff="monospace">
                      <Anchor component={Link} to={`/billing/deposits/receipts/${r.id}`} aria-label={`Open receipt ${r.number}`}>
                        {r.number}
                      </Anchor>
                    </Table.Td>
                    <Table.Td>
                      {formatInstant(r.receivedAt)}
                      <Text size="xs" c="dimmed">
                        {r.receivedBy?.fullName}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Money paise={r.amountPaise} fw={600} />
                    </Table.Td>
                    <Table.Td>
                      {paymentModeWords(r.mode)}
                      {r.reference ? `, reference ${r.reference}` : ""}
                    </Table.Td>
                    <Table.Td>
                      {r.refund ? (
                        <Badge variant="light" color="gray">
                          {refundStatusWords(r.refund.status)}
                          {r.refund.number ? ` ${r.refund.number}` : ""}
                        </Badge>
                      ) : (
                        ""
                      )}
                    </Table.Td>
                    <Table.Td>
                      {mayRefund && balance?.canRefund && !(r.refund && REFUND_LIVE.has(r.refund.status)) && (
                        <Button size="xs" variant="default" onClick={() => setRefunding(r)} aria-label={`Propose refund of receipt ${r.number}`}>
                          Propose refund
                        </Button>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
          {balance?.canRefund && !mayRefund && receipts.length > 0 && (
            <Text size="sm" c="dimmed">
              The admission was cancelled. The billing executive proposes the refund of each deposit; the billing head approves.
            </Text>
          )}
        </Stack>
      </Card>
      {taking && (
        <TakeDepositDialog
          admission={{ admissionId: data.admissionId, admissionNo: data.admissionNo, patient: patient ?? {}, depositStatus: deposit?.status, shortByPaise: deposit?.shortByPaise, balancePaise: balance?.balancePaise }}
          onClose={() => setTaking(false)}
          onTaken={({ receipt }) => {
            setTaking(false);
            navigate(`/billing/deposits/receipts/${receipt.id}`, { state: { justCollected: true, forDeposit: true } });
          }}
          onStale={() => query.refetch()}
        />
      )}
      {refunding && (
        <ProposeRefundDialog
          line={{ depositReceiptId: refunding.id, name: `Advance deposit (${refunding.number})`, payablePaise: refunding.amountPaise }}
          patientName={patient?.fullName ?? data.admissionNo}
          onClose={() => setRefunding(null)}
          onDone={() => {
            setRefunding(null);
            setNotice("The refund was sent to the billing head for approval.");
          }}
        />
      )}
    </Stack>
  );
}
