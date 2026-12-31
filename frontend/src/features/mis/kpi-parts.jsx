// Pieces the monthly MIS screens share (slice 37): the status badge, a KPI's number (never one for a KPI without a signed definition), a target, and the table of
// KPI values used by the monthly pack and the scorecard. The number comes from the server only when the status is SIGNED; the screen never works one out.
import { Badge, Table, Text } from "@mantine/core";
import { KPI_STATUS_LABELS, KPI_UNIT_SUFFIX, formatKpiValue } from "@his/shared/kpi-rules";

const STATUS_COLOR = { SIGNED: "green", UNSIGNED: "gray", NEEDS_RESIGNING: "orange", NO_SOURCE: "gray", NO_DATA: "gray" };

export const StatusBadge = ({ status }) => (
  <Badge color={STATUS_COLOR[status] ?? "gray"} variant={status === "NEEDS_RESIGNING" ? "filled" : "light"}>
    {KPI_STATUS_LABELS[status] ?? status}
  </Badge>
);

/** A number with its unit word where the number alone does not say it ("4.5 days"). "-" when there is none. */
export const numberText = (unit, value) => {
  const text = formatKpiValue(unit, value);
  const suffix = KPI_UNIT_SUFFIX[unit];
  return text === "-" || !suffix ? text : `${text} ${suffix}`;
};

/** A target in its unit, or "No target". */
export const targetText = (unit, target) => (target === null || target === undefined ? "No target" : numberText(unit, target));

/** "Signed v2". */
export const signedText = (version) => `Signed v${version}`;

/** The value cell: the number and "Signed v<n>" when signed, else only the status badge (no number). */
export function ValueCell({ row }) {
  if (row.status !== "SIGNED") return <StatusBadge status={row.status} />;
  return (
    <>
      <Text component="span" fw={600}>
        {numberText(row.unit, row.value)}
      </Text>{" "}
      <Text component="span" size="xs" c="dimmed">
        {signedText(row.definitionVersion)}
      </Text>
    </>
  );
}

/** The KPIs of one section, as a table. last: show last month's value (the pack only). */
export function ValuesTable({ rows, label, last = false }) {
  return (
    <Table withTableBorder aria-label={label}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>KPI</Table.Th>
          <Table.Th>Value</Table.Th>
          {last && <Table.Th>Last month</Table.Th>}
          <Table.Th>Target</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) => (
          <Table.Tr key={r.code}>
            <Table.Td>{r.label}</Table.Td>
            <Table.Td>
              <ValueCell row={r} />
            </Table.Td>
            {last && <Table.Td>{numberText(r.unit, r.previousValue)}</Table.Td>}
            <Table.Td>{targetText(r.unit, r.target)}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
