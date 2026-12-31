// One admission's inpatient bill (/billing/inpatient-bills/:admissionId; Billing 4 and 6, Discharge 4 and 5). The account is live from the
// ledger: the charges grouped by category, credits, deposits and settlements, the balance and the unresolved charge exceptions. From it:
// Make interim bill, Make final bill (refused with every reason at once, shown as a checklist), Make final bill again when the final bill
// is not current, Collect settlement, Request refund, Propose discharge credit and Issue gate pass. Every button follows the server's
// `youCan`; the server checks again. No price is typed anywhere: the one typed amount is a settlement payment.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, List, Loader, SimpleGrid, Stack, Table, Text, ThemeIcon, Title } from "@mantine/core";
import { IconCheck, IconPrinter, IconX } from "@tabler/icons-react";
import { Link, useParams } from "react-router";
import {
  CHARGES_AFTER_BILL_TEXT,
  DISCHARGE_CREDIT_REASON_LABELS,
  DISCHARGE_CREDIT_STATUS_LABELS,
  GATE_PASS_STATUS_LABELS,
  IP_BILL_KIND_LABELS,
} from "@his/shared/contracts/discharge";
import { systemInterimText } from "@his/shared/billing-control-rules";
import { PROBLEM } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { admissionStatusWords } from "../../inpatient/words.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { PackageCard } from "../packages/PackageCard.jsx";
import { PackageTotals } from "../packages/PackageTotals.jsx";
import { ChangePayerButton } from "../payer/ChangePayerButton.jsx";
import { BillLines } from "./BillLines.jsx";
import { CreditDialog, FinalAgainDialog, RefundRequestDialog, SettlementDialog } from "./BillDialogs.jsx";
import { ConcessionCard } from "./ConcessionCard.jsx";
import { GatePassSlip } from "./GatePassSlip.jsx";
import { InsuranceCard } from "../insurance/InsuranceCard.jsx";
import { useBillAccount, useIssueGatePass, useMakeFinalBill, useMakeInterimBill, usePrintGatePassData } from "./ip-bill.queries.js";
import { SignedMoney } from "./signed-money.jsx";
import { blockedReasons, ipBillRefusalText, refundRowStatusWords } from "./words.js";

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

/** What is still missing, one line each with a cross; or one tick when nothing is. */
function Checklist({ label, readyText, reasons }) {
  return (
    <Stack gap={4} aria-label={label}>
      {reasons.length === 0 ? (
        <Group gap={6}>
          <ThemeIcon size="sm" color="green" variant="light" radius="xl">
            <IconCheck size={12} aria-hidden="true" />
          </ThemeIcon>
          <Text size="sm">{readyText}</Text>
        </Group>
      ) : (
        reasons.map((r) => (
          <Group gap={6} key={r.code} wrap="nowrap" align="flex-start">
            <ThemeIcon size="sm" color="red" variant="light" radius="xl">
              <IconX size={12} aria-hidden="true" />
            </ThemeIcon>
            <Text size="sm">{r.text}</Text>
          </Group>
        ))
      )}
    </Stack>
  );
}

function Refusal({ error }) {
  if (!error) return null;
  const reasons = blockedReasons(error);
  return (
    <Alert color="red" role="alert">
      <Text size="sm">{ipBillRefusalText(error)}</Text>
      {reasons.length > 0 && (
        <List size="sm" mt={4}>
          {reasons.map((r) => (
            <List.Item key={r.code}>{r.text}</List.Item>
          ))}
        </List>
      )}
    </Alert>
  );
}

