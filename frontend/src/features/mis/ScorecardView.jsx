// A doctor's monthly scorecard (slice 37), shared by My scorecard and Scorecards: the doctor's own numbers with the status badges, the department figure (shown only
// with at least 3 doctors, so nobody can work out a colleague's numbers), and, for the doctor and the medical superintendent, the queries with their answers and
// Raise a query while the scorecard is not yet released. No patient is named anywhere.
import { useState } from "react";
import { Alert, Button, Card, Group, Stack, Table, Text, Textarea, Title } from "@mantine/core";
import { raiseQueryRequest } from "@his/shared/contracts/mis";
import { QUERIES_PER_SCORECARD, QUERY_TEXT_MAX, QUERY_TEXT_MIN, monthLabel } from "@his/shared/kpi-rules";
import { formatInstant } from "../../shared/when.js";
import { useAttemptKey } from "../inpatient/attempt.js";
import { ValuesTable, numberText } from "./kpi-parts.jsx";
import { useRaiseQuery } from "./mis.queries.js";
import { NOT_SHOWN_DEPARTMENT, misRefusalText } from "./words.js";

function RaiseQueryForm({ scorecardId }) {
  const raise = useRaiseQuery();
  const attempt = useAttemptKey();
  const [text, setText] = useState("");
  const [error, setError] = useState(null);
  function submit() {
    if (raise.isPending) return;
    const parsed = raiseQueryRequest.safeParse({ text: text.trim() });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    raise.mutate({ id: scorecardId, body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { attempt.renew(); setText(""); } });
  }
  return (
    <form
      noValidate
      aria-label="Raise a query"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Stack maw={560}>
        <Textarea
          label="Your query"
          name="text"
          withAsterisk
          autosize
          minRows={3}
          description={`Say which number you question and why, ${QUERY_TEXT_MIN} to ${QUERY_TEXT_MAX} characters. Do not write patient names or numbers. You may raise up to ${QUERIES_PER_SCORECARD} queries before the scorecard is shared.`}
          value={text}
          disabled={raise.isPending}
          error={error}
          onChange={(e) => {
            setText(e.currentTarget.value);
            setError(null);
            raise.reset();
          }}
        />
        {raise.error && (
          <Alert color="red" role="alert">
            {misRefusalText(raise.error)}
          </Alert>
        )}
        <Group>
          <Button type="submit" loading={raise.isPending}>
            Raise a query
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

export function QueryCard({ q }) {
  return (
    <Card withBorder padding="sm" aria-label="Query">
      <Stack gap={4}>
        <Text size="xs" c="dimmed">
          Raised {formatInstant(q.raisedAt)} by {q.raisedBy.fullName}
        </Text>
        <Text style={{ whiteSpace: "pre-wrap" }}>{q.text}</Text>
        {q.answer ? (
          <Alert color="green" role="note" title={`Answer, ${formatInstant(q.answer.answeredAt)}, ${q.answer.answeredBy.fullName}`}>
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              {q.answer.text}
            </Text>
          </Alert>
        ) : (
          <Text size="sm" c="dimmed">
            Waiting for an answer.
          </Text>
        )}
      </Stack>
    </Card>
  );
}

export function sharedLine(sc, mine) {
  if (sc.released) return `Shared with ${mine ? "your" : "the doctor's"} head of department and the president on ${formatInstant(sc.releasedAt)}.`;
  return `Shared with ${mine ? "your" : "the doctor's"} head of department and the president on ${formatInstant(sc.releaseAt)}, unless the medical superintendent releases it sooner.`;
}

export function ScorecardView({ scorecard: sc, mine = false }) {
  const dept = sc.department;
  return (
    <Stack gap="lg" maw={1000}>
      <Stack gap={2}>
        <Title order={3}>
          {monthLabel(sc.month)}
          {mine ? "" : `: ${sc.doctor.fullName}`}
        </Title>
        {sc.departmentName && <Text size="sm">{sc.departmentName}</Text>}
        <Text size="sm" c="dimmed">
          {sharedLine(sc, mine)}
        </Text>
      </Stack>
      <Stack gap="xs" component="section" aria-label="Numbers">
        <Title order={4}>{mine ? "Your numbers" : "Numbers"}</Title>
        <ValuesTable rows={sc.values} label="Scorecard numbers" />
      </Stack>
      <Stack gap="xs" component="section" aria-label="Department">
        <Title order={4}>Department figure{sc.departmentName ? `: ${sc.departmentName}` : ""}</Title>
        {dept.shown ? (
          <Table withTableBorder aria-label="Department figures">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>KPI</Table.Th>
                <Table.Th>Department</Table.Th>
                <Table.Th>Doctors</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {dept.values.map((d) => (
                <Table.Tr key={d.code}>
                  <Table.Td>{d.label}</Table.Td>
                  <Table.Td>{d.value === null ? "-" : numberText(d.unit, d.value)}</Table.Td>
                  <Table.Td>{d.doctorCount}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        ) : (
          <Text size="sm">{NOT_SHOWN_DEPARTMENT}</Text>
        )}
      </Stack>
      {sc.queries !== null && (
        <Stack gap="xs" component="section" aria-label="Queries">
          <Title order={4}>Queries</Title>
          {sc.queries.length === 0 && <Text size="sm">{sc.youCan.raiseQuery ? "You have not raised a query." : "No query was raised."}</Text>}
          {sc.queries.map((q) => (
            <QueryCard key={q.id} q={q} />
          ))}
          {sc.youCan.raiseQuery && <RaiseQueryForm scorecardId={sc.id} />}
          {!sc.youCan.raiseQuery && mine && sc.released && (
            <Text size="sm" c="dimmed">
              This scorecard was shared, so queries can no longer be raised on it.
            </Text>
          )}
        </Stack>
      )}
    </Stack>
  );
}
