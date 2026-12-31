// My alerts (/alerts/mine): the alerts that have reached me, for every login linked to a staff record (the bell and the user menu open it). Tabs: Open, Acknowledged
// by me, Last 7 days. Each row: kind, title, raised, level, due (with Overdue), the patient when there is one, Open (to the source) and Acknowledge with an optional note.
import { useState } from "react";
import { Alert, Anchor, Button, Group, Stack, Table, Tabs, Text } from "@mantine/core";
import { Link } from "react-router";
import { MY_ALERT_TABS } from "@his/shared/alert-rules";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { formatInstant } from "../../shared/when.js";
import { useAuth } from "../platform/auth/index.js";
import { ALERT_PATHS } from "./alert-paths.js";
import { mayOpenAlertPath } from "./permissions.js";
import { useMyAlerts } from "./alerts.queries.js";
import { AcknowledgeDialog, OverdueBadge, QueryState, SeverityBadge, ShowMore, StatusBadge, rowsOf } from "./parts.jsx";
import { alertKindWords, myAlertTabWords } from "./words.js";

const EMPTY = {
  OPEN: "No alert is open for you.",
  ACKNOWLEDGED_BY_ME: "You have not acknowledged any alert.",
  LAST_7_DAYS: "No alert reached you in the last 7 days.",
};

function Rows({ tab, onAcknowledge }) {
  const { can } = useAuth();
  const query = useMyAlerts(tab);
  const rows = rowsOf(query);
  return (
    <Stack>
      <QueryState query={query} what="your alerts" />
      {query.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          {EMPTY[tab]}
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="My alerts">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Alert</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Raised</Table.Th>
              <Table.Th>Level</Table.Th>
              <Table.Th>Due</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {alertKindWords(a.kind)} <SeverityBadge severity={a.severity} />
                  </Text>
                  <Anchor component={Link} to={ALERT_PATHS.one(a.id)} size="sm">
                    {a.title}
                  </Anchor>
                </Table.Td>
                <Table.Td>{a.patient ? `${a.patient.fullName} (${a.patient.uhid})` : ""}</Table.Td>
                <Table.Td>{formatInstant(a.raisedAt)}</Table.Td>
                <Table.Td>{a.level}</Table.Td>
                <Table.Td>
                  {a.levelDueAt ? formatInstant(a.levelDueAt) : "No deadline"} <OverdueBadge overdue={a.overdue} />
                </Table.Td>
                <Table.Td>
                  <StatusBadge status={a.status} />
                </Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    {mayOpenAlertPath(can, a.openPath) && (
                      <Button component={Link} to={a.openPath} variant="default" size="xs">
                        Open
                      </Button>
                    )}
                    {a.youCan.acknowledge && (
                      <Button size="xs" onClick={() => onAcknowledge(a)}>
                        Acknowledge
                      </Button>
                    )}
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={query} />
    </Stack>
  );
}

export function MyAlertsPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState("OPEN");
  const [acking, setAcking] = useState(null);
  return (
    <Stack maw={1200}>
      <PageHeader title="My alerts">
        <Text size="sm" c="dimmed">
          Alerts that have reached you. Acknowledging one stops it going to the next person; the lab, radiology or incident record stays open until it is dealt with there.
        </Text>
      </PageHeader>
      {!user.staffId ? (
        <Alert color="gray" role="status">
          Your login is not linked to a staff record, so you have no alerts of your own. Ask HR.
        </Alert>
      ) : (
        <Tabs value={tab} onChange={(v) => v && setTab(v)} keepMounted={false}>
          <Tabs.List mb="md">
            {MY_ALERT_TABS.map((t) => (
              <Tabs.Tab key={t} value={t}>
                {myAlertTabWords(t)}
              </Tabs.Tab>
            ))}
          </Tabs.List>
          {MY_ALERT_TABS.map((t) => (
            <Tabs.Panel key={t} value={t}>
              <Rows tab={t} onAcknowledge={setAcking} />
            </Tabs.Panel>
          ))}
        </Tabs>
      )}
      {acking && <AcknowledgeDialog alert={acking} onClose={() => setAcking(null)} />}
    </Stack>
  );
}
