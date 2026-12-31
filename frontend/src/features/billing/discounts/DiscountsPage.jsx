// Discounts (/billing/discounts). Slice 28: the monthly report (GET /billing/discounts/report, by approval date): OPD discounts, inpatient
// concessions, claim write-offs and deductions, with totals by kind, reason, approver role and department, the count above an approver's
// limit (must be 0) and a Download (CSV). A month by default; "Custom dates" keeps the date range. Below it, the discounts proposed in the
// same dates with their status (POST /billing/discounts/search), where a waiting one can be withdrawn by the billing executive who may propose.
import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  SegmentedControl,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { DISCOUNT_KIND_LABELS, isMonthText, monthRange } from "@his/shared/billing-control-rules";
import { discountReportQuery } from "@his/shared/contracts/billing-controls";
import { hospitalDate, isDateOnly } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { saveTextFile } from "../../../shared/save-file.js";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useDiscounts, useWithdrawDiscount } from "../adjustments.queries.js";
import { DateRange } from "../adjustments/DateRange.jsx";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { useDiscountReport, useDiscountReportDownload } from "../reports/reports.queries.js";
import {
  adjustmentRefusalText,
  discountReasonWords,
  discountStatusWords,
} from "../words.js";

// Badge colours (theme.test.js reads literals from a const map in the file).
const STATUS_COLOUR = {
  PENDING: "orange",
  APPROVED: "blue",
  PAID: "green",
  REJECTED: "red",
  WITHDRAWN: "gray",
};

const thisMonth = () => hospitalDate().slice(0, 7);
const KIND_WORDS = (kind) => DISCOUNT_KIND_LABELS[kind] ?? "Other";
const LIMIT_WORDS = (limitPaise) => (limitPaise === null ? "No limit" : <Money paise={limitPaise} />);

/** The period asked for: a month, or the custom dates; `valid` says whether the report can be asked. */
function periodOf(mode, month, from, to) {
  if (mode === "month") return { period: { month }, valid: isMonthText(month) };
  return { period: { from, to }, valid: discountReportQuery.safeParse({ from, to }).success };
}

function Stat({ label, children, red = false }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      {red ? (
        <Text fw={700} size="lg" c="red.8">
          {children}
        </Text>
      ) : (
        <Text fw={700} size="lg">
          {children}
        </Text>
      )}
    </div>
  );
}

