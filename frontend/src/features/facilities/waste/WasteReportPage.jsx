// Waste report (/facilities/waste/report, facilities.waste.read): Daily weights (bags and kilograms by day, unit and category, up to 92 days), Monthly totals (by
// category for a calendar year, for the hospital's annual return) and the Handover log (every handover with its operator, authorisation number and the difference
// flag). Each prints. Filters are sent in the body of a POST; nothing typed goes in an address.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Checkbox, Group, NativeSelect, Stack, Table, Tabs, Text, TextInput } from "@mantine/core";
import { Link } from "react-router";
import { useAuth } from "../../platform/auth/index.js";
import { FACILITIES_PERMISSIONS } from "../permissions.js";
import { wasteDailyReportRequest, wasteMonthlyReportRequest } from "@his/shared/contracts/facilities-compliance";
import { addDays, hospitalDate } from "@his/shared/dates";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { wasteCategoryWords } from "../words.js";
import { CategoryBadge, QueryState, ShowMore, kg } from "./parts.jsx";
import { ReportSlip } from "./ReportSlip.jsx";
import { useWasteDailyReport, useWasteHandovers, useWasteLookups, useWasteMonthlyReport } from "./waste.queries.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12" (or "2026-12-01") as "Dec 2026"; anything else as it is. */
const monthText = (m) => (/^\d{4}-(0[1-9]|1[0-2])/.test(m) ? `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : m);
const unitOptions = (units) => [{ value: "", label: "All my units" }, ...units.map((u) => ({ value: u.id, label: u.name }))];

function PrintButton({ onClick, disabled }) {
  return (
    <Button variant="default" onClick={onClick} disabled={disabled}>
      Print
    </Button>
  );
}

function Totals({ totals }) {
  return (
    <Group gap="md" aria-label="Totals">
      {totals.map((t) => (
        <Text key={t.category} size="sm">
          {wasteCategoryWords(t.category)}: {t.bags} {t.bags === 1 ? "bag" : "bags"}, {kg(t.grams)}
        </Text>
      ))}
    </Group>
  );
}

function Daily({ units }) {
  const today = hospitalDate();
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [unitId, setUnitId] = useState("");
  const parsed = wasteDailyReportRequest.safeParse({ from, to, unitId: unitId || undefined });
  const query = useWasteDailyReport(parsed.success ? parsed.data : null);
  const { printing, print } = usePrint();
  const data = query.data;
  const rowsText = (data?.rows ?? []).map((r) => [formatDay(r.date), r.unit.name, wasteCategoryWords(r.category), r.bags, kg(r.grams)]);
  return (
    <Stack>
      <Group align="flex-end">
        <TextInput type="date" label="From" name="from" value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput type="date" label="To" name="to" value={to} onChange={(e) => setTo(e.currentTarget.value)} />
        <NativeSelect label="Unit" name="unitId" data={unitOptions(units)} value={unitId} onChange={(e) => setUnitId(e.currentTarget.value)} />
        <PrintButton onClick={() => print("daily")} disabled={!data} />
      </Group>
      {!parsed.success && (
        <Alert color="red" role="alert">
          {parsed.error.issues[0]?.message}
        </Alert>
      )}
      <QueryState query={query} what="the daily weights" />
      {data && data.rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No bags were recorded in these days.
        </Text>
      )}
      {data && data.rows.length > 0 && (
        <>
          <Table withTableBorder aria-label="Daily weights">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Date</Table.Th>
                <Table.Th>Unit</Table.Th>
                <Table.Th>Category</Table.Th>
                <Table.Th>Bags</Table.Th>
                <Table.Th>Weight</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.rows.map((r) => (
                <Table.Tr key={`${r.date}-${r.unit.id}-${r.category}`}>
                  <Table.Td>{formatDay(r.date)}</Table.Td>
                  <Table.Td>{r.unit.name}</Table.Td>
                  <Table.Td>
                    <CategoryBadge category={r.category} />
                  </Table.Td>
                  <Table.Td>{r.bags}</Table.Td>
                  <Table.Td>{kg(r.grams)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Totals totals={data.totals} />
        </>
      )}
      {printing === "daily" && data && (
        <PrintRoot>
          <ReportSlip title="biomedical waste, daily weights" subtitle={`${formatDay(data.from)} to ${formatDay(data.to)}.`} head={["Date", "Unit", "Category", "Bags", "Weight"]} rows={rowsText} foot={data.totals.map((t) => ["Total", "", wasteCategoryWords(t.category), t.bags, kg(t.grams)])} printedAt={new Date().toISOString()} />
        </PrintRoot>
      )}
    </Stack>
  );
}

function Monthly({ units }) {
  const thisYear = Number(hospitalDate().slice(0, 4));
  const [year, setYear] = useState(String(thisYear));
  const [unitId, setUnitId] = useState("");
  const parsed = wasteMonthlyReportRequest.safeParse({ year: /^\d{4}$/.test(year.trim()) ? Number(year) : undefined, unitId: unitId || undefined });
  const query = useWasteMonthlyReport(parsed.success ? parsed.data.year : 0, unitId);
  const { printing, print } = usePrint();
  const data = query.data;
  return (
    <Stack>
      <Group align="flex-end">
        <TextInput label="Year" name="year" inputMode="numeric" w={110} value={year} onChange={(e) => setYear(e.currentTarget.value)} />
        <NativeSelect label="Unit" name="unitId" data={unitOptions(units)} value={unitId} onChange={(e) => setUnitId(e.currentTarget.value)} />
        <PrintButton onClick={() => print("monthly")} disabled={!data} />
      </Group>
      {!parsed.success && (
        <Alert color="red" role="alert">
          {parsed.error.issues[0]?.message}
        </Alert>
      )}
      <QueryState query={query} what="the monthly totals" />
      {data && data.rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No bags were recorded in this year.
        </Text>
      )}
      {data && data.rows.length > 0 && (
        <>
          <Table withTableBorder aria-label="Monthly totals">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Month</Table.Th>
                <Table.Th>Category</Table.Th>
                <Table.Th>Bags</Table.Th>
                <Table.Th>Weight</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.rows.map((r) => (
                <Table.Tr key={`${r.month}-${r.category}`}>
                  <Table.Td>{monthText(r.month)}</Table.Td>
                  <Table.Td>
                    <CategoryBadge category={r.category} />
                  </Table.Td>
                  <Table.Td>{r.bags}</Table.Td>
                  <Table.Td>{kg(r.grams)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Totals totals={data.totals} />
        </>
      )}
      {printing === "monthly" && data && (
        <PrintRoot>
          <ReportSlip title="biomedical waste, monthly totals" subtitle={`Year ${data.year}.`} head={["Month", "Category", "Bags", "Weight"]} rows={data.rows.map((r) => [monthText(r.month), wasteCategoryWords(r.category), r.bags, kg(r.grams)])} foot={data.totals.map((t) => ["Total", wasteCategoryWords(t.category), t.bags, kg(t.grams)])} printedAt={new Date().toISOString()} />
        </PrintRoot>
      )}
    </Stack>
  );
}

function Log({ operators }) {
  const today = hospitalDate();
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const [operatorId, setOperatorId] = useState("");
  const [differenceOnly, setDifferenceOnly] = useState(false);
  const rangeOk = from <= to && to <= addDays(from, 91);
  const query = useWasteHandovers({ from, to, operatorId, differenceOnly }, { enabled: rangeOk });
  const { printing, print } = usePrint();
  const items = query.data?.items ?? [];
  const diffText = (h) => (h.difference ? `${kg(Math.abs(h.difference.differenceGrams))} (${h.difference.percent}%)${h.difference.flagged ? " over 5%" : ""}` : "");
  return (
    <Stack>
      <Group align="flex-end">
        <TextInput type="date" label="From" name="from" value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput type="date" label="To" name="to" value={to} onChange={(e) => setTo(e.currentTarget.value)} />
        {operators.length > 0 && <NativeSelect label="Operator" name="operatorId" data={[{ value: "", label: "All operators" }, ...operators.map((o) => ({ value: o.id, label: o.name }))]} value={operatorId} onChange={(e) => setOperatorId(e.currentTarget.value)} />}
        <Checkbox label="Only handovers with a difference over 5%" checked={differenceOnly} onChange={(e) => setDifferenceOnly(e.currentTarget.checked)} />
        <PrintButton onClick={() => print("log")} disabled={items.length === 0} />
      </Group>
      {!rangeOk && (
        <Alert color="red" role="alert">
          Choose a range of at most 92 days, with To not before From.
        </Alert>
      )}
      <QueryState query={query} what="the handovers" />
      {query.isSuccess && items.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No handover in these days.
        </Text>
      )}
      {items.length > 0 && (
        <Table withTableBorder aria-label="Handover log">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Handover</Table.Th>
              <Table.Th>Handed over</Table.Th>
              <Table.Th>Operator</Table.Th>
              <Table.Th>Vehicle</Table.Th>
              <Table.Th>Bags</Table.Th>
              <Table.Th>Our weight</Table.Th>
              <Table.Th>Operator&apos;s weight</Table.Th>
              <Table.Th>Difference</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {items.map((h) => (
              <Table.Tr key={h.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/facilities/waste/handovers/${h.id}`} size="sm">
                    {h.number}
                  </Anchor>
                </Table.Td>
                <Table.Td>{formatInstant(h.handedOverAt)}</Table.Td>
                <Table.Td>
                  {h.operator.name}
                  <Text size="xs" c="dimmed">
                    {h.operator.authorisationNo}
                  </Text>
                </Table.Td>
                <Table.Td>{h.vehicleNo}</Table.Td>
                <Table.Td>{h.totalBags}</Table.Td>
                <Table.Td>{kg(h.totalGrams)}</Table.Td>
                <Table.Td>{h.operatorGrams === null ? "Not recorded" : kg(h.operatorGrams)}</Table.Td>
                <Table.Td>
                  {diffText(h)}
                  {h.difference?.flagged && (
                    <Badge ml={6} color="red" variant="filled">
                      Over 5%
                    </Badge>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={query} />
      {printing === "log" && (
        <PrintRoot>
          <ReportSlip
            title="biomedical waste handover log"
            subtitle={`${formatDay(from)} to ${formatDay(to)}.`}
            head={["Handover", "Handed over", "Operator", "Authorisation", "Vehicle", "Bags", "Our weight", "Operator's weight", "Difference"]}
            rows={items.map((h) => [h.number, formatInstant(h.handedOverAt), h.operator.name, h.operator.authorisationNo, h.vehicleNo, h.totalBags, kg(h.totalGrams), h.operatorGrams === null ? "Not recorded" : kg(h.operatorGrams), diffText(h)])}
            printedAt={new Date().toISOString()}
          />
        </PrintRoot>
      )}
    </Stack>
  );
}

