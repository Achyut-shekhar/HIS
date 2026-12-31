// Overdue incident actions (/quality/incidents/overdue-actions): the actions of incidents past their due date, with the owner and the days overdue, for
// quality.incident.read. The filters are Overdue (default), Open and Done. Owners mark their actions done from My incidents.
import { useState } from "react";
import { Anchor, SegmentedControl, Stack, Table, Text } from "@mantine/core";
import { ACTION_LIST_FILTERS, ACTION_LIST_FILTER_LABELS } from "@his/shared/contracts/incidents";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { INCIDENT_PATHS } from "./incident-paths.js";
import { useActionsList } from "./incidents.queries.js";
import { OverdueBadge, QueryState, ShowMore, rowsOf } from "./parts.jsx";
import { actionStatusWords, incidentCategoryWords } from "./words.js";

const EMPTY = { OVERDUE: "No incident action is overdue.", OPEN: "No incident action is open.", DONE: "No incident action is done." };

export function OverdueActionsPage() {
  const [filter, setFilter] = useState("OVERDUE");
  const query = useActionsList(filter);
  const rows = rowsOf(query);
  return (
    <Stack maw={1200}>
      <PageHeader title="Overdue incident actions" parents={[{ label: "Incidents", to: INCIDENT_PATHS.list }]}>
        <Text size="sm" c="dimmed">
          Actions given to staff after an investigation, with the days they are late.
        </Text>
      </PageHeader>
      <SegmentedControl aria-label="Actions shown" value={filter} onChange={setFilter} data={ACTION_LIST_FILTERS.map((f) => ({ value: f, label: ACTION_LIST_FILTER_LABELS[f] }))} w={320} />
      <QueryState query={query} what="the actions" />
      {query.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          {EMPTY[filter]}
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Incident actions">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Incident</Table.Th>
              <Table.Th>Kind of incident</Table.Th>
              <Table.Th>Action</Table.Th>
              <Table.Th>Owner</Table.Th>
              <Table.Th>Due</Table.Th>
              <Table.Th>State</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>
                  <Anchor component={Link} to={INCIDENT_PATHS.one(r.incident.id)} fw={600} aria-label={`Open incident ${r.incident.number}`}>
                    {r.incident.number}
                  </Anchor>
                </Table.Td>
                <Table.Td>{incidentCategoryWords(r.incident.category)}</Table.Td>
                <Table.Td style={{ whiteSpace: "pre-wrap" }}>{r.description}</Table.Td>
                <Table.Td>{r.owner.fullName}</Table.Td>
                <Table.Td>
                  {formatDay(r.dueOn)}
                  {r.overdue && (
                    <>
                      {" "}
                      <OverdueBadge>{r.daysOverdue} {r.daysOverdue === 1 ? "day" : "days"} overdue</OverdueBadge>
                    </>
                  )}
                </Table.Td>
                <Table.Td>{actionStatusWords(r.status)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={query} />
    </Stack>
  );
}
