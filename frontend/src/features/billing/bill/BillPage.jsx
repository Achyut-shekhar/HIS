// The OPD bill of one visit (/opd/visits/:id/bill, GET /opd/visits/:id/bill),
// for the cashier and the billing roles: every charge (the consultation and
// each test or procedure), cancelled ones as reversals, the receipts, and the
// totals with what is still due. Print bill prints it (shared/print.jsx):
// nothing about the patient goes in the address. It is a statement computed
// from charges and receipts; the receipts are the numbered money documents.
import { useState } from "react";
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from "@mantine/core";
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
import { useAuth } from "../../platform/auth/index.js";
import { CASHIER } from "../crumbs.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { useVisitBill } from "../payments.queries.js";
import { payerWords } from "../../opd/index.js";
import { ProposeDiscountDialog } from "../adjustments/ProposeDiscountDialog.jsx";
import { ProposeRefundDialog } from "../adjustments/ProposeRefundDialog.jsx";
import {
  billKindWords,
  discountLineWords,
  discountReasonWords,
  entryTypeWords,
  paymentModeWords,
  refundLineWords,
} from "../words.js";
import { BillSlip } from "./BillSlip.jsx";

// Badge colours (theme.test.js reads literals from a const map in the file).
const STATUS_COLOUR = {
  PENDING: "orange",
  APPROVED: "blue",
  PAID: "green",
  REJECTED: "red",
  WITHDRAWN: "gray",
};

/** Whether the bill has a reversal of this charge (the line was cancelled). */
const isReversed = (lines, chargeId) =>
  lines.some((l) => l.chargeId === chargeId && l.entryType === "REVERSAL");

function LineState({ line }) {
  const discount = discountLineWords(line.discount);
  const refund = refundLineWords(line.refund);
  if (!discount && !refund) return <Text size="sm">-</Text>;
  return (
    <Stack gap={2}>
      {discount && (
        <div>
          <Badge color={STATUS_COLOUR[line.discount.status]} variant="light">
            {discount}
          </Badge>
          <Text size="xs" c="dimmed">
            <Money paise={line.discount.amountPaise} />,{" "}
            {discountReasonWords(line.discount.reasonCode)}
          </Text>
        </div>
      )}
      {refund && (
        <Badge color={STATUS_COLOUR[line.refund.status]} variant="light">
          {refund}
        </Badge>
      )}
    </Stack>
  );
}

function Total({ label, paise, strong = false }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Money
        paise={paise}
        fw={strong ? 800 : 600}
        fz={strong ? 22 : undefined}
      />
    </div>
  );
}

