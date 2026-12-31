// Waste handover (/facilities/waste/handover, facilities.waste.handover): the waiting bags by unit and category with the Over 48 hours flag, Hand over (operator,
// vehicle, collector, manifest, entries left out with a reason; the handover page opens afterwards), and the Operators the in-charge keeps (Add operator, Edit,
// inactive, the authorisation date with an Ended badge).
import { useState } from "react";
import { Alert, Badge, Button, Checkbox, Group, Stack, Table, Text } from "@mantine/core";
import { useNavigate } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { HandoverDialog, OperatorDialog } from "./dialogs.jsx";
import { CategoryBadge, FlagBadges, QueryState, hoursText, kg } from "./parts.jsx";
import { useWasteOperators, useWasteWaiting } from "./waste.queries.js";

function WaitingTable({ rows }) {
  return (
    <Table withTableBorder aria-label="Waiting for handover">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Unit</Table.Th>
          <Table.Th>Category</Table.Th>
          <Table.Th>Bags</Table.Th>
          <Table.Th>Weight</Table.Th>
          <Table.Th>Entries</Table.Th>
          <Table.Th>Oldest</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) => (
          <Table.Tr key={`${r.unit.id}-${r.category}`}>
            <Table.Td>{r.unit.name}</Table.Td>
            <Table.Td>
              <CategoryBadge category={r.category} />
            </Table.Td>
            <Table.Td>{r.bags}</Table.Td>
            <Table.Td>{kg(r.grams)}</Table.Td>
            <Table.Td>{r.entries}</Table.Td>
            <Table.Td>
              <Group gap={4}>
                <Text size="sm">{hoursText(r.ageHours)}</Text>
                <FlagBadges flags={r.flags} />
              </Group>
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

function Operators() {
  const [includeInactive, setIncludeInactive] = useState(false);
  const operators = useWasteOperators(includeInactive);
  const [editing, setEditing] = useState(null); // null | "new" | an operator
  const list = operators.data?.operators ?? [];
  return (
    <Stack>
      <Group justify="space-between">
        <Text fw={600}>Operators</Text>
        <Group>
          <Checkbox label="Show inactive operators" checked={includeInactive} onChange={(e) => setIncludeInactive(e.currentTarget.checked)} />
          <Button onClick={() => setEditing("new")}>Add operator</Button>
        </Group>
      </Group>
      <QueryState query={operators} what="the operators" />
      {operators.isSuccess && list.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No operator is recorded yet. Add the authorised operator before the first handover.
        </Text>
      )}
      {list.length > 0 && (
        <Table withTableBorder aria-label="Operators">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Operator</Table.Th>
              <Table.Th>Authorisation number</Table.Th>
              <Table.Th>Authorised until</Table.Th>
              <Table.Th>Phone</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {list.map((o) => (
              <Table.Tr key={o.id}>
                <Table.Td>
                  {o.name} {!o.active && <Badge color="gray" variant="light">Inactive</Badge>}
                </Table.Td>
                <Table.Td>{o.authorisationNo}</Table.Td>
                <Table.Td>
                  <Group gap={6}>
                    <Text size="sm">{formatDay(o.authorisedUntil)}</Text>
                    {o.authorisationEnded && (
                      <Badge color="red" variant="light">
                        Ended
                      </Badge>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td>{o.phone ?? ""}</Table.Td>
                <Table.Td>
                  <Button size="xs" variant="default" onClick={() => setEditing(o)}>
                    Edit
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {editing && <OperatorDialog key={editing === "new" ? "new" : `${editing.id}-${editing.version}`} operator={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </Stack>
  );
}

export function WasteHandoverPage() {
  const navigate = useNavigate();
  const waiting = useWasteWaiting();
  const [handing, setHanding] = useState(false);
  const rows = waiting.data?.rows ?? [];
  const over48 = rows.some((r) => r.flags.length > 0);
  return (
    <Stack maw={1200}>
      <PageHeader title="Waste handover" action={<Button onClick={() => setHanding(true)}>Hand over</Button>}>
        <Text size="sm" c="dimmed">
          Bags wait here until they are handed over to the authorised operator. Hand over takes every bag waiting that was recorded before you press it.
        </Text>
      </PageHeader>
      {over48 && (
        <Alert color="red" role="alert">
          Some bags have waited more than 48 hours. Hand them over as soon as you can.
        </Alert>
      )}
      <QueryState query={waiting} what="the waiting bags" />
      {waiting.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          Nothing is waiting for handover.
        </Text>
      )}
      {rows.length > 0 && <WaitingTable rows={rows} />}
      <Operators />
      {handing && <HandoverDialog onClose={() => setHanding(false)} onDone={({ handover }) => navigate(`/facilities/waste/handovers/${handover.id}`)} />}
    </Stack>
  );
}
