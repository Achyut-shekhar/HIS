// Incidents (/quality/incidents): every incident, for quality.incident.read (the quality team and the medical superintendent, hospital-wide). Tabs To grade,
// Investigating, Overdue, Findings recorded, Closed and Declined are filters over one search (INCIDENT_TABS names the status or overdue each sends); beside them
// the filters kind of incident, unit, serious only and the day reported (from and to together, at most 366 days). The reporter's name is shown here: this page is
// only for those who may see it.
import { useState } from "react";
import { Anchor, Button, Checkbox, Group, NativeSelect, Stack, Table, Tabs, Text, TextInput } from "@mantine/core";
import { INCIDENT_TABS, incidentsSearchRequest } from "@his/shared/contracts/incidents";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { INCIDENT_PATHS } from "./incident-paths.js";
import { useIncidents, useLookups } from "./incidents.queries.js";
import { HarmBadge, OverdueBadge, QueryState, ShowMore, StatusBadge, rowsOf } from "./parts.jsx";
import { incidentCategoryWords } from "./words.js";

const TAB_IDS = Object.keys(INCIDENT_TABS);
const EMPTY = { TO_GRADE: "No incident is waiting to be graded.", INVESTIGATING: "No incident is being investigated.", OVERDUE: "No incident is overdue.", FINDINGS_RECORDED: "No incident has findings waiting to be closed.", CLOSED: "No incident is closed.", DECLINED: "No incident is declined." };

export function IncidentsPage() {
  const [tab, setTab] = useState("TO_GRADE");
  const [category, setCategory] = useState("");
  const [unitId, setUnitId] = useState("");
  const [serious, setSerious] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const lookups = useLookups();
  // Only a filter that passes the shared schema is sent (the range needs both dates).
  const candidate = { ...INCIDENT_TABS[tab].filter, ...(category && { category }), ...(unitId && { unitId }), ...(serious && { serious: true }), ...(from && to && { from, to }) };
  const valid = incidentsSearchRequest.safeParse(candidate);
  const query = useIncidents(valid.success ? candidate : INCIDENT_TABS[tab].filter);
  const rows = rowsOf(query);
  const rangeProblem = from || to ? (valid.success ? null : valid.error.issues[0]?.message) : null;
  return (
    <Stack maw={1300}>
      <PageHeader title="Incidents">
        <Text size="sm" c="dimmed">
          Every incident. The reporter's name is shown here only: it is confidential everywhere else.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <NativeSelect label="Kind of incident" name="category" w={240} data={[{ value: "", label: "All kinds" }, ...(lookups.data?.categories ?? []).map((c) => ({ value: c.value, label: c.label }))]} value={category} onChange={(e) => setCategory(e.currentTarget.value)} />
        <NativeSelect label="Unit" name="unitId" w={240} data={[{ value: "", label: "All units" }, ...(lookups.data?.units ?? []).map((u) => ({ value: u.id, label: u.name }))]} value={unitId} onChange={(e) => setUnitId(e.currentTarget.value)} />
        <TextInput type="date" label="Reported from" name="from" w={170} value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput type="date" label="Reported to" name="to" w={170} value={to} onChange={(e) => setTo(e.currentTarget.value)} error={rangeProblem} />
        <Checkbox label="Serious only" name="serious" checked={serious} onChange={(e) => setSerious(e.currentTarget.checked)} />
        <Button variant="subtle" component={Link} to={INCIDENT_PATHS.overdueActions}>
          Overdue incident actions
        </Button>
      </Group>
      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          {TAB_IDS.map((t) => (
            <Tabs.Tab key={t} value={t}>
              {INCIDENT_TABS[t].label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value={tab} pt="md">
          <Stack>
            <QueryState query={query} what="the incidents" />
            {query.data && rows.length === 0 && (
              <Text c="dimmed" role="status">
                {EMPTY[tab]}
              </Text>
            )}
            {rows.length > 0 && (
              <Table striped highlightOnHover aria-label="Incidents">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Number</Table.Th>
                    <Table.Th>Reported</Table.Th>
                    <Table.Th>Where</Table.Th>
                    <Table.Th>Kind of incident</Table.Th>
                    <Table.Th>Harm</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th>Reporter</Table.Th>
                    <Table.Th>Investigator</Table.Th>
                    <Table.Th>Actions</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.map((r) => (
                    <Table.Tr key={r.id}>
                      <Table.Td>
                        <Anchor component={Link} to={INCIDENT_PATHS.one(r.id)} fw={600} aria-label={`Open incident ${r.number}`}>
                          {r.number}
                        </Anchor>
                      </Table.Td>
                      <Table.Td>{formatInstant(r.reportedAt)}</Table.Td>
                      <Table.Td>{r.unit.name}</Table.Td>
                      <Table.Td>{incidentCategoryWords(r.category)}</Table.Td>
                      <Table.Td>
                        <HarmBadge harm={r.gradedHarm ?? r.reporterHarm} />
                        {r.serious && (
                          <Text size="xs" c="red" fw={700}>
                            Serious
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <StatusBadge status={r.status} />
                      </Table.Td>
                      <Table.Td>{r.reporter.fullName}</Table.Td>
                      <Table.Td>
                        {r.investigator?.fullName ?? "None"}
                        {r.investigationDueOn && (
                          <Text size="xs" c="dimmed">
                            Due {formatDay(r.investigationDueOn)} {r.overdue && <OverdueBadge />}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        {r.openActions === 0 ? (
                          "None open"
                        ) : (
                          <>
                            {r.openActions} open
                            {r.overdueActions > 0 && (
                              <Text size="xs" c="red" fw={700}>
                                {r.overdueActions} overdue
                              </Text>
                            )}
                          </>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
            <ShowMore query={query} />
          </Stack>
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
