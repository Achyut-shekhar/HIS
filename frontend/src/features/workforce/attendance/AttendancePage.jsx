// Attendance (/workforce/attendance, hr.attendance.read): the rostered shifts of published rosters in a date range, by scope, with status, in, out and
// hours, and the Absent and Late filters. "Mark in" / "Mark out" (hr.attendance.mark and the row's canMark) records one manual punch with a reason; the
// server refuses your own attendance. Statuses are computed by the server from the shared rules; this screen only shows them. A search over people is a
// POST; the URL carries nothing.
import { useMemo, useState } from "react";
import { Alert, Badge, Button, Center, Group, Loader, SegmentedControl, Select, Stack, Table, Text, TextInput } from "@mantine/core";
import { Link } from "react-router";
import { ATTENDANCE_FILTERS, ATTENDANCE_SEARCH_DAYS } from "@his/shared/contracts/workforce";
import { addDays, daysBetween, hospitalDate, isDateOnly } from "@his/shared/dates";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatTime } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { WORKFORCE_PERMISSIONS as P } from "../permissions.js";
import { attendanceStatusWords, shiftWords, workforceRefusalText } from "../words.js";
import { useAttendance, useRosterScopes } from "./attendance.queries.js";
import { MarkPunchDialog } from "./MarkPunchDialog.jsx";

const FILTER_WORDS = Object.freeze({ ALL: "All", ABSENT: "Absent", LATE: "Late" });
const STATUS_COLOURS = Object.freeze({ PRESENT: "green", LATE: "yellow", ABSENT: "red", ON_LEAVE: "gray", NOT_YET: "blue" });

/** "unit:<id>" / "department:<id>" / "all" -> the request's scope fields. */
export function scopeFields(value) {
  const [kind, id] = String(value).split(":");
  if (kind === "unit" && id) return { unitId: id };
  if (kind === "department" && id) return { departmentId: id };
  return {};
}

function hoursText(row) {
  return row.hours === null || row.hours === undefined ? "" : `${row.hours} h`;
}

export function AttendancePage() {
  const { can } = useAuth();
  const today = useMemo(() => hospitalDate(), []);
  const [scope, setScope] = useState("all");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [filter, setFilter] = useState("ALL");
  const [marking, setMarking] = useState(null);
  const scopes = useRosterScopes({ enabled: can(P.rosterRead) || can(P.staffingNormSet) });
  const rangeOk = isDateOnly(from) && isDateOnly(to) && from <= to && daysBetween(from, to) < ATTENDANCE_SEARCH_DAYS;
  const filters = { ...scopeFields(scope), from, to, filter };
  const result = useAttendance(filters, { enabled: rangeOk });
  const rows = result.data?.pages.flatMap((p) => p.rows) ?? [];
  const scopeData = [
    { value: "all", label: "Everything I may see" },
    ...(scopes.data?.scopes ?? []).filter((s) => s.canReadAttendance !== false).map((s) => ({ value: `${s.kind === "UNIT" ? "unit" : "department"}:${s.id}`, label: s.name })),
  ];
  const mayMark = can(P.attendanceMark);

  return (
    <Stack>
      <PageHeader
        title="Attendance"
        current="Attendance"
        action={
          can(P.attendanceImport) ? (
            <Button component={Link} to="/workforce/attendance/import" variant="light">
              Import punches
            </Button>
          ) : null
        }
      />
      <Group align="flex-end" wrap="wrap">
        <Select label="Scope" aria-label="Scope" data={scopeData} value={scope} onChange={(v) => setScope(v ?? "all")} allowDeselect={false} w={260} />
        <TextInput type="date" label="From" name="from" w={170} value={from} error={isDateOnly(from) ? null : "Choose a date"} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput type="date" label="To" name="to" w={170} value={to} error={isDateOnly(to) ? null : "Choose a date"} onChange={(e) => setTo(e.currentTarget.value)} />
        <SegmentedControl aria-label="Show" data={ATTENDANCE_FILTERS.map((f) => ({ value: f, label: FILTER_WORDS[f] }))} value={filter} onChange={setFilter} />
      </Group>
      {!rangeOk && isDateOnly(from) && isDateOnly(to) && (
        <Alert color="orange" role="status">
          Choose a range of at most {ATTENDANCE_SEARCH_DAYS} days, first date first. The last date for {formatDay(from)} is {formatDay(addDays(from, ATTENDANCE_SEARCH_DAYS - 1))}.
        </Alert>
      )}
      {result.isPending && rangeOk && (
        <Center>
          <Loader aria-label="Loading attendance" />
        </Center>
      )}
      {result.isError && (
        <Alert color="red" role="alert">
          {result.error?.status === 404 && scope !== "all"
            ? 'You may not read attendance for this scope. Choose "Everything I may see" to list the shifts you may read.'
            : workforceRefusalText(result.error)}
        </Alert>
      )}
      {result.data && rows.length === 0 && (
        <Alert color="gray" role="status">
          No rostered shifts match these dates{filter === "ALL" ? "" : ` for ${FILTER_WORDS[filter]}`}. Only published rosters are listed.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table aria-label="Attendance" striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Person</Table.Th>
              <Table.Th>Scope</Table.Th>
              <Table.Th>Date</Table.Th>
              <Table.Th>Shift</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>In</Table.Th>
              <Table.Th>Out</Table.Th>
              <Table.Th>Hours</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((row) => (
              <Table.Tr key={row.entryId} data-entry={row.entryId}>
                <Table.Td>
                  <Text size="sm">{row.staff.fullName}</Text>
                  <Text size="xs" c="dimmed">
                    {row.staff.employeeNo}
                    {row.staff.designation ? `, ${row.staff.designation}` : ""}
                  </Text>
                </Table.Td>
                <Table.Td>{row.scopeName}</Table.Td>
                <Table.Td>{formatDay(row.date)}</Table.Td>
                <Table.Td>
                  {shiftWords(row.shift)} ({formatTime(row.startsAt)} to {formatTime(row.endsAt)})
                </Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    <Badge color={STATUS_COLOURS[row.status] ?? "gray"} variant="light">
                      {attendanceStatusWords(row.status)}
                    </Badge>
                    {row.leftEarly && (
                      <Badge color="orange" variant="light">
                        Left early
                      </Badge>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td>
                  {row.inAt ? formatTime(row.inAt) : ""}
                  {row.markedByHand ? " (by hand)" : ""}
                </Table.Td>
                <Table.Td>{row.outAt ? formatTime(row.outAt) : ""}</Table.Td>
                <Table.Td>{hoursText(row)}</Table.Td>
                <Table.Td>
                  {mayMark && row.canMark && (
                    <Button size="compact-sm" variant="default" onClick={() => setMarking({ row, direction: row.inAt ? "out" : "in" })} aria-label={`${row.inAt ? "Mark out" : "Mark in"} ${row.staff.fullName}`}>
                      {row.inAt ? "Mark out" : "Mark in"}
                    </Button>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {result.hasNextPage && (
        <Group>
          <Button variant="default" loading={result.isFetchingNextPage} onClick={() => result.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}
      {marking && <MarkPunchDialog row={marking.row} direction={marking.direction} onClose={() => setMarking(null)} />}
    </Stack>
  );
}
