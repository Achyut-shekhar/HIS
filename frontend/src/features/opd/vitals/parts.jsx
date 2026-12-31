// How vitals are shown: a value's flag, the "Provisional ranges" badge, and
// one set of vitals (each value with its unit and the flag it was saved
// with). Used by Record vitals, the consultation and the visit page.
import { Badge, Group, Paper, SimpleGrid, Stack, Text } from "@mantine/core";
import { formatInstant } from "../../../shared/when.js";
import { celsiusToFahrenheit, FLAG_WORDS, FLAGGED_MEASURES, MEASURES, valueText } from "./vitals-form.js";

/** LOW and HIGH stand out; "No range for this age" is grey; in range is plain. */
const FLAG_LOOK = Object.freeze({
  LOW: { color: "red", variant: "filled" },
  HIGH: { color: "red", variant: "filled" },
  NO_RANGE: { color: "gray", variant: "light" },
});

/** The flag of one value: LOW, HIGH, "No range for this age", or (with showNormal) "In range". */
export function FlagBadge({ flag, showNormal = false }) {
  if (flag === "NORMAL") {
    return showNormal ? (
      <Text span size="sm" c="dimmed">
        {FLAG_WORDS.NORMAL}
      </Text>
    ) : null;
  }
  const look = FLAG_LOOK[flag];
  if (!look) return null;
  return (
    <Badge color={look.color} variant={look.variant} tt="none">
      {FLAG_WORDS[flag]}
    </Badge>
  );
}

/** "Provisional ranges" while the range set in force is not approved by the hospital's clinicians. */
export function ProvisionalBadge({ rangeSet }) {
  if (rangeSet?.status !== "PROVISIONAL") return null;
  return (
    <Badge color="yellow" variant="light" tt="none" title="The hospital's clinicians have not approved these ranges yet">
      Provisional ranges
    </Badge>
  );
}

/** "70.5 kg", "38.4 °C (101.1 °F)": a natural-unit value with its unit. */
export function valueWithUnit(m, value) {
  const text = valueText(m.measure, value);
  if (!text) return "";
  if (m.measure === "TEMPERATURE") return `${text} °C (${valueText("TEMPERATURE", celsiusToFahrenheit(value))} °F)`;
  return m.unit ? `${text} ${m.unit}` : text;
}

/**
 * One set of vitals: when, by whom, the range version it was checked
 * against, and each recorded value with its flag. A set entered in error is
 * struck through, with the reason. `action`: a button beside the heading.
 */
export function VitalsSetView({ set, action = null }) {
  const inError = set.status === "ENTERED_IN_ERROR";
  const shown = MEASURES.filter((m) => typeof set[m.field] === "number");
  return (
    <Paper withBorder p="sm" aria-label={`Vitals of ${formatInstant(set.recordedAt)}`}>
      <Stack gap="xs">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="xs">
            <Text fw={600}>{formatInstant(set.recordedAt)}</Text>
            {set.recordedBy?.displayName && (
              <Text size="sm" c="dimmed">
                by {set.recordedBy.displayName}
              </Text>
            )}
            {inError ? (
              <Badge color="gray" variant="light" tt="none">
                Entered in error
              </Badge>
            ) : (
              <ProvisionalBadge rangeSet={set.rangeSet} />
            )}
          </Group>
          {action}
        </Group>
        {inError && set.errorReason && <Text size="sm">Why: {set.errorReason}</Text>}
        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs" td={inError ? "line-through" : undefined} c={inError ? "dimmed" : undefined}>
          {shown.map((m) => (
            <div key={m.measure} role="group" aria-label={m.label}>
              <Text size="xs" c="dimmed">
                {m.label}
              </Text>
              <Group gap={4} wrap="wrap">
                <Text fw={600} inherit>
                  {valueWithUnit(m, set[m.field])}
                </Text>
                {!inError && FLAGGED_MEASURES.includes(m.measure) && <FlagBadge flag={set.flags?.[m.measure]} />}
              </Group>
            </div>
          ))}
        </SimpleGrid>
      </Stack>
    </Paper>
  );
}
