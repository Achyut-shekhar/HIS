// Cleaning compliance (/facilities/cleaning/compliance): the report by area, day, week or the whole range (POST /facilities/cleaning/compliance/report), up to 92
// days. Everything on the screen is the server's answer: the counts and the share on time come from the shared rules; nothing is computed here.
import { useState } from "react";
import { Group, NativeSelect, Stack, Table, Text, TextInput } from "@mantine/core";
import { complianceReportRequest } from "@his/shared/contracts/facilities-compliance";
import { REPORT_GROUPS } from "@his/shared/facilities-compliance-rules";
import { addDays, hospitalDate } from "@his/shared/dates";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { reportGroupWords } from "../words.js";
import { useCleaningLookups, useComplianceReport } from "./cleaning.queries.js";
import { QueryState } from "./parts.jsx";

const shareText = (p) => (p === null || p === undefined ? "No rounds due" : `${p}%`);

function rowLabel(row, groupBy) {
  if (groupBy === "AREA") return row.area ? `${row.area.name} (${row.area.unit.name})` : "";
  if (groupBy === "DAY") return formatDay(row.date);
  if (groupBy === "WEEK") return `Week from ${formatDay(row.date)}`;
  return "Whole range";
}

export function CompliancePage() {
  const today = hospitalDate();
  const [unitId, setUnitId] = useState("");
  const [from, setFrom] = useState(() => addDays(today, -6));
  const [to, setTo] = useState(today);
  const [groupBy, setGroupBy] = useState("AREA");
  const lookups = useCleaningLookups();
  const filters = { unitId, from, to, groupBy };
  const parsed = complianceReportRequest.safeParse({ ...(unitId ? { unitId } : {}), from, to, groupBy });
  const query = useComplianceReport(filters, { enabled: parsed.success });
  const report = query.data?.report;
  const units = lookups.data?.units ?? [];
  return (
    <Stack maw={1300}>
      <PageHeader title="Cleaning compliance">
        <Text size="sm" c="dimmed">
          How many cleaning rounds were done on time. A round of today counts only once its window has passed; a cancelled round is counted apart and is not due.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <NativeSelect label="Unit" data={[{ value: "", label: "All my units" }, ...units.map((u) => ({ value: u.id, label: u.name }))]} value={unitId} onChange={(e) => setUnitId(e.currentTarget.value)} w={220} />
        <TextInput type="date" label="From" name="from" max={to} value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput type="date" label="To" name="to" min={from} value={to} onChange={(e) => setTo(e.currentTarget.value)} />
        <NativeSelect label="Group by" data={REPORT_GROUPS.map((g) => ({ value: g, label: reportGroupWords(g) }))} value={groupBy} onChange={(e) => setGroupBy(e.currentTarget.value)} w={180} />
      </Group>
      {!parsed.success && (
        <Text size="sm" c="red" role="alert">
          {parsed.error.issues[0]?.message}
        </Text>
      )}
      <QueryState query={query} what="the report" />
      {report && (
        <Table withTableBorder aria-label="Cleaning compliance">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{report.groupBy === "AREA" ? "Area" : "Period"}</Table.Th>
              <Table.Th>Due</Table.Th>
              <Table.Th>On time</Table.Th>
              <Table.Th>Late</Table.Th>
              <Table.Th>Missed</Table.Th>
              <Table.Th>Still open</Table.Th>
              <Table.Th>Cancelled</Table.Th>
              <Table.Th>Inspected</Table.Th>
              <Table.Th>Inspections failed</Table.Th>
              <Table.Th>Share on time</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {report.rows.map((r) => (
              <Table.Tr key={r.key}>
                <Table.Td>{rowLabel(r, report.groupBy)}</Table.Td>
                <Table.Td>{r.counts.due}</Table.Td>
                <Table.Td>{r.counts.onTime}</Table.Td>
                <Table.Td>{r.counts.late}</Table.Td>
                <Table.Td>{r.counts.missed}</Table.Td>
                <Table.Td>{r.counts.open}</Table.Td>
                <Table.Td>{r.counts.cancelled}</Table.Td>
                <Table.Td>{r.counts.inspected}</Table.Td>
                <Table.Td>{r.counts.inspectionsFailed}</Table.Td>
                <Table.Td>{shareText(r.onTimeSharePercent)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
          <Table.Tfoot>
            <Table.Tr>
              <Table.Th>All of the above</Table.Th>
              <Table.Th>{report.total.counts.due}</Table.Th>
              <Table.Th>{report.total.counts.onTime}</Table.Th>
              <Table.Th>{report.total.counts.late}</Table.Th>
              <Table.Th>{report.total.counts.missed}</Table.Th>
              <Table.Th>{report.total.counts.open}</Table.Th>
              <Table.Th>{report.total.counts.cancelled}</Table.Th>
              <Table.Th>{report.total.counts.inspected}</Table.Th>
              <Table.Th>{report.total.counts.inspectionsFailed}</Table.Th>
              <Table.Th>{shareText(report.total.onTimeSharePercent)}</Table.Th>
            </Table.Tr>
          </Table.Tfoot>
        </Table>
      )}
      {report && report.rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No rounds in these dates.
        </Text>
      )}
    </Stack>
  );
}