export function BillPage() {
  const { visitId } = useParams();
  const valid = isUuid(visitId);
  const query = useVisitBill(visitId, { enabled: valid });
  const { can } = useAuth();
  const { printing, print } = usePrint();
  const bill = query.data;
  const mayCollect = can(BILLING_PERMISSIONS.paymentCollect, {
    hospitalWide: true,
  });
  const mayDiscount = can(BILLING_PERMISSIONS.discountPropose, {
    hospitalWide: true,
  });
  const mayRefund = can(BILLING_PERMISSIONS.refundPropose, {
    hospitalWide: true,
  });
  const [dialog, setDialog] = useState(null); // { kind: "discount" | "refund", line }
  const [sent, setSent] = useState(null);

  const header = (
    <PageHeader
      title="OPD bill"
      parents={mayCollect ? [CASHIER] : []}
      action={
        bill && (
          <Button
            leftSection={<IconPrinter size={16} aria-hidden="true" />}
            onClick={() => print("bill")}
          >
            Print bill
          </Button>
        )
      }
    />
  );

  if (
    !valid ||
    query.error?.code === PROBLEM.NOT_FOUND ||
    query.error?.code === PROBLEM.VALIDATION_FAILED
  ) {
    return (
      <Stack maw={1000}>
        {header}
        <Alert color="gray" role="status" maw={520}>
          There is no bill at this address. Open it from the visit.
        </Alert>
      </Stack>
    );
  }
  if (!bill) {
    return (
      <Stack maw={1000}>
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

  const { visit, lines = [], receipts = [], totals } = bill;
  const cashVisit = visit.payer?.kind === "CASH";
  const hasActions = mayDiscount || mayRefund;
  const live = (x) =>
    x &&
    (x.status === "PENDING" || x.status === "APPROVED" || x.status === "PAID");
  /** The proposals this line may take now. */
  function actionsOf(l) {
    if (
      l.entryType !== "CHARGE" ||
      isReversed(lines, l.chargeId) ||
      (l.kind !== "CONSULTATION" && l.kind !== "ORDER") ||
      live(l.refund)
    )
      return {};
    const paid = Boolean(l.paid);
    return {
      discount:
        mayDiscount &&
        cashVisit &&
        !paid &&
        l.amountPaise > 0 &&
        !live(l.discount),
      refund: mayRefund && paid,
    };
  }
  return (
    <Stack maw={1000}>
      {header}
      <Card withBorder>
        <Stack gap="xs">
          <Group justify="space-between" align="flex-start">
            <div>
              <Text fw={700}>{visit.patient?.fullName}</Text>
              <Text size="sm" c="dimmed">
                UHID{" "}
                <Text span ff="monospace" inherit>
                  {formatUhid(visit.patient?.uhid)}
                </Text>
              </Text>
            </div>
            <div>
              <Text size="sm">
                Visit no.{" "}
                <Text span ff="monospace" inherit>
                  {visit.visitNo}
                </Text>
                , {formatDay(visit.serviceDate)}
              </Text>
              <Text size="sm">
                {visit.doctor?.fullName}
                {visit.department?.name ? ` (${visit.department.name})` : ""}
              </Text>
              {visit.payer && (
                <Text size="sm">Payer: {payerWords(visit.payer)}</Text>
              )}
            </div>
          </Group>
          <Anchor component={Link} to={`/opd/visits/${visitId}`} size="sm">
            Open the visit
          </Anchor>
        </Stack>
      </Card>

      <Card withBorder aria-label="Charges">
        <Stack gap="sm">
          {sent && (
            <Alert
              color="green"
              role="status"
              withCloseButton
              onClose={() => setSent(null)}
            >
              {sent}
            </Alert>
          )}
          <Title order={3} size="h4">
            Charges
          </Title>
          {lines.length === 0 ? (
            <Text c="dimmed" role="status">
              Nothing has been charged in this visit.
            </Text>
          ) : (
            <Table striped aria-label="Charges">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Item</Table.Th>
                  <Table.Th>Kind</Table.Th>
                  <Table.Th>Entry</Table.Th>
                  <Table.Th ta="right">Amount</Table.Th>
                  <Table.Th ta="right">To pay</Table.Th>
                  <Table.Th>Discount or refund</Table.Th>
                  <Table.Th>Paid on receipt</Table.Th>
                  {hasActions && <Table.Th aria-label="Actions" />}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {lines.map((l) => {
                  const can2 = actionsOf(l);
                  return (
                    <Table.Tr key={`${l.chargeId}-${l.entryType}`}>
                      <Table.Td>{l.name}</Table.Td>
                      <Table.Td>{billKindWords(l.kind)}</Table.Td>
                      <Table.Td>{entryTypeWords(l.entryType)}</Table.Td>
                      <Table.Td ta="right">
                        <Money paise={l.amountPaise} />
                      </Table.Td>
                      <Table.Td ta="right">
                        <Money
                          paise={
                            l.entryType === "CHARGE"
                              ? (l.payablePaise ?? l.amountPaise)
                              : l.amountPaise
                          }
                        />
                      </Table.Td>
                      <Table.Td>
                        <LineState line={l} />
                      </Table.Td>
                      <Table.Td>{l.paid?.receiptNo ?? "-"}</Table.Td>
                      {hasActions && (
                        <Table.Td>
                          <Group gap="xs" wrap="nowrap">
                            {can2.discount && (
                              <Button
                                size="xs"
                                variant="default"
                                aria-label={`Propose discount on ${l.name}`}
                                onClick={() =>
                                  setDialog({ kind: "discount", line: l })
                                }
                              >
                                Propose discount
                              </Button>
                            )}
                            {can2.refund && (
                              <Button
                                size="xs"
                                variant="default"
                                aria-label={`Propose refund of ${l.name}`}
                                onClick={() =>
                                  setDialog({ kind: "refund", line: l })
                                }
                              >
                                Propose refund
                              </Button>
                            )}
                          </Group>
                        </Table.Td>
                      )}
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Card>

      <Card withBorder aria-label="Receipts">
        <Stack gap="sm">
          <Title order={3} size="h4">
            Receipts
          </Title>
          {receipts.length === 0 ? (
            <Text c="dimmed" role="status">
              No payment has been taken yet.
            </Text>
          ) : (
            <Table striped aria-label="Receipts">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Receipt no.</Table.Th>
                  <Table.Th>When</Table.Th>
                  <Table.Th>Paid by</Table.Th>
                  <Table.Th ta="right">Amount</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {receipts.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td ff="monospace">
                      {mayCollect && isUuid(r.id) ? (
                        <Anchor
                          component={Link}
                          to={`/billing/cashier/receipts/${r.id}`}
                        >
                          {r.receiptNo}
                        </Anchor>
                      ) : (
                        r.receiptNo
                      )}
                    </Table.Td>
                    <Table.Td>{formatInstant(r.createdAt)}</Table.Td>
                    <Table.Td>{paymentModeWords(r.mode)}</Table.Td>
                    <Table.Td ta="right">
                      <Money paise={r.amountPaise} />
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Card>

      <Card withBorder aria-label="Totals">
        <SimpleGrid cols={{ base: 2, sm: 5 }} spacing="sm">
          <Total label="Charged" paise={totals.chargedPaise} />
          <Total label="Cancelled (reversed)" paise={totals.reversedPaise} />
          <Total label="Billed to the panel" paise={totals.panelPaise} />
          <Total label="Paid" paise={totals.paidPaise} />
          <Total label="Still due" paise={totals.duePaise} strong />
        </SimpleGrid>
      </Card>
      {dialog?.kind === "discount" && (
        <ProposeDiscountDialog
          line={dialog.line}
          patientName={visit.patient?.fullName}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setSent(
              "The discount was sent to the billing head for approval. The cashier collects the lower amount once it is approved.",
            );
          }}
        />
      )}
      {dialog?.kind === "refund" && (
        <ProposeRefundDialog
          line={dialog.line}
          patientName={visit.patient?.fullName}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setSent(
              "The refund was sent to the billing head for approval. The cashier pays it out once it is approved.",
            );
          }}
        />
      )}
      {printing === "bill" && (
        <PrintRoot>
          <BillSlip bill={bill} />
        </PrintRoot>
      )}
    </Stack>
  );
}
