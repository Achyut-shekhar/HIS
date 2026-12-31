// A set-up lab test as the lab reads it: container, who releases, its parameters with the current ranges
// and limits, and the versions so far.
import { Badge, Group, List, Stack, Table, Text, Title } from "@mantine/core";
import { StatusBadge } from "../../../shared/masters/parts.jsx";
import { formatDay } from "../../../shared/when.js";
import { perParameter } from "./range-text.js";
import { containerWords, KIND_WORDS } from "./setup-form.js";

export function DefinitionView({ definition }) {
  const set = definition.currentSet;
  const rows = perParameter(definition.parameters, set?.ranges, set?.rules);
  return (
    <Stack gap="sm">
      <Group gap="md" wrap="wrap">
        <Text size="sm">
          <Text span fw={600}>
            Container:
          </Text>{" "}
          {containerWords(definition.container)}
        </Text>
        <Text size="sm">
          <Text span fw={600}>
            A pathologist must release the result:
          </Text>{" "}
          {definition.needsPathologist ? "Yes" : "No"}
        </Text>
      </Group>
      <Group gap="xs">
        <Title order={4}>Ranges, version {set?.version ?? "-"}</Title>
        <StatusBadge status={set?.status} />
        {set?.effectiveFrom && (
          <Text size="sm" c="dimmed">
            in effect from {formatDay(set.effectiveFrom)}
          </Text>
        )}
      </Group>
      {set?.note && <Text size="sm">{set.note}</Text>}
      <Table withTableBorder aria-label="Parameters, ranges and limits" verticalSpacing={6}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Parameter</Table.Th>
            <Table.Th>Ranges</Table.Th>
            <Table.Th>Limits</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((p) => (
            <Table.Tr key={p.code}>
              <Table.Td>
                <Text size="sm" fw={600}>
                  {p.name}
                </Text>
                <Text size="xs" c="dimmed">
                  {p.code}, {KIND_WORDS[p.kind] ?? p.kind}
                  {p.unit ? `, ${p.unit}` : ""}
                </Text>
              </Table.Td>
              <Table.Td>
                {p.kind === "TEXT" ? (
                  <Text size="sm" c="dimmed">
                    Text result: no ranges
                  </Text>
                ) : p.bands.length === 0 ? (
                  <Badge color="gray">No range: values show as no range</Badge>
                ) : (
                  <List size="sm" listStyleType="none" spacing={2}>
                    {p.bands.map((b) => (
                      <List.Item key={b}>{b}</List.Item>
                    ))}
                  </List>
                )}
              </Table.Td>
              <Table.Td>{p.limits || "-"}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {definition.versions?.length > 1 && (
        <Text size="xs" c="dimmed">
          Versions: {definition.versions.map((v) => `${v.version} (${v.status === "APPROVED" ? "approved" : "provisional"}, ${formatDay(v.effectiveFrom)})`).join("; ")}
        </Text>
      )}
    </Stack>
  );
}
