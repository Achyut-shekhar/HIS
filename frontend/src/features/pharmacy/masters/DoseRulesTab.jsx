// The Dose rules tab: the current version of the one hospital-wide set, its Provisional or Approved
// badge, and its rules by generic. Propose dose rule changes opens a form filled in from this version.
import { Alert, Button, Group, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PendingList, StatusBadge } from "../../../shared/masters/parts.jsx";
import { formatDay } from "../../../shared/when.js";
import { routeWords, unitWords } from "./formulary-form.js";
import { useDoseRules } from "./masters.queries.js";

export const DOSE_RULES_PROPOSE_PATH = "/pharmacy/formulary/dose-rules/propose";

/** The rules grouped by generic, in the order given (the server sorts by generic name then route). */
export function groupByGeneric(rules) {
  const out = [];
  for (const r of rules) {
    const last = out.at(-1);
    if (last && last.genericId === r.genericId) last.rules.push(r);
    else out.push({ genericId: r.genericId, genericName: r.genericName, rules: [r] });
  }
  return out;
}

export function DoseRulesTab({ canPropose }) {
  const query = useDoseRules();
  if (query.isLoading) return <Text size="sm">Reading...</Text>;
  if (query.isError) {
    return (
      <Alert color="red" role="alert">
        <Group justify="space-between">
          <Text size="sm">{describeError(query.error).message}</Text>
          <Button size="xs" onClick={() => query.refetch()}>
            Try again
          </Button>
        </Group>
      </Alert>
    );
  }
  const set = query.data?.doseRules;
  if (!set) return <Text size="sm">There are no dose rules yet.</Text>;
  return (
    <Stack gap="sm">
      <Group justify="space-between" wrap="wrap">
        <Group gap="xs">
          <Title order={4}>Dose rules, version {set.version}</Title>
          <StatusBadge status={set.status} />
          <Text size="sm" c="dimmed">
            in effect from {formatDay(set.effectiveFrom)}
          </Text>
        </Group>
        {canPropose && (
          <Button component={Link} to={DOSE_RULES_PROPOSE_PATH}>
            Propose dose rule changes
          </Button>
        )}
      </Group>
      {set.status === "PROVISIONAL" && (
        <Alert color="orange" role="note">
          These dose rules were loaded with the system and have not been approved by the drugs committee. Propose them as they are (with a note) to approve them.
        </Alert>
      )}
      {set.note && <Text size="sm">{set.note}</Text>}
      <PendingList pending={set.pending} />
      <Table withTableBorder aria-label="Dose rules" verticalSpacing={4}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Generic</Table.Th>
            <Table.Th>Route</Table.Th>
            <Table.Th>Unit</Table.Th>
            <Table.Th>Smallest single dose</Table.Th>
            <Table.Th>Largest single dose</Table.Th>
            <Table.Th>Largest daily dose</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {groupByGeneric(set.rules).flatMap((g) =>
            g.rules.map((r, i) => (
              <Table.Tr key={`${r.genericId}|${r.route}|${r.doseUnit}`}>
                <Table.Td fw={i === 0 ? 600 : 400}>{i === 0 ? g.genericName : ""}</Table.Td>
                <Table.Td>{routeWords(r.route)}</Table.Td>
                <Table.Td>{unitWords(r.doseUnit)}</Table.Td>
                <Table.Td>{r.minSingle}</Table.Td>
                <Table.Td>{r.maxSingle}</Table.Td>
                <Table.Td>{r.maxDaily}</Table.Td>
              </Table.Tr>
            )),
          )}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}
