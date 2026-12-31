// Charts (/records/charts; E10): every ended inpatient stay the medical records department works. Tabs To do, Ready to close, Closed, Changed after
// closure and Due for review (each with its count); filters for department, how the stay ended, the end dates and Overdue only (more than 7 days
// since the end and not closed). Each row shows the days since the end (Overdue in red), completeness, whether it is coded and Medico-legal (the flag
// only). The page is read again every 60 seconds.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Checkbox, Group, Loader, Select, Stack, Table, Tabs, Text, TextInput } from "@mantine/core";
import { CHARTS_REFRESH_SECONDS, CHART_TABS, CHART_TAB_LABELS, END_KIND_LABELS, ADMISSION_END_KINDS } from "@his/shared/contracts/records";
import { isDateOnly } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useCharts } from "./charts.queries.js";

const EMPTY_TEXT = Object.freeze({
  TO_DO: "No ended stay is waiting for its record to be completed.",
  READY: "No record is ready to close.",
  CLOSED: "No record is closed in this view.",
  CHANGED: "No closed record has changed since it was closed.",
  DUE_REVIEW: "No closed record is due for review.",
});

function daysText(row) {
  if (row.daysSinceEnd === 0) return "Ended today";
  return row.daysSinceEnd === 1 ? "1 day since the end" : `${row.daysSinceEnd} days since the end`;
}

function ChartsTable({ rows, tab }) {
  return (
    <Table striped highlightOnHover verticalSpacing="sm" aria-label="Charts">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>IP number</Table.Th>
          <Table.Th>Patient</Table.Th>
          <Table.Th>Department</Table.Th>
          <Table.Th>Consultant</Table.Th>
          <Table.Th>How it ended</Table.Th>
          <Table.Th>Completeness</Table.Th>
          <Table.Th>Coded</Table.Th>
          <Table.Th>{tab === "DUE_REVIEW" ? "Keep until" : tab === "CLOSED" || tab === "CHANGED" ? "Closed" : "Status"}</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) => (
          <Table.Tr key={r.admissionId} data-admission={r.admissionId}>
            <Table.Td>
              <Anchor component={Link} to={`/records/charts/${r.admissionId}`} fw={600} ff="monospace" aria-label={`Open the record of ${r.patient.fullName}, ${r.ipNo}`}>
                {r.ipNo}
              </Anchor>
            </Table.Td>
            <Table.Td>
              <Text fw={600}>{r.patient.fullName}</Text>
              <Text size="xs" c="dimmed" ff="monospace">
                {formatUhid(r.patient.uhid)}
              </Text>
              {r.medicoLegal && (
                <Badge color="red" variant="light" mt={2}>
                  Medico-legal
                </Badge>
              )}
            </Table.Td>
            <Table.Td>{r.department.name}</Table.Td>
            <Table.Td>{r.consultant.fullName}</Table.Td>
            <Table.Td>
              {END_KIND_LABELS[r.endKind]}
              <Text size="xs" c="dimmed">
                {formatInstant(r.endedAt)}
              </Text>
              <Text size="xs" c={r.overdue ? "red.9" : "dimmed"} fw={r.overdue ? 700 : undefined} data-overdue={r.overdue ? "true" : undefined}>
                {daysText(r)}
                {r.overdue ? ", overdue" : ""}
              </Text>
            </Table.Td>
            <Table.Td>
              {r.completeness.resolved} of {r.completeness.total}
            </Table.Td>
            <Table.Td>{r.coded ? "Yes" : "No"}</Table.Td>
            <Table.Td>
              {tab === "DUE_REVIEW" ? (
                r.retainUntil ? formatDay(r.retainUntil) : "No end date"
              ) : tab === "CLOSED" || tab === "CHANGED" ? (
                r.closedAt ? formatInstant(r.closedAt) : ""
              ) : (
                <Badge variant="light" color={r.status === "REOPENED" ? "orange" : "gray"}>
                  {r.status === "REOPENED" ? "Reopened" : r.status === "OPEN" ? "Open" : "Not started"}
                </Badge>
              )}
              {r.changedAfterClosure && tab !== "CHANGED" && (
                <Badge color="orange" variant="light" mt={2}>
                  Changed after closure
                </Badge>
              )}
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

export function ChartsPage() {
  const [tab, setTab] = useState("TO_DO");
  const [departmentId, setDepartmentId] = useState(null);
  const [endKind, setEndKind] = useState(null);
  const [endedFrom, setEndedFrom] = useState("");
  const [endedTo, setEndedTo] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const filter = {
    tab,
    departmentId,
    endKind,
    endedFrom: isDateOnly(endedFrom) ? endedFrom : null,
    endedTo: isDateOnly(endedTo) ? endedTo : null,
    overdue: overdueOnly ? "true" : null,
  };
  const query = useCharts(filter);
  const pages = query.data?.pages ?? [];
  const rows = pages.flatMap((p) => p.rows ?? []);
  const counts = pages[0]?.counts;
  const departments = pages[0]?.departments ?? [];
  const rangeBad = isDateOnly(endedFrom) && isDateOnly(endedTo) && endedFrom > endedTo;
  return (
    <Stack maw={1400}>
      <PageHeader title="Charts">
        <Text size="sm" c="dimmed">
          Every ended inpatient stay: complete the record, code it and close it within 7 days of the end. The page updates every {CHARTS_REFRESH_SECONDS} seconds.
        </Text>
      </PageHeader>
      <Tabs value={tab} onChange={(v) => v && setTab(v)}>
        <Tabs.List aria-label="Charts shown">
          {CHART_TABS.map((t) => (
            <Tabs.Tab key={t} value={t}>
              {CHART_TAB_LABELS[t]}
              {counts && typeof counts[t] === "number" ? ` (${counts[t]})` : ""}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs>
      <Group align="flex-end">
        <Select label="Department" placeholder="All departments" clearable value={departmentId} onChange={setDepartmentId} data={departments.map((d) => ({ value: d.id, label: d.name }))} w={220} />
        <Select label="How the stay ended" placeholder="All" clearable value={endKind} onChange={setEndKind} data={ADMISSION_END_KINDS.map((k) => ({ value: k, label: END_KIND_LABELS[k] }))} w={250} />
        <TextInput type="date" label="Ended from" value={endedFrom} onChange={(e) => setEndedFrom(e.currentTarget.value)} w={170} />
        <TextInput type="date" label="Ended to" value={endedTo} onChange={(e) => setEndedTo(e.currentTarget.value)} error={rangeBad ? "The end date is before the start date" : null} w={170} />
        <Checkbox label="Overdue only" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.currentTarget.checked)} mb={6} />
      </Group>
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
      {query.isPending && !query.error && (
        <Center mt="md">
          <Loader />
        </Center>
      )}
      {query.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          {EMPTY_TEXT[tab]}
        </Text>
      )}
      {rows.length > 0 && <ChartsTable rows={rows} tab={tab} />}
      {query.hasNextPage && (
        <Group>
          <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}
    </Stack>
  );
}
