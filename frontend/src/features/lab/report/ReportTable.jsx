// A released report's values: parameter, result, unit, reference range, flag,
// and "Delta" with the previous value. Shared by the doctor's card and the
// report page. A value with no range says "No range", never "normal".
import { Badge, Group, Table, Text } from "@mantine/core";
import { formatDay } from "../../../shared/when.js";
import { fromUhidText } from "../../patients/index.js";
import { flagWords, rangeWords } from "../words.js";

// Mantine colours of the flags (a const map in this file: the contrast test reads it).
const FLAG_COLOR = Object.freeze({ NORMAL: "green", LOW: "orange", HIGH: "orange", CRITICAL_LOW: "red", CRITICAL_HIGH: "red", NO_RANGE: "gray" });

/** A flag as a badge: "High", "Critical low", "No range". Nothing when there is no flag. */
export function FlagBadge({ flag }) {
  if (!flag) return null;
  return (
    <Badge variant="light" color={FLAG_COLOR[flag] ?? "gray"}>
      {flagWords(flag)}
    </Badge>
  );
}

export function DeltaNote({ row }) {
  if (!row.delta) return null;
  return (
    <Badge variant="light" color="grape" title="Changed more than expected since the last result">
      {`Delta${row.previousValue ? `: previous ${row.previousValue}${row.previousAt ? ` on ${formatDay(row.previousAt)}` : ""}${row.previousFromUhid ? `, ${fromUhidText(row.previousFromUhid)}` : ""}` : ""}`}
    </Badge>
  );
}

export function ReportTable({ parameters, label = "Results" }) {
  return (
    <Table withTableBorder aria-label={label}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Test</Table.Th>
          <Table.Th>Result</Table.Th>
          <Table.Th>Unit</Table.Th>
          <Table.Th>Reference range</Table.Th>
          <Table.Th>Flag</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {parameters.map((row) => (
          <Table.Tr key={row.name}>
            <Table.Td>{row.name}</Table.Td>
            <Table.Td>
              <Text fw={700} size="sm">
                {row.value}
              </Text>
            </Table.Td>
            <Table.Td>{row.unit}</Table.Td>
            <Table.Td>{rangeWords(row.range)}</Table.Td>
            <Table.Td>
              <Group gap={6}>
                <FlagBadge flag={row.flag} />
                <DeltaNote row={row} />
              </Group>
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
