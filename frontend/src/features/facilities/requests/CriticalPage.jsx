// Critical maintenance (/facilities/critical, for the medical superintendent): escalations of CRITICAL requests that are still open, from the escalation check
// (POST /facilities/escalations/search with priority CRITICAL). A row says which delay was crossed, when it was escalated, and links to the request.
import { Anchor, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { overdueWords } from "../words.js";
import { ListBody, StateBadge, formatInstant } from "./parts.jsx";
import { useEscalations } from "./requests.queries.js";

export function CriticalPage() {
  const query = useEscalations({ priority: "CRITICAL", openOnly: true });
  return (
    <Stack maw={1100}>
      <PageHeader title="Critical maintenance">
        <Text size="sm" c="dimmed">
          Critical faults still open past their time limit. Nobody is messaged: this list is where they show.
        </Text>
      </PageHeader>
      <ListBody query={query} pick="escalations" label="Critical maintenance" what="the critical requests" empty="No critical request is past its time limit.">
        {(rows) => (
          <Table withTableBorder aria-label="Critical maintenance">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Request</Table.Th>
                <Table.Th>Delay</Table.Th>
                <Table.Th>Escalated</Table.Th>
                <Table.Th>Where</Table.Th>
                <Table.Th>State</Table.Th>
                <Table.Th>Assigned to</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((e) => (
                <Table.Tr key={e.id}>
                  <Table.Td>
                    <Anchor component={Link} to={`/facilities/requests/${e.request.id}`} size="sm">
                      {e.request.number}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>{overdueWords(e.kind)}</Table.Td>
                  <Table.Td>{formatInstant(e.escalatedAt)}</Table.Td>
                  <Table.Td>
                    {e.request.unit.name}
                    <Text size="xs" c="dimmed">
                      {e.request.place}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <StateBadge state={e.request.state} />
                  </Table.Td>
                  <Table.Td>{e.request.assignee ? e.request.assignee.fullName : "Not assigned"}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </ListBody>
    </Stack>
  );
}
