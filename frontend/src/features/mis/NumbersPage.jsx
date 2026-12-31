// Daily numbers (/mis/numbers): the frozen value of each measure for a range of dates (at most 92 days), with the derived figures. A day counted again later with a
// different answer shows both: "14, restated 15 on 21 Dec 2026". The frozen number itself never changes.
import { useMemo, useState } from "react";
import { Alert, Button, Group, Stack, Table, Text, TextInput } from "@mantine/core";
import { addDays, hospitalDate } from "@his/shared/dates";
import { NUMBERS_RANGE_DAYS, numbersSearchRequest, tenthsPercentText } from "@his/shared/contracts/mis";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { formatDay } from "../../shared/when.js";
import { useNumbers } from "./mis.queries.js";
import { QueryState, RestatementsBlock, valueText } from "./parts.jsx";

export function NumbersPage() {
  const today = hospitalDate();
  const first = { from: addDays(today, -7), to: addDays(today, -1) };
  const [form, setForm] = useState(first);
  const [range, setRange] = useState(first);
  const [error, setError] = useState(null);
  const query = useNumbers(range);
  const data = query.data;
  const units = useMemo(() => Object.fromEntries((data?.measures ?? []).map((m) => [m.code, m.unit])), [data]);
  function show() {
    const parsed = numbersSearchRequest.safeParse({ from: form.from.trim(), to: form.to.trim() });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    setRange(parsed.data);
  }
  return (
    <Stack maw={1400}>
      <PageHeader title="Daily numbers">
        <Text size="sm" c="dimmed">
          Each day's numbers are counted once after midnight and frozen. Later counts never overwrite them: a different answer is shown beside the frozen number as a restatement. Figures marked provisional wait for the hospital's signed definitions. A range is at most {NUMBERS_RANGE_DAYS} days.
        </Text>
      </PageHeader>
      <form
        noValidate
        aria-label="Range"
        onSubmit={(e) => {
          e.preventDefault();
          show();
        }}
      >
        <Group align="flex-end">
          <TextInput label="From" name="from" placeholder="YYYY-MM-DD" value={form.from} onChange={(e) => setForm({ ...form, from: e.currentTarget.value })} />
          <TextInput label="To" name="to" placeholder="YYYY-MM-DD" value={form.to} onChange={(e) => setForm({ ...form, to: e.currentTarget.value })} error={error} />
          <Button type="submit">Show</Button>
        </Group>
      </form>
      <QueryState query={query} what="the daily numbers" />
      {data && (
        <>
          <div style={{ overflowX: "auto" }}>
            <Table withTableBorder stickyHeader aria-label="Daily numbers">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Date</Table.Th>
                  {data.measures.map((m) => (
                    <Table.Th key={m.code}>{m.label}</Table.Th>
                  ))}
                  {data.days[0]?.derived.map((d) => (
                    <Table.Th key={d.code}>{d.label} (provisional)</Table.Th>
                  ))}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.days.map((day) => (
                  <Table.Tr key={day.date}>
                    <Table.Td>
                      {formatDay(day.date)}
                      {day.frozen ? "" : " (not frozen yet)"}
                    </Table.Td>
                    {day.values.map((v) => (
                      <Table.Td key={v.code}>
                        {valueText(units[v.code], v.value)}
                        {v.restated && `, restated ${valueText(units[v.code], v.restated.newValue)} on ${formatDay(v.restated.foundOn)}`}
                      </Table.Td>
                    ))}
                    {day.derived.map((d) => (
                      <Table.Td key={d.code}>{tenthsPercentText(d.tenthsPercent)}</Table.Td>
                    ))}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </div>
          {data.days.length === 0 && <Alert color="gray">No days in this range.</Alert>}
          <RestatementsBlock restatements={data.restatements} />
        </>
      )}
    </Stack>
  );
}
