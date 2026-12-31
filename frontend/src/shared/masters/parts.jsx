// Small pieces the masters screens share: state badges, the waiting-requests list and old-against-new tables.
import { Anchor, Badge, Group, List, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { formatInstant } from "../when.js";
import { opWords, stateWords, statusWords, STATE_COLOR, STATUS_COLOR } from "./words.js";

export function StateBadge({ state }) {
  return <Badge color={STATE_COLOR[state] ?? "gray"}>{stateWords(state)}</Badge>;
}

/** Provisional or Approved, with the version when there is one. */
export function StatusBadge({ status, version = null }) {
  if (!status) return null;
  return <Badge color={STATUS_COLOR[status] ?? "gray"}>{`${statusWords(status)}${version ? ` (version ${version})` : ""}`}</Badge>;
}

/** The requests waiting about one subject: who proposed what, with a link to read it. */
export function PendingList({ pending }) {
  if (!pending || pending.length === 0) return null;
  return (
    <List size="sm" aria-label="Waiting for approval" spacing={2}>
      {pending.map((p) => (
        <List.Item key={p.requestId}>
          <Badge size="sm" color="yellow" mr={6}>
            Waiting for approval
          </Badge>
          {opWords(p.op)}: {p.summary} ({p.proposedBy?.fullName ?? "someone"}, {formatInstant(p.proposedAt)}){" "}
          <Anchor component={Link} to={`/approvals/${p.requestId}`} size="sm">
            Read
          </Anchor>
          {p.note && (
            <Text size="xs" c="dimmed">
              {p.note}
            </Text>
          )}
        </List.Item>
      ))}
    </List>
  );
}

/** A small badge for a list row that has requests waiting. */
export function WaitingBadge({ pending }) {
  if (!pending || pending.length === 0) return null;
  return (
    <Badge color="yellow" size="sm">
      Waiting for approval
    </Badge>
  );
}

const CHANGED = { backgroundColor: "var(--mantine-color-yellow-light)" };

/**
 * Old against new, one row per field: rows are { label, before, after } (text). With `before` undefined the
 * table shows the new values only (a create). A changed row is highlighted and says so in words.
 */
export function DiffTable({ rows, label = "Changes", showBefore = true, beforeHeader = "Before", afterHeader = "After" }) {
  return (
    <Table withTableBorder aria-label={label} verticalSpacing={4}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Field</Table.Th>
          {showBefore && <Table.Th>{beforeHeader}</Table.Th>}
          <Table.Th>{afterHeader}</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) => {
          const changed = showBefore && r.before !== r.after;
          return (
            <Table.Tr key={r.label} data-changed={changed ? "true" : "false"} style={changed ? CHANGED : undefined}>
              <Table.Td>{r.label}</Table.Td>
              {showBefore && <Table.Td style={{ whiteSpace: "pre-wrap" }}>{r.before === "" || r.before === null || r.before === undefined ? "-" : r.before}</Table.Td>}
              <Table.Td style={{ whiteSpace: "pre-wrap" }}>
                <Group gap={6} wrap="nowrap" align="flex-start">
                  <span>{r.after === "" || r.after === null || r.after === undefined ? "-" : r.after}</span>
                  {changed && (
                    <Badge size="xs" color="yellow">
                      Changed
                    </Badge>
                  )}
                </Group>
              </Table.Td>
            </Table.Tr>
          );
        })}
      </Table.Tbody>
    </Table>
  );
}