function TotalsTable({ label, firstHead, rows, withLimit = false }) {
  return (
    <Card withBorder aria-label={label}>
      <Stack gap="xs">
        <Title order={3} size="h4">
          {label}
        </Title>
        {rows.length === 0 ? (
          <Text c="dimmed" size="sm">
            None in this period.
          </Text>
        ) : (
          <Table aria-label={label}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{firstHead}</Table.Th>
                <Table.Th ta="right">Count</Table.Th>
                <Table.Th ta="right">Amount</Table.Th>
                {withLimit && <Table.Th ta="right">Above limit</Table.Th>}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.key}>
                  <Table.Td>{r.name}</Table.Td>
                  <Table.Td ta="right">{r.count}</Table.Td>
                  <Table.Td ta="right">
                    <Money paise={r.amountPaise} />
                  </Table.Td>
                  {withLimit && <Table.Td ta="right">{r.aboveLimitCount}</Table.Td>}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Card>
  );
}

function ReportView({ report }) {
  const { totals } = report;
  return (
    <Stack>
      <Group gap="xl" aria-label="Report summary">
        <Stat label="Approved">{totals.count}</Stat>
        <Stat label="Total amount">
          <Money paise={totals.amountPaise} />
        </Stat>
        <Stat label="Above the approver's limit" red={report.aboveLimitCount > 0}>
          {report.aboveLimitCount}
        </Stat>
      </Group>
      {report.aboveLimitCount > 0 ? (
        <Alert color="red" role="alert">
          {report.aboveLimitCount === 1 ? "1 approval is" : `${report.aboveLimitCount} approvals are`} above the approver's limit. This should be 0. Tell the medical superintendent and IT.
        </Alert>
      ) : (
        <Text size="sm" c="dimmed" role="status">
          None approved above the approver's limit.
        </Text>
      )}
      {totals.count === 0 ? (
        <Alert color="gray" role="status">
          Nothing was approved in this period.
        </Alert>
      ) : (
        <>
          <Group align="flex-start" grow>
            <TotalsTable label="Totals by kind" firstHead="Kind" rows={totals.byKind.map((k) => ({ key: k.kind, name: KIND_WORDS(k.kind), ...k }))} />
            <TotalsTable label="Totals by reason" firstHead="Reason" rows={totals.byReason.map((t) => ({ key: t.reasonCode, name: t.reasonName, ...t }))} />
          </Group>
          <Group align="flex-start" grow>
            <TotalsTable label="Totals by approver role" firstHead="Approver role" withLimit rows={totals.byApproverRole.map((r) => ({ key: r.roleCode, name: r.roleName, ...r }))} />
            <TotalsTable
              label="Totals by department"
              firstHead="Department"
              rows={totals.byDepartment.map((d) => ({ key: d.departmentCode ?? "none", name: d.departmentName ?? "No department", ...d }))}
            />
          </Group>
          <Table striped aria-label="Approved discounts">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Approved on</Table.Th>
                <Table.Th>Kind</Table.Th>
                <Table.Th>Number</Table.Th>
                <Table.Th>Department</Table.Th>
                <Table.Th>Reason</Table.Th>
                <Table.Th ta="right">Amount</Table.Th>
                <Table.Th>Proposed by</Table.Th>
                <Table.Th>Approved by</Table.Th>
                <Table.Th ta="right">Limit</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {report.rows.map((r) => (
                <Table.Tr key={`${r.kind}-${r.id}`}>
                  <Table.Td>{formatDay(r.date)}</Table.Td>
                  <Table.Td>{KIND_WORDS(r.kind)}</Table.Td>
                  <Table.Td ff="monospace">{r.number}</Table.Td>
                  <Table.Td>{r.department?.name ?? "-"}</Table.Td>
                  <Table.Td>{r.reasonName}</Table.Td>
                  <Table.Td ta="right">
                    <Money paise={r.amountPaise} />
                  </Table.Td>
                  <Table.Td>{r.proposedBy.username}</Table.Td>
                  <Table.Td>
                    {r.approvedBy.username}
                    <Text size="xs" c="dimmed">
                      {r.approvedBy.roleCode.replaceAll("_", " ")}
                    </Text>
                  </Table.Td>
                  <Table.Td ta="right">
                    {r.approvedBy.roleCode === "" ? "-" : r.hasLimit === false || (r.hasLimit === undefined && r.aboveLimit && r.limitPaise === null) ? "No limit row" : LIMIT_WORDS(r.limitPaise)}
                    {r.aboveLimit && (
                      <Badge color="red" variant="light" ml={6}>
                        Above limit
                      </Badge>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </>
      )}
    </Stack>
  );
}

function DownloadButton({ period, disabled }) {
  const download = useDiscountReportDownload();
  const name = period.month ? `discounts-${period.month}.csv` : `discounts-${period.from}-to-${period.to}.csv`;
  return (
    <Stack gap={4} align="flex-start">
      <Button variant="default" disabled={disabled} loading={download.isPending} onClick={() => download.mutate(period, { onSuccess: (text) => saveTextFile(name, text) })}>
        Download
      </Button>
      {download.error && (
        <Text size="sm" c="red.8" role="alert">
          {describeError(download.error).message}
        </Text>
      )}
    </Stack>
  );
}

export function DiscountsPage() {
  const { can } = useAuth();
  const [mode, setMode] = useState("month");
  const [month, setMonth] = useState(thisMonth);
  const [from, setFrom] = useState(() => `${thisMonth()}-01`);
  const [to, setTo] = useState(() => hospitalDate());
  const { period, valid } = periodOf(mode, month, from, to);
  const report = useDiscountReport(period, { enabled: valid });
  // The proposals below cover the same dates (a month so far, never past today).
  const proposalDates = !valid ? null : mode === "month" ? { from: monthRange(month).from, to: monthRange(month).to < hospitalDate() ? monthRange(month).to : hospitalDate() } : { from, to };
  const listed = proposalDates !== null && proposalDates.from <= proposalDates.to;
  const query = useDiscounts({ from: proposalDates?.from, to: proposalDates?.to, enabled: listed });
  const withdraw = useWithdrawDiscount();
  const mayWithdraw = can(BILLING_PERMISSIONS.discountPropose, {
    hospitalWide: true,
  });
  const rows = (query.data?.pages ?? []).flatMap((p) => p.discounts ?? []);
  return (
    <Stack maw={1200}>
      <PageHeader title="Discounts">
        <Text size="sm" c="dimmed">
          What was approved in the month: discounts on outpatient charges, inpatient concessions and claim write-offs and deductions, by the day they were
          approved. Below it, the discounts proposed in the same dates. Only approved ones lower what a patient pays.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <SegmentedControl
          aria-label="Report period"
          value={mode}
          onChange={setMode}
          data={[
            { value: "month", label: "Month" },
            { value: "custom", label: "Custom dates" },
          ]}
        />
        {mode === "month" ? (
          <TextInput type="month" label="Month" name="month" w={200} value={month} error={isMonthText(month) ? null : "Choose a month"} onChange={(e) => setMonth(e.currentTarget.value)} />
        ) : (
          <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
        )}
        <DownloadButton period={period} disabled={!valid || !report.isSuccess} />
      </Group>
      {mode === "custom" && !valid && isDateOnly(from) && isDateOnly(to) && from <= to && (
        <Text size="sm" c="red.8" role="alert">
          Choose at most 366 days.
        </Text>
      )}
      {valid && report.isLoading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {report.isError && !report.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(report.error).message}</Text>
            <Button size="xs" onClick={() => report.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {valid && report.data && <ReportView report={report.data} />}
      <Title order={2} size="h3" mt="md">
        Discounts proposed in these dates
      </Title>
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
      {listed && query.isSuccess && rows.length === 0 && (
        <Alert color="gray" role="status">
          No discount was proposed in these dates.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table striped aria-label="Discounts">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Proposed</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Line</Table.Th>
              <Table.Th>Reason</Table.Th>
              <Table.Th ta="right">Discount</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Proposed by</Table.Th>
              {mayWithdraw && <Table.Th aria-label="Actions" />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((d) => (
              <Table.Tr key={d.id}>
                <Table.Td>{formatDay(d.visit?.serviceDate)}</Table.Td>
                <Table.Td>
                  <Text size="sm" fw={600}>
                    {d.patient?.fullName}
                  </Text>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {formatUhid(d.patient?.uhid)}
                  </Text>
                </Table.Td>
                <Table.Td>{d.charge?.name}</Table.Td>
                <Table.Td>
                  {discountReasonWords(d.reason?.code)}
                  {d.note && (
                    <Text size="xs" c="dimmed">
                      {d.note}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td ta="right">
                  <Money paise={d.amountPaise} />
                </Table.Td>
                <Table.Td>
                  <Badge
                    color={STATUS_COLOUR[d.status] ?? "gray"}
                    variant="light"
                  >
                    {discountStatusWords(d.status)}
                  </Badge>
                </Table.Td>
                <Table.Td>{d.proposedBy?.displayName}</Table.Td>
                {mayWithdraw && (
                  <Table.Td>
                    {d.status === "PENDING" && d.mine !== false && (
                      <Button
                        size="xs"
                        variant="default"
                        loading={
                          withdraw.isPending && withdraw.variables?.id === d.id
                        }
                        aria-label={`Withdraw the discount for ${d.patient?.fullName}`}
                        onClick={() =>
                          withdraw.mutate({ id: d.id, version: d.version })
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
