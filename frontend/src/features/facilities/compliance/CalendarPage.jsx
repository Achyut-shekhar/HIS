// Statutory calendar (/facilities/calendar, facilities.licence.read): licence expiries, renewal reminders and duty due dates over a range of up to 12 months,
// grouped by month (POST /facilities/compliance/calendar). The grouping is the shared groupByMonth.
import { useState } from "react";
import { Anchor, Group, NativeSelect, Stack, Table, Text, TextInput } from "@mantine/core";
import { Link } from "react-router";
import { calendarRangeProblem, DUTY_KINDS, groupByMonth, LICENCE_KINDS } from "@his/shared/contracts/facilities-compliance";
import { addDays, addMonths, hospitalDate } from "@his/shared/dates";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { calendarItemWords, dutyKindWords, licenceKindWords } from "../words.js";
import { useCalendar } from "./compliance.queries.js";
import { OwnerSelect, QueryState, UnitSelect, personText } from "./parts.jsx";

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "December 2026" for "2026-12". */
export const monthText = (month) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const KIND_OPTIONS = [...new Set([...LICENCE_KINDS, ...DUTY_KINDS])];
const kindText = (k) => (LICENCE_KINDS.includes(k) && k !== "OTHER" ? licenceKindWords(k) : k === "OTHER" ? "Other" : dutyKindWords(k));

export function CalendarPage() {
  const today = hospitalDate();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(() => addDays(addMonths(today, 12), -1));
  const [ownerId, setOwnerId] = useState("");
  const [kind, setKind] = useState("");
  const [unitId, setUnitId] = useState("");
  const problem = calendarRangeProblem(from, to);
  const query = useCalendar({ from, to, ownerId, kind, unitId }, { enabled: problem === null });
  const months = groupByMonth(query.data?.items ?? []);
  return (
    <Stack maw={1100}>
      <PageHeader title="Statutory calendar">
        <Text size="sm" c="dimmed">
          What expires, when to start each renewal and which duties fall due. Choose up to 12 months.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <TextInput type="date" label="From" name="from" value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput type="date" label="To" name="to" value={to} onChange={(e) => setTo(e.currentTarget.value)} />
        <OwnerSelect value={ownerId} onChange={setOwnerId} />
        <NativeSelect label="Kind" data={[{ value: "", label: "Every kind" }, ...KIND_OPTIONS.map((k) => ({ value: k, label: kindText(k) }))]} value={kind} onChange={(e) => setKind(e.currentTarget.value)} w={280} />
        <UnitSelect value={unitId} onChange={setUnitId} />
      </Group>
      {problem !== null && (
        <Text size="sm" c="red" role="alert">
          Choose dates up to 12 months apart, the first not after the last.
        </Text>
      )}
      <QueryState query={query} what="the calendar" />
      {query.isSuccess && months.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          Nothing expires or falls due in these dates.
        </Text>
      )}
      {months.map((m) => (
        <Stack key={m.month} gap={4}>
          <Text fw={600}>{monthText(m.month)}</Text>
          <Table withTableBorder aria-label={monthText(m.month)}>
            <Table.Tbody>
              {m.items.map((i) => (
                <Table.Tr key={`${i.kind}-${i.subjectId}-${i.on}`}>
                  <Table.Td w={140}>{formatDay(i.on)}</Table.Td>
                  <Table.Td w={180}>{calendarItemWords(i.kind)}</Table.Td>
                  <Table.Td>
                    <Anchor component={Link} to={i.subjectKind === "LICENCE" ? `/facilities/licences/${i.subjectId}` : `/facilities/duties/${i.subjectId}`} size="sm">
                      {i.name}
                    </Anchor>
                    <Text size="xs" c="dimmed">
                      {i.subjectKind === "LICENCE" ? licenceKindWords(i.subjectType) : dutyKindWords(i.subjectType)}
                    </Text>
                  </Table.Td>
                  <Table.Td>{personText(i.owner)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Stack>
      ))}
    </Stack>
  );
}