export function WasteReportPage() {
  const lookups = useWasteLookups();
  const { can } = useAuth();
  const mayReadLog = can(FACILITIES_PERMISSIONS.wasteRead, { hospitalWide: true }); // the server answers the log hospital-wide only
  const units = lookups.data?.units ?? [];
  const operators = lookups.data?.operators ?? [];
  return (
    <Stack maw={1200}>
      <PageHeader title="Waste report">
        <Text size="sm" c="dimmed">
          Weights of biomedical waste by day and by month, and the handover log. Each report prints.
        </Text>
      </PageHeader>
      <QueryState query={lookups} what="the units" />
      <Tabs defaultValue="daily" keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="daily">Daily weights</Tabs.Tab>
          <Tabs.Tab value="monthly">Monthly totals</Tabs.Tab>
          {mayReadLog && <Tabs.Tab value="log">Handover log</Tabs.Tab>}
        </Tabs.List>
        <Tabs.Panel value="daily" pt="md">
          <Daily units={units} />
        </Tabs.Panel>
        <Tabs.Panel value="monthly" pt="md">
          <Monthly units={units} />
        </Tabs.Panel>
        {mayReadLog && (
          <Tabs.Panel value="log" pt="md">
            <Log operators={operators} />
          </Tabs.Panel>
        )}
      </Tabs>
    </Stack>
  );
}
