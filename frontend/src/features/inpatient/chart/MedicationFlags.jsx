// The medication flags of a list row (slice 20): missed doses in the last 24 hours and medicines rejected by the
// pharmacy. Computed by the server; a row without the numbers (an older answer) shows a dash. Words as well as colour.
import { Badge, Group, Text } from "@mantine/core";

/** A count in a table cell: "-" when the answer has none, the plain 0, or a badge for 1 or more. */
export function MedicationCount({ n, kind }) {
  if (typeof n !== "number") return <Text size="sm">-</Text>;
  if (n === 0) return <Text size="sm">0</Text>;
  if (kind === "rejected")
    return (
      <Badge color="orange" variant="light" tt="none">
        {n}
      </Badge>
    );
  return (
    <Badge color="red" variant="light" tt="none">
      {n}
    </Badge>
  );
}

/** The flags of the doctor's Inpatients row: only what is above 0 shows. */
export function MedicationRowFlags({ r }) {
  const missed = typeof r.missedDoses24h === "number" && r.missedDoses24h > 0;
  const rejected = typeof r.rejectedByPharmacy === "number" && r.rejectedByPharmacy > 0;
  if (!missed && !rejected) return null;
  return (
    <Group gap={4}>
      {missed && (
        <Badge color="red" variant="light" tt="none">
          Missed doses: {r.missedDoses24h}
        </Badge>
      )}
      {rejected && (
        <Badge color="orange" variant="light" tt="none">
          Rejected by pharmacy: {r.rejectedByPharmacy}
        </Badge>
      )}
    </Group>
  );
}