export function IpBillPage() {
  const { admissionId } = useParams();
  const valid = isUuid(admissionId);
  const query = useBillAccount(admissionId, { enabled: valid });
  const account = query.data?.account;
  const interim = useMakeInterimBill(admissionId);
  const final = useMakeFinalBill(admissionId);
  const gate = useIssueGatePass(admissionId);
  const gatePrint = usePrintGatePassData();
  const interimKey = useAttemptKey();
  const finalKey = useAttemptKey();
  const gateKey = useAttemptKey();
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState(null);
  const [printed, setPrinted] = useState(null);
  const { printing, print } = usePrint();
  const { can } = useAuth();

  const header = <PageHeader title={account ? `Inpatient bill ${account.ipNo}` : "Inpatient bill"} parents={[{ label: "Inpatient bills", to: "/billing/inpatient-bills" }]} current="Bill account" />;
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
  if (!account) {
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

  const { youCan, money, finalBill, readiness, gatePass, dischargeCredit } = account;
  // A void pass counts as none for issuing a new one (D8); the void line still shows.
  const livePass = gatePass && gatePass.status !== "VOID" ? gatePass : null;
  const inWard = account.status === "IN_WARD";
  const ended = account.status === "ENDED";
  // The server says whether a bill can be made: for an ended stay that is a LAMA, referral, death or absconding (a discharge cannot get a new bill).
  const mayBill = inWard || youCan.makeInterim || youCan.makeFinal || youCan.makeFinalAgain;
  const notCurrent = finalBill && account.finalBillCurrent === false;
  const current = finalBill && account.finalBillCurrent === true;
  const creditLive = dischargeCredit && (dischargeCredit.status === "PENDING" || dischargeCredit.status === "APPROVED");
  const base = `/billing/inpatient-bills/${admissionId}`;

  function doPrintGatePass() {
    gatePrint.mutate(
      { gatePassId: gatePass.id },
      {
        onSuccess: (data) => {
          setPrinted(data);
          queueMicrotask(() => print("gatepass"));
        },
      },
    );
  }

  return (
    <Stack maw={1100}>
      {header}
      <Text size="sm">
        <Text span fw={700}>
          {account.patient.fullName}
        </Text>
        , UHID{" "}
        <Text span ff="monospace" inherit>
          {formatUhid(account.patient.uhid)}
        </Text>
        . {account.ward?.name ? `${account.ward.name}${account.bed ? `, bed ${account.bed.code}` : ""}. ` : ""}
        {account.department?.name ? `${account.department.name}. ` : ""}Payer: {account.payer.kind === "PANEL" ? `Panel (${account.payer.priceList.name})` : "Cash"}. {admissionStatusWords(account.status)}.{" "}
        <Anchor component={Link} to={`/billing/deposits/${admissionId}`} size="sm">
          Deposits of this admission
        </Anchor>
      </Text>
      <Group gap="xs">
        {!account.pendingPayerChange && (
          <ChangePayerButton
            admissionId={admissionId}
            status={account.status}
            currentPriceListId={account.payer.priceListId ?? account.payer.priceList?.id ?? null}
            currentPayerType={account.payer.payerType ?? null}
            youCan={youCan.changePayer}
          />
        )}
      </Group>
      {account.pendingPayerChange && (
        <Alert color="blue" role="status" title="Payer change waiting">
          Payer change to {account.pendingPayerChange.toPriceList.name} waits for the billing head. Proposed by {account.pendingPayerChange.proposedBy.fullName} on{" "}
          {formatInstant(account.pendingPayerChange.proposedAt)}.{" "}
          <Anchor component={Link} to={`/approvals/${account.pendingPayerChange.approvalRequestId}`} size="sm">
            Open the request
          </Anchor>
        </Alert>
      )}
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {ended && !mayBill && (
        <Alert color="gray" role="status">
          The stay has ended, so no new bill is made. The bills can still be read and printed.
        </Alert>
      )}
      {account.exceptions?.unresolved > 0 && (
        <Alert color="orange" role="status" title="Charges with no amount yet">
          {account.exceptions.unresolved === 1 ? "One charge of this stay has no amount yet." : `${account.exceptions.unresolved} charges of this stay have no amount yet.`} They are not in the total below until they are priced.{" "}
          <Anchor component={Link} to="/billing/charge-exceptions" size="sm">
            Open Charge exceptions
          </Anchor>
        </Alert>
      )}

      <PackageCard admissionId={admissionId} account={account} />

      <InsuranceCard admissionId={admissionId} finalBill={finalBill} current={Boolean(current)} mayProposeCredit={Boolean(youCan.proposeCredit)} creditLive={Boolean(creditLive)} duePaise={money.duePaise} />

      {can(BILLING_PERMISSIONS.concessionRead, { hospitalWide: true }) && <ConcessionCard admissionId={admissionId} />}

      <Card withBorder aria-label="Charges so far">
        <Stack gap="sm">
          <Title order={3} size="h4">
            Charges so far
          </Title>
          <BillLines lines={account.lines} categories={account.categories} />
          <Group gap="xl">
            <Fact label="Charges">
              <SignedMoney paise={account.totals.chargesPaise} />
            </Fact>
            <Fact label="Reversals">
              <SignedMoney paise={account.totals.reversalsPaise} />
            </Fact>
            <Fact label="Medicine return credits">
              <SignedMoney paise={account.totals.creditsPaise} />
            </Fact>
            <Fact label="Discounts">
              <SignedMoney paise={account.totals.discountsPaise} />
            </Fact>
            {account.concessionsApprovedPaise > 0 && (
              <Fact label="Concession (part of the discounts)">
                <SignedMoney paise={account.concessionsApprovedPaise} />
              </Fact>
            )}
            <PackageTotals totals={account.totals} />
            <Fact label="Net charges">
              <SignedMoney paise={account.totals.netChargesPaise} fw={700} />
            </Fact>
          </Group>
        </Stack>
      </Card>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <Card withBorder aria-label="Money">
          <Stack gap="sm">
            <Title order={3} size="h4">
              Deposits and balance
            </Title>
            <Group gap="xl">
              <Fact label="Deposits taken">
                <SignedMoney paise={money.depositsPaise} />
              </Fact>
              <Fact label="Settlements taken">
                <SignedMoney paise={money.settlementsPaise} />
              </Fact>
              <Fact label="Deposits refunded">
                <SignedMoney paise={money.depositRefundsPaidPaise} />
              </Fact>
            </Group>
            <Group gap="xl" align="flex-end">
              <Fact label="Balance (negative: the patient owes)">
                <SignedMoney paise={money.balancePaise} fz={24} fw={800} />
              </Fact>
              {money.duePaise > 0 && (
                <Fact label="Amount due">
                  <Money paise={money.duePaise} fw={700} />
                </Fact>
              )}
              {money.creditPaise > 0 && (
                <Fact label="Deposit to refund">
                  <Money paise={money.creditPaise} fw={700} />
                </Fact>
              )}
            </Group>
            {account.receipts.length > 0 && (
              <Table aria-label="Receipts" fz="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Receipt</Table.Th>
                    <Table.Th>Kind</Table.Th>
                    <Table.Th>Taken</Table.Th>
                    <Table.Th ta="right">Amount</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {account.receipts.map((r) => (
                    <Table.Tr key={r.id}>
                      <Table.Td ff="monospace">{r.number}</Table.Td>
                      <Table.Td>{r.kind === "SETTLEMENT" ? "Settlement" : "Deposit"}</Table.Td>
                      <Table.Td>{formatInstant(r.receivedAt)}</Table.Td>
                      <Table.Td ta="right">
                        <Money paise={r.amountPaise} />
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
            {account.refunds.length > 0 && (
              <Stack gap={2} aria-label="Refunds">
                {account.refunds.map((r) => (
                  <Text size="sm" key={r.id}>
                    Refund <Money paise={r.amountPaise} />: {refundRowStatusWords(r.status)}
                    {r.number ? ` (${r.number})` : ""}
                  </Text>
                ))}
              </Stack>
            )}
          </Stack>
        </Card>

        <Card withBorder aria-label="Bills">
          <Stack gap="sm">
            <Title order={3} size="h4">
              Bills
            </Title>
            {account.interimBills.length === 0 && !finalBill && account.finalBillHistory.length === 0 && (
              <Text size="sm" c="dimmed" role="status">
                No bill has been made yet.
              </Text>
            )}
            {account.interimBills.map((b) => (
              <Group key={b.id} gap="xs" justify="space-between">
                <Text size="sm">
                  {IP_BILL_KIND_LABELS.INTERIM} {b.number}, {formatInstant(b.madeAt)}
                  {b.madeBySystem && b.madeOnDay ? `. ${systemInterimText(b.madeOnDay)}` : ""}
                </Text>
                <Anchor component={Link} to={`${base}/bills/${b.id}`} size="sm" aria-label={`Open interim bill ${b.number}`}>
                  Open
                </Anchor>
              </Group>
            ))}
            {finalBill && (
              <Stack gap={4} aria-label="Final bill">
                <Group gap="xs" justify="space-between">
                  <Group gap={6}>
                    <Text size="sm" fw={600}>
                      {IP_BILL_KIND_LABELS.FINAL} {finalBill.number}
                    </Text>
                    {current && (
                      <Badge color="green" variant="light">
                        Current
                      </Badge>
                    )}
                    {notCurrent && (
                      <Badge color="orange" variant="light">
                        Not current
                      </Badge>
                    )}
                  </Group>
                  <Anchor component={Link} to={`${base}/bills/${finalBill.id}`} size="sm" aria-label={`Open final bill ${finalBill.number}`}>
                    Open
                  </Anchor>
                </Group>
                <Text size="xs" c="dimmed">
                  Made {formatInstant(finalBill.madeAt)} by {finalBill.madeBy.fullName}
                </Text>
                {notCurrent && (
                  <Alert color="orange" role="status">
                    {CHARGES_AFTER_BILL_TEXT}
                  </Alert>
                )}
              </Stack>
            )}
            {account.finalBillHistory.map((b) => (
              <Text size="xs" c="dimmed" key={b.id}>
                {b.number} was replaced{b.supersededBy ? ` by ${b.supersededBy.number}` : ""}
                {b.reason ? `: ${b.reason}` : ""}
              </Text>
            ))}
            {mayBill && !finalBill && (
              <Stack gap="xs">
                <Text size="sm" fw={600}>
                  Before the final bill
                </Text>
                <Checklist label="Before the final bill" readyText="Ready: the final bill can be made" reasons={readiness.finalBill.reasons} />
              </Stack>
            )}
            {mayBill && notCurrent && <Checklist label="Before the final bill" readyText="Ready: the final bill can be made again" reasons={readiness.finalBill.reasons} />}
            <Group>
              {youCan.makeInterim && mayBill && (
                <Button
                  variant="default"
                  loading={interim.isPending}
                  onClick={() => {
                    const body = {};
                    interim.mutate({ body, idempotencyKey: interimKey.keyFor(body) }, { onSuccess: ({ bill }) => setNotice(`Interim bill ${bill.number} was made. Open it to print.`) });
                  }}
                >
                  Make interim bill
                </Button>
              )}
              {youCan.makeFinal && mayBill && !finalBill && (
                <Button
                  loading={final.isPending}
                  onClick={() => {
                    const body = {};
                    final.mutate({ body, idempotencyKey: finalKey.keyFor(body) }, { onSuccess: ({ bill }) => setNotice(`Final bill ${bill.number} was made.`) });
                  }}
                >
                  Make final bill
                </Button>
              )}
              {youCan.makeFinalAgain && mayBill && notCurrent && (
                <Button color="orange" onClick={() => setDialog("again")}>
                  Make final bill again
                </Button>
              )}
            </Group>
            <Refusal error={interim.error} />
            <Refusal error={final.error} />
          </Stack>
        </Card>
      </SimpleGrid>

      <Card withBorder aria-label="Settlement and gate pass">
        <Stack gap="sm">
          <Title order={3} size="h4">
            Settlement and gate pass
          </Title>
          {!current && (
            <Text size="sm" c="dimmed">
              {finalBill ? "Settlement, refund and the gate pass wait for a current final bill." : "Settlement, refund and the gate pass come after the final bill."}
            </Text>
          )}
          {current && money.duePaise > 0 && (
            <Text size="sm">
              The patient owes <Money paise={money.duePaise} fw={700} />.
            </Text>
          )}
          {current && money.creditPaise > 0 && (
            <Text size="sm">
              The patient is in credit by <Money paise={money.creditPaise} fw={700} />
              {account.refundRequested ? ". The refund is requested." : "."}
            </Text>
          )}
          {dischargeCredit && (
            <Text size="sm" aria-label="Discharge credit">
              Discharge credit <Money paise={dischargeCredit.amountPaise} />, {DISCHARGE_CREDIT_REASON_LABELS[dischargeCredit.reason]}
              {dischargeCredit.payerReference ? ` (reference ${dischargeCredit.payerReference})` : ""}: {DISCHARGE_CREDIT_STATUS_LABELS[dischargeCredit.status]}
            </Text>
          )}
          <Group>
            {current && youCan.collectSettlement && money.duePaise > 0 && <Button onClick={() => setDialog("settlement")}>Collect settlement</Button>}
            {current && youCan.requestRefund && money.creditPaise > 0 && !account.refundRequested && (
              <Button variant="default" onClick={() => setDialog("refund")}>
                Request refund
              </Button>
            )}
            {current && youCan.proposeCredit && money.duePaise > 0 && !creditLive && (
              <Button variant="default" onClick={() => setDialog("credit")}>
                Propose discharge credit
              </Button>
            )}
          </Group>
          {current && youCan.collectSettlement === false && money.duePaise > 0 && (
            <Text size="xs" c="dimmed">
              Settlement is collected by the cashier in their own open session.
            </Text>
          )}

          {inWard && !livePass && finalBill && (
            <Stack gap="xs">
              <Text size="sm" fw={600}>
                Before the gate pass
              </Text>
              <Checklist label="Before the gate pass" readyText="Ready: the gate pass can be issued" reasons={readiness.gatePass.reasons} />
            </Stack>
          )}
          {gatePass && (
            <Group gap="xs" aria-label="Gate pass">
              <Text size="sm">
                Gate pass{" "}
                <Text span ff="monospace" fw={700} inherit>
                  {gatePass.number}
                </Text>
                :
              </Text>
              <Badge color={gatePass.status === "VOID" ? "red" : gatePass.status === "USED" ? "gray" : "green"} variant="light">
                {GATE_PASS_STATUS_LABELS[gatePass.status]}
              </Badge>
              <Text size="xs" c="dimmed">
                Issued {formatInstant(gatePass.issuedAt)} by {gatePass.issuedBy.fullName}
              </Text>
            </Group>
          )}
          {gatePass?.status === "VOID" && (
            <Alert color="orange" role="status">
              The final bill is no longer current: make the final bill again, then issue a new gate pass.
            </Alert>
          )}
          <Group>
            {youCan.issueGatePass && inWard && current && !livePass && (
              <Button
                loading={gate.isPending}
                disabled={!readiness.gatePass.ready}
                onClick={() => {
                  const body = { finalBillId: finalBill.id };
                  gate.mutate({ body, idempotencyKey: gateKey.keyFor(body) }, { onSuccess: ({ gatePass: pass }) => setNotice(`Gate pass ${pass.number} was issued. Print it for the patient.`) });
                }}
              >
                Issue gate pass
              </Button>
            )}
            {gatePass && gatePass.status !== "VOID" && youCan.print && (
              <Button variant="default" leftSection={<IconPrinter size={16} aria-hidden="true" />} loading={gatePrint.isPending} onClick={doPrintGatePass}>
                Print gate pass
              </Button>
            )}
          </Group>
          <Refusal error={gate.error} />
          <Refusal error={gatePrint.error} />
        </Stack>
      </Card>

      {dialog === "again" && finalBill && <FinalAgainDialog admissionId={admissionId} bill={finalBill} onClose={() => setDialog(null)} />}
      {dialog === "settlement" && finalBill && (
        <SettlementDialog
          admissionId={admissionId}
          bill={finalBill}
          duePaise={money.duePaise}
          onClose={() => setDialog(null)}
          onDone={({ receipt }) => {
            setDialog(null);
            setNotice(`Settlement receipt ${receipt?.receiptNo ?? receipt?.number ?? ""} was taken.`.replace("  ", " "));
          }}
        />
      )}
      {dialog === "refund" && finalBill && (
        <RefundRequestDialog
          admissionId={admissionId}
          bill={finalBill}
          creditPaise={money.creditPaise}
          ended={account.end ? account.end.kind === "DEATH" : ended}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setNotice("The refund was sent to the billing head for approval.");
          }}
        />
      )}
      {dialog === "credit" && finalBill && (
        <CreditDialog
          admissionId={admissionId}
          bill={finalBill}
          duePaise={money.duePaise}
          payerKind={account.payer.kind}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setNotice("The discharge credit was sent for approval.");
          }}
        />
      )}
      {printing === "gatepass" && printed && (
        <PrintRoot>
          <GatePassSlip print={printed} />
        </PrintRoot>
      )}
    </Stack>
  );
}
