// My incidents (/quality/incidents/mine): every login linked to a staff record. Three tabs: Reported by me (the reports I made, their status and the closure
// note once closed), To investigate (incidents where I am the investigator; the reporter shows as Confidential) and My actions (open actions I own, with Mark
// done). Reporting is the button on top. The server gives a person only what they may see: this page never asks for more.
import { useState } from "react";
import { Alert, Anchor, Button, Group, Stack, Table, Tabs, Text } from "@mantine/core";
import { MY_WORK_TABS, MY_WORK_TAB_LABELS } from "@his/shared/contracts/incidents";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { ActionDoneDialog } from "./dialogs.jsx";
import { INCIDENT_PATHS } from "./incident-paths.js";
import { useMyReports, useMyWork } from "./incidents.queries.js";
import { OverdueBadge, QueryState, ShowMore, StatusBadge, rowsOf } from "./parts.jsx";
import { incidentCategoryWords } from "./words.js";

const REPORTED = "REPORTED_BY_ME";
const TAB_LABELS = { [REPORTED]: "Reported by me", ...MY_WORK_TAB_LABELS };
const EMPTY = { [REPORTED]: "You have not reported an incident.", TO_INVESTIGATE: "No incident is waiting for your investigation.", MY_ACTIONS: "You own no open action." };

const IncidentLink = ({ incident }) => (
  <Anchor component={Link} to={INCIDENT_PATHS.one(incident.id)} fw={600} aria-label={`Open incident ${incident.number}`}>
    {incident.number}
  </Anchor>
);

function Reported({ query }) {
  const rows = rowsOf(query);
  return rows.length === 0 ? null : (
    <Table striped highlightOnHover aria-label="Reported by me">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Number</Table.Th>
          <Table.Th>Reported</Table.Th>
          <Table.Th>Where</Table.Th>
          <Table.Th>Kind of incident</Table.Th>
          <Table.Th>Status</Table.Th>
          <Table.Th>From the quality team</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) => (
          <Table.Tr key={r.id}>
            <Table.Td>
              <IncidentLink incident={r} />
            </Table.Td>
            <Table.Td>{formatInstant(r.reportedAt)}</Table.Td>
            <Table.Td>{r.unit.name}</Table.Td>
            <Table.Td>{incidentCategoryWords(r.category)}</Table.Td>
            <Table.Td>
              <StatusBadge status={r.status} />
            </Table.Td>
            <Table.Td style={{ whiteSpace: "pre-wrap" }}>{r.closureNote}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

function Work({ query, tab, onDone }) {
  const rows = rowsOf(query);
  if (rows.length === 0) return null;
  const investigating = tab === "TO_INVESTIGATE";
  return (
    <Table striped highlightOnHover aria-label={TAB_LABELS[tab]}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Number</Table.Th>
          <Table.Th>Kind of incident</Table.Th>
          <Table.Th>Where</Table.Th>
          <Table.Th>{investigating ? "Investigation due" : "Action"}</Table.Th>
          {investigating ? <Table.Th>Status</Table.Th> : <Table.Th>Due</Table.Th>}
          {!investigating && <Table.Th />}
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) =>
          r.kind === "INVESTIGATION" ? (
            <Table.Tr key={r.incident.id}>
              <Table.Td>
                <IncidentLink incident={r.incident} />
              </Table.Td>
              <Table.Td>{incidentCategoryWords(r.incident.category)}</Table.Td>
              <Table.Td>{r.incident.unit.name}</Table.Td>
              <Table.Td>
                {r.incident.investigationDueOn ? formatDay(r.incident.investigationDueOn) : "No date"} {r.incident.overdue && <OverdueBadge />}
              </Table.Td>
              <Table.Td>
                <StatusBadge status={r.incident.status} />
              </Table.Td>
            </Table.Tr>
          ) : (
            <Table.Tr key={r.action.id}>
              <Table.Td>
                <IncidentLink incident={r.incident} />
              </Table.Td>
              <Table.Td>{incidentCategoryWords(r.incident.category)}</Table.Td>
              <Table.Td>{r.incident.unit.name}</Table.Td>
              <Table.Td style={{ whiteSpace: "pre-wrap" }}>{r.action.description}</Table.Td>
              <Table.Td>
                {formatDay(r.action.dueOn)} {r.action.overdue && <OverdueBadge />}
              </Table.Td>
              <Table.Td>
                <Button size="xs" onClick={() => onDone(r.action)} aria-label={`Mark done: ${r.action.description}`}>
                  Mark done
                </Button>
              </Table.Td>
            </Table.Tr>
          ),
        )}
      </Table.Tbody>
    </Table>
  );
}

export function MyIncidentsPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState(REPORTED);
  const [doing, setDoing] = useState(null);
  const reported = useMyReports();
  const work = useMyWork(tab === REPORTED ? "TO_INVESTIGATE" : tab);
  const query = tab === REPORTED ? reported : work;
  const empty = query.data && rowsOf(query).length === 0;
  return (
    <Stack maw={1100}>
      <PageHeader title="My incidents">
        <Group justify="space-between">
          <Text size="sm" c="dimmed">
            The incidents you reported, the ones you investigate and the actions you own.
          </Text>
          <Button component={Link} to={INCIDENT_PATHS.report}>
            Report an incident
          </Button>
        </Group>
      </PageHeader>
      {!user.staffId && (
        <Alert color="gray" role="status">
          Your login is not linked to a staff record, so you have no incidents here. Ask HR.
        </Alert>
      )}
      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          {[REPORTED, ...MY_WORK_TABS].map((t) => (
            <Tabs.Tab key={t} value={t}>
              {TAB_LABELS[t]}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value={tab} pt="md">
          <Stack>
            <QueryState query={query} what="the incidents" />
            {empty && (
              <Text c="dimmed" role="status">
                {EMPTY[tab]}
              </Text>
            )}
            {tab === REPORTED ? <Reported query={reported} /> : <Work query={work} tab={tab} onDone={setDoing} />}
            <ShowMore query={query} />
          </Stack>
        </Tabs.Panel>
      </Tabs>
      {doing && <ActionDoneDialog action={doing} onClose={() => setDoing(null)} />}
    </Stack>
  );
}
