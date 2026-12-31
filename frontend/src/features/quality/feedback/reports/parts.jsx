// What the three report screens share (slice 35): the range and department filter, the section tables (on screen and in the printout), and the Print button.
import { Alert, Button, Group, NativeSelect, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { addDays, hospitalDate } from "@his/shared/dates";
import { FEEDBACK_RANGE_PROBLEM_LABELS, feedbackRangeProblem } from "@his/shared/feedback-rules";
import { SLIP_ORG } from "../../../../shared/print.jsx";
import { formatInstant } from "../../../../shared/when.js";
import "./reports.css";
import { reportRefusalText } from "./words.js";

/** The range a report opens with: the last 30 days up to today (hospital date). */
export const defaultRange = () => {
  const today = hospitalDate();
  return { from: addDays(today, -29), to: today };
};

/** The words for a range that cannot be asked for, or null. Both dates are needed; at most 366 days. */
export function rangeProblem({ from, to }) {
  if (!from || !to) return "Choose the first and the last date.";
  const p = feedbackRangeProblem(from, to);
  return p ? FEEDBACK_RANGE_PROBLEM_LABELS[p] : null;
}

/** The filter row: the first and last day, and a department when the caller may choose among several. */
export function Filters({ range, onRange, departments = [], departmentId, onDepartment, children }) {
  const problem = rangeProblem(range);
  return (
    <Group align="flex-end">
      <TextInput type="date" label="From" name="from" w={170} value={range.from} onChange={(e) => onRange({ ...range, from: e.currentTarget.value })} />
      <TextInput type="date" label="To" name="to" w={170} value={range.to} onChange={(e) => onRange({ ...range, to: e.currentTarget.value })} error={problem} />
      {departments.length > 1 && onDepartment && (
        <NativeSelect label="Department" name="departmentId" w={220} data={[{ value: "", label: "All departments" }, ...departments.map((d) => ({ value: d.id, label: d.name }))]} value={departmentId} onChange={(e) => onDepartment(e.currentTarget.value)} />
      )}
      {children}
    </Group>
  );
}

/** The loading line, or the refusal in plain words, of a report. */
export function ReportState({ query, what }) {
  if (query.isError) {
    return (
      <Alert color="red" role="alert">
        <Group justify="space-between">
          <Text size="sm">{reportRefusalText(query.error)}</Text>
          <Button size="xs" onClick={() => query.refetch()}>
            Try again
          </Button>
        </Group>
      </Alert>
    );
  }
  if (query.isPending && query.fetchStatus !== "idle") {
    return (
      <Text size="sm" c="dimmed" role="status">
        Loading {what}...
      </Text>
    );
  }
  return null;
}

/** Sections of tables on screen. */
export function SectionTables({ sections, empty }) {
  return (
    <Stack gap="lg">
      {sections.map((s) => (
        <Stack key={s.heading} gap="xs">
          <Title order={4}>{s.heading}</Title>
          {s.note && (
            <Text size="sm" c="dimmed">
              {s.note}
            </Text>
          )}
          {s.rows.length === 0 ? (
            <Text size="sm" c="dimmed" role="status">
              {empty}
            </Text>
          ) : (
            <Table striped aria-label={s.heading}>
              <Table.Thead>
                <Table.Tr>
                  {s.head.map((h) => (
                    <Table.Th key={h}>{h}</Table.Th>
                  ))}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {s.rows.map((r, i) => (
                  <Table.Tr key={i}>
                    {r.map((c, j) => (
                      <Table.Td key={j} style={s.head[j] === "Comment" ? { whiteSpace: "pre-wrap" } : undefined}>
                        {c}
                      </Table.Td>
                    ))}
                  </Table.Tr>
                ))}
                {(s.foot ?? []).map((r, i) => (
                  <Table.Tr key={`f${i}`} fw={700}>
                    {r.map((c, j) => (
                      <Table.Th key={j}>{c}</Table.Th>
                    ))}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      ))}
    </Stack>
  );
}

/** The printout: the same sections as plain tables, with the range and the time it was printed. */
export function Printout({ title, subtitle, sections }) {
  return (
    <article className="his-fbreport" aria-label="Report printout">
      <h1>
        {SLIP_ORG} {title}
      </h1>
      <p>
        {subtitle} Printed {formatInstant(new Date().toISOString())}.
      </p>
      {sections.map((s) => (
        <section key={s.heading}>
          <h2>{s.heading}</h2>
          {s.note && <p>{s.note}</p>}
          <table>
            <thead>
              <tr>
                {s.head.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j}>{c}</td>
                  ))}
                </tr>
              ))}
              {(s.foot ?? []).map((r, i) => (
                <tr key={`f${i}`}>
                  {r.map((c, j) => (
                    <th key={j}>{c}</th>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </article>
  );
}

export function PrintButton({ onClick, disabled }) {
  return (
    <Button variant="light" leftSection={<IconPrinter size={16} aria-hidden="true" />} onClick={onClick} disabled={disabled}>
      Print
    </Button>
  );
}
