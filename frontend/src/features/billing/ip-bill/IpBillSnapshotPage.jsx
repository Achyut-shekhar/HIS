// One frozen bill (/billing/inpatient-bills/:admissionId/bills/:billId): an interim or final bill as it was when it was made, with Print.
// A snapshot is never recomputed. Print fetches the print data (the server writes an access record) and opens the browser's print.
import { useState } from "react";
import { Alert, Badge, Button, Center, Group, Loader, Stack, Text } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { useParams } from "react-router";
import { IP_BILL_KIND_LABELS, IP_BILL_STATUS_LABELS, PACKAGES_NOT_SET_UP_TEXT } from "@his/shared/contracts/discharge";
import { PROBLEM } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { PackageSummary } from "../packages/PackageSummary.jsx";
import { PackageTotals } from "../packages/PackageTotals.jsx";
import { BillLines } from "./BillLines.jsx";
import { IpBillSlip } from "./IpBillSlip.jsx";
import { useIpBill, usePrintBillData } from "./ip-bill.queries.js";
import { SignedMoney } from "./signed-money.jsx";
import { madeLine } from "./system-bill.js";
import { ipBillRefusalText } from "./words.js";

export function IpBillSnapshotPage() {
  const { admissionId, billId } = useParams();
  const valid = isUuid(billId) && isUuid(admissionId);
  const query = useIpBill(billId, { enabled: valid });
  const { can } = useAuth();
  const { printing, print } = usePrint();
  const printData = usePrintBillData();
  const [printed, setPrinted] = useState(null);
  const bill = query.data?.bill;
  const parents = [
    { label: "Inpatient bills", to: "/billing/inpatient-bills" },
    { label: "Bill account", to: `/billing/inpatient-bills/${admissionId}` },
  ];
  function doPrint() {
    printData.mutate(
      { billId },
      {
        onSuccess: (data) => {
          setPrinted(data);
          queueMicrotask(() => print("bill"));
        },
      },
    );
  }
  const header = (
    <PageHeader
      title={bill ? `${IP_BILL_KIND_LABELS[bill.kind]} ${bill.number}` : "Bill"}
      parents={valid ? parents : [{ label: "Inpatient bills", to: "/billing/inpatient-bills" }]}
      current="Bill"
      action={
        bill && can(BILLING_PERMISSIONS.ipBillRead, { hospitalWide: true }) && (
          <Button leftSection={<IconPrinter size={16} aria-hidden="true" />} loading={printData.isPending} onClick={doPrint}>
            Print
          </Button>
        )
      }
    />
  );
  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        {header}
        <Alert color="gray" role="status" maw={520}>
          There is no bill at this address.
        </Alert>
      </Stack>
    );
  }
  if (!bill) {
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
  return (
    <Stack maw={1000}>
      {header}
      <Group gap="sm">
        <Text size="sm">
          <Text span fw={700}>
            {bill.patient.fullName}
          </Text>
          , UHID {formatUhid(bill.patient.uhid)}, IP number {bill.ipNo}
        </Text>
        <Badge variant="light" color={bill.status === "LIVE" ? "green" : "gray"}>
          {IP_BILL_STATUS_LABELS[bill.status]}
        </Badge>
        {bill.kind === "FINAL" && bill.current === false && (
          <Badge variant="light" color="orange">
            Not current
          </Badge>
        )}
      </Group>
      <Text size="sm">
        {madeLine(bill)}
        {bill.billedThrough ? `. Billed through ${formatDay(bill.billedThrough)}` : ""}. Payer: {bill.payer.kind === "PANEL" ? `Panel (${bill.payer.priceList.name})` : "Cash"}.
        {bill.supersededBy ? ` Replaced by ${bill.supersededBy.number}.` : ""}
        {bill.reason ? ` Reason: ${bill.reason}` : ""}
      </Text>
      <BillLines lines={bill.lines} categories={bill.categories} label="Bill lines" />
      <Group gap="xl">
        <PackageTotals totals={bill.totals} />
        <Text size="sm">
          Total charges <SignedMoney paise={bill.totalPaise} fw={700} />
        </Text>
        <Text size="sm">
          Deposits <SignedMoney paise={bill.depositsPaise} />
        </Text>
        <Text size="sm">
          Settlements <SignedMoney paise={bill.settlementsPaise} />
        </Text>
        {bill.amountDuePaise > 0 && (
          <Text size="sm">
            Amount due <SignedMoney paise={bill.amountDuePaise} fw={700} />
          </Text>
        )}
        {bill.depositToRefundPaise > 0 && (
          <Text size="sm">
            Deposit to refund <SignedMoney paise={bill.depositToRefundPaise} fw={700} />
          </Text>
        )}
      </Group>
      <PackageSummary bill={bill} />
      {bill.kind === "INTERIM" && !bill.package && (
        <Text size="sm" c="dimmed">
          {bill.packagesText ?? PACKAGES_NOT_SET_UP_TEXT}
        </Text>
      )}
      {printData.error && (
        <Alert color="red" role="alert">
          {ipBillRefusalText(printData.error)}
        </Alert>
      )}
      {printing === "bill" && printed && (
        <PrintRoot>
          <IpBillSlip print={printed} />
        </PrintRoot>
      )}
    </Stack>
  );
}
