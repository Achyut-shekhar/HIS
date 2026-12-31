// Small parts the emergency screens share: the category badge, the state badge, the MLC badge, the "who" line.
import { Badge, Text } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { boardStateWords, categoryWords, SEX_WORDS } from "./words.js";

const CATEGORY_COLOR = { RED: "red", YELLOW: "yellow", GREEN: "green" };
const STATE_COLOR = { WAITING_FOR_TRIAGE: "gray", WAITING_FOR_DOCTOR: "orange", WITH_DOCTOR: "blue", DISPOSED: "grape", HANDED_OVER: "green" };

/** "Red: Immediate" in the category's colour, or "Not triaged". */
export function CategoryBadge({ category, name = null }) {
  if (!category) {
    return (
      <Badge color="gray" variant="light" tt="none">
        Not triaged
      </Badge>
    );
  }
  return (
    <Badge color={CATEGORY_COLOR[category]} variant="filled" c={category === "YELLOW" ? "dark" : undefined} tt="none">
      {categoryWords(category, name)}
    </Badge>
  );
}

export function StateBadge({ row }) {
  return (
    <Badge color={STATE_COLOR[row.state] ?? "gray"} variant="light" tt="none">
      {boardStateWords(row)}
    </Badge>
  );
}

/** The medico-legal flag: everyone with the case sees that it is one, never a detail. */
export function MlcBadge() {
  return (
    <Badge color="violet" variant="filled" title="This is a medico-legal case">
      MLC
    </Badge>
  );
}

export function UnknownBadge() {
  return (
    <Badge color="orange" variant="filled">
      Unknown patient
    </Badge>
  );
}

/** "~35 y · Male" for an EdPatient (the age is an estimate for an unknown patient). */
export function ageSexText(patient) {
  const age = patient.ageText ? `${patient.ageEstimated && !String(patient.ageText).startsWith("~") ? "~" : ""}${patient.ageText}` : "";
  return [age, SEX_WORDS[patient.sex]].filter(Boolean).join(" · ");
}

/** The patient's UHID in the usual grouping, monospace. */
export function UhidText({ uhid, size = "xs" }) {
  return (
    <Text size={size} c="dimmed" ff="monospace" span>
      {formatUhid(uhid)}
    </Text>
  );
}
