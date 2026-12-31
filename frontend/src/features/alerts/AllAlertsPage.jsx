// All alerts (/alerts, alerts.read_all): every alert with filters (kind, status, level, overdue, the day it was raised, at most 92 days). Each row opens the alert's
// page with its timeline and recipients. Filters are sent in the body of a POST; nothing typed goes in an address.
import { useState } from "react";
import { Alert, Anchor, Checkbox, Group, NativeSelect, Stack, Table, Text, TextInput } from "@mantine/core";
import { Link } from "react-router";
import { ALERT_STATUSES, MAX_ALERT_LEVEL } from "@his/shared/alert-rules";
import { alertsSearchRequest } from "@his/shared/contracts/alerts";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { formatInstant } from "../../shared/when.js";
import { ALERT_PATHS } from "./alert-paths.js";
import { useAlertLookups, useAlertsSearch } from "./alerts.queries.js";
import { OverdueBadge, QueryState, SeverityBadge, ShowMore, StatusBadge, rowsOf } from "./parts.jsx";
import { alertStatusWords } from "./words.js";

const LEVELS = Array.from({ length: MAX_ALERT_LEVEL }, (_, i) => i + 1);

export function AllAlertsPage() {
  const lookups = useAlertLookups();
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [level, setLevel] = useState("");
  const [overdue, setOverdue] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const parsed = alertsSearchRequest.safeParse({
    kind: kind || undefined,
    status: status || undefined,
    level: level ? Number(level) : undefined,
    overdue: overdue || undefined,
    from: from.trim() || undefined,
    to: to.trim() || undefined,
  });
  const { cursor: _cursor, ...filters } = parsed.success ? parsed.data : {};
  const query = useAlertsSearch(filters);
  const rows = rowsOf(query);
  return (
    <Stack maw={1300}>
      <PageHeader title="All alerts">
        <Text size="sm" c="dimmed">
          Every alert raised. Without dates you see the last 92 days. Seeing an alert here does not let you acknowledge it.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <NativeSelect
          label="Kind"
          name="kind"
          data={[{ value: "", label: "All kinds" }, ...(lookups.data?.kinds ?? []).map((k) => ({ value: k.kind, label: k.label }))]}
          value={kind}
          onChange={(e) => setKind(e.currentTarget.value)}
        />
        <NativeSelect
          label="Status"
          name="status"
          data={[{ value: "", label: "Any status" }, ...ALERT_STATUSES.map((s) => ({ value: s, label: alertStatusWords(s) }))]}
          value={status}
          onChange={(e) => setStatus(e.currentTarget.value)}
        />
        <NativeSelect
          label="Level"
          name="level"
          data={[{ value: "", label: "Any level" }, ...LEVELS.map((l) => ({ value: String(l), label: `Level ${l}` }))]}
          value={level}
          onChange={(e) => setLevel(e.currentTarget.value)}
        />
        <TextInput label="Raised from" name="from" placeholder="YYYY-MM-DD" w={140} value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput label="Raised to" name="to" placeholder="YYYY-MM-DD" w={140} value={to} onChange={(e) => setTo(e.currentTarget.value)} />
        <Checkbox label="Overdue only" name="overdue" checked={overdue} onChange={(e) => setOverdue(e.currentTarget.checked)} mb={6} />
      </Group>
      {!parsed.success && (
        <Alert color="red" role="alert">
          {parsed.error.issues[0]?.message}
        </Alert>
      )}
      {parsed.success && <QueryState query={query} what="the alerts" />}
      {parsed.success && query.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No alert matches.
        </Text>
      )}
      {parsed.success && rows.length > 0 && (
        <Table withTableBorder aria-label="All alerts">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Alert</Table.Th>
              <Table.Th>Raised</Table.Th>
              <Table.Th>Level</Table.Th>
              <Table.Th>Due</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Acknowledged by</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {a.kindLabel} <SeverityBadge severity={a.severity} />
                  </Text>
                  <Anchor component={Link} to={ALERT_PATHS.one(a.id)} size="sm">
                    {a.title}
                  </Anchor>
                </Table.Td>
                <Table.Td>{formatInstant(a.raisedAt)}</Table.Td>
                <Table.Td>{a.level}</Table.Td>
                <Table.Td>
                  {a.levelDueAt ? formatInstant(a.levelDueAt) : "No deadline"} <OverdueBadge overdue={a.overdue} />
                </Table.Td>
                <Table.Td>
                  <StatusBadge status={a.status} />
                  {a.noRecipients && (
                    <Text size="xs" c="red">
                      Nobody to tell
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  {a.acknowledgedBy ? `${a.acknowledgedBy.fullName}, ${formatInstant(a.acknowledgedAt)}` : ""}
                  {a.minutesToAcknowledge !== null && (
                    <Text size="xs" c="dimmed">
                      {a.minutesToAcknowledge} min after it was raised
                    </Text>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {parsed.success && <ShowMore query={query} />}
    </Stack>
  );
}
