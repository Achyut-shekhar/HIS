// Small pieces the OPD screens share: a visit's status badge, and the
// visit's patient as the visit view names them.
import { Badge, Group, Text } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { dayStateWords, SEX_SHORT, visitStatusWords } from "../words.js";

/** Badge colours: what needs someone's attention stands out. */
const STATUS_COLOR = Object.freeze({
  REGISTERED: "orange",
  WAITING: "blue",
  IN_CONSULTATION: "green",
  COMPLETED: "gray",
  CANCELLED: "red",
  NOT_SEEN: "gray",
});

/** The visit's patient, as the visit view names them: name, UHID, age and sex. */
export function VisitPatientLine({ patient }) {
  return (
    <Group gap="md" wrap="wrap" aria-label="Patient">
      <Text fw={700} size="lg">
        {patient.fullName}
      </Text>
      <Text ff="monospace" size="lg">
        {formatUhid(patient.uhid)}
      </Text>
      <Text>{[patient.ageText, SEX_SHORT[patient.sex]].filter(Boolean).join(" · ")}</Text>
    </Group>
  );
}

/** The status, and Closed or Left open beside it when the visit's day has ended (dayState from the API). */
export function StatusBadge({ status, dayState }) {
  const day = dayStateWords(dayState);
  return (
    <Group gap={6} wrap="nowrap" display="inline-flex">
      <Badge color={STATUS_COLOR[status] ?? "gray"} variant="light" size="lg">
        {visitStatusWords(status)}
      </Badge>
      {day && (
        <Badge color={dayState === "LEFT_OPEN" ? "orange" : "gray"} variant="light" size="lg">
          {day}
        </Badge>
      )}
    </Group>
  );
}
