// One alert (/alerts/:id): its facts, the people it has reached and its timeline. Any login may open the address; the server shows it to a recipient of a level
// reached and to alerts.read_all, and answers 404 to anyone else. Open goes to the source; Acknowledge only for a recipient reached so far.
import { useState } from "react";
import { Alert, Anchor, Button, Group, Stack, Table, Text, Title } from "@mantine/core";
import { Link, useParams } from "react-router";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { formatInstant } from "../../shared/when.js";
import { useAuth } from "../platform/auth/index.js";
import { ALERT_PATHS } from "./alert-paths.js";
import { ALERTS_PERMISSIONS, mayOpenAlertPath } from "./permissions.js";
import { useAlert } from "./alerts.queries.js";
import { AcknowledgeDialog, OverdueBadge, QueryState, SeverityBadge, StatusBadge } from "./parts.jsx";
import { alertEventWords, alertKindWords, settledReasonWords } from "./words.js";

const Fact = ({ label, children }) => (
  <div>
    <Text size="xs" c="dimmed">
      {label}
    </Text>
    <Text size="sm">{children}</Text>
  </div>
);

export function AlertPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const query = useAlert(id);
  const [acking, setAcking] = useState(false);
  const a = query.data?.alert;
  return (
    <Stack maw={1000}>
      <PageHeader title={a ? a.title : "Alert"} current="Alert" />
      <QueryState query={query} what="the alert" />
      {a && (
        <>
          <Group gap="xs">
            <SeverityBadge severity={a.severity} />
            <StatusBadge status={a.status} />
            <OverdueBadge overdue={a.overdue} />
            {a.noRecipients && (
              <Text size="sm" c="red" role="status">
                Nobody to tell: no one holds the role this level goes to.
              </Text>
            )}
          </Group>
          <Group gap="xl" align="flex-start">
            <Fact label="Kind">{alertKindWords(a.kind)}</Fact>
            <Fact label="Raised">{formatInstant(a.raisedAt)}</Fact>
            <Fact label="Level">{a.level}</Fact>
            <Fact label="Due">{a.levelDueAt ? formatInstant(a.levelDueAt) : "No deadline"}</Fact>
            {a.named && <Fact label="Named">{a.named.fullName}</Fact>}
            {a.department && <Fact label="Department">{a.department.name}</Fact>}
            {a.unit && <Fact label="Unit">{a.unit.name}</Fact>}
            {a.patient && <Fact label="Patient">{`${a.patient.fullName} (${a.patient.uhid})`}</Fact>}
          </Group>
          {a.acknowledgedBy && (
            <Alert color="green" role="status">
              Acknowledged by {a.acknowledgedBy.fullName} at {formatInstant(a.acknowledgedAt)}.{a.ackNote ? ` Note: ${a.ackNote}` : ""}
            </Alert>
          )}
          {a.settledAt && (
            <Alert color="gray" role="status">
              Settled at {formatInstant(a.settledAt)}: {settledReasonWords(a.settledReason).toLowerCase()}.
            </Alert>
          )}
          <Group>
            {mayOpenAlertPath(can, a.openPath) && (
              <Button component={Link} to={a.openPath} variant="default">
                Open
              </Button>
            )}
            {a.youCan.acknowledge && <Button onClick={() => setAcking(true)}>Acknowledge</Button>}
          </Group>
          <Title order={4}>Who it has reached</Title>
          {a.recipients.length === 0 ? (
            <Text size="sm" c="dimmed">
              Nobody yet.
            </Text>
          ) : (
            <Table withTableBorder aria-label="Recipients">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Name</Table.Th>
                  <Table.Th>Designation</Table.Th>
                  <Table.Th>Level</Table.Th>
                  <Table.Th>Reached</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {a.recipients.map((r) => (
                  <Table.Tr key={`${r.staffId}-${r.level}`}>
                    <Table.Td>
                      {r.fullName}
                      {r.isMe ? " (you)" : ""}
                    </Table.Td>
                    <Table.Td>{r.designation ?? ""}</Table.Td>
                    <Table.Td>{r.level}</Table.Td>
                    <Table.Td>{formatInstant(r.addedAt)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
          <Title order={4}>Timeline</Title>
          <Table withTableBorder aria-label="Timeline">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>When</Table.Th>
                <Table.Th>What</Table.Th>
                <Table.Th>By</Table.Th>
                <Table.Th>Note</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {a.timeline.map((e, i) => (
                <Table.Tr key={i}>
                  <Table.Td>{formatInstant(e.at)}</Table.Td>
                  <Table.Td>
                    {alertEventWords(e.kind)}
                    {e.level ? ` (level ${e.level})` : ""}
                  </Table.Td>
                  <Table.Td>{e.by ? e.by.fullName : "The system"}</Table.Td>
                  <Table.Td>{e.note ?? ""}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Anchor component={Link} to={can(ALERTS_PERMISSIONS.readAll) ? ALERT_PATHS.all : ALERT_PATHS.mine} size="sm">
            Back to the list
          </Anchor>
        </>
      )}
      {acking && a && <AcknowledgeDialog alert={a} onClose={() => setAcking(false)} />}
    </Stack>
  );
}
