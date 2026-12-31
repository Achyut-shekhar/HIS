// A set-up imaging study as the desk and the radiologist read it: modality, slot length, contrast,
// preparation, and the report template with its three sections as the radiologist will see them.
import { Card, Group, Stack, Text, Title } from "@mantine/core";
import { StatusBadge } from "../../../shared/masters/parts.jsx";
import { formatDay } from "../../../shared/when.js";
import { modalityWords, slotWords } from "../words.js";
import { TEMPLATE_FIELDS } from "./study-form.js";

export function StudyDefinitionView({ definition }) {
  const v = definition.currentVersion;
  return (
    <Stack gap="sm">
      <Group gap="xs">
        <Title order={4}>Version {v.version}</Title>
        <StatusBadge status={v.status} />
        {v.effectiveFrom && (
          <Text size="sm" c="dimmed">
            in effect from {formatDay(v.effectiveFrom)}
          </Text>
        )}
      </Group>
      {v.note && <Text size="sm">{v.note}</Text>}
      <Group gap="md" wrap="wrap">
        <Text size="sm">
          <Text span fw={600}>
            Modality:
          </Text>{" "}
          {modalityWords(definition.modality)}
        </Text>
        <Text size="sm">
          <Text span fw={600}>
            Slot length:
          </Text>{" "}
          {slotWords(v.slotMinutes)}
        </Text>
        <Text size="sm">
          <Text span fw={600}>
            Uses contrast:
          </Text>{" "}
          {v.usesContrast ? "Yes" : "No"}
        </Text>
      </Group>
      <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
        <Text span fw={600}>
          Preparation:
        </Text>{" "}
        {v.preparation ?? "None"}
      </Text>
      <Card withBorder aria-label="Report template">
        <Stack gap="xs">
          <Text size="xs" c="dimmed">
            The report template: what the radiologist sees when a report is opened.
          </Text>
          {TEMPLATE_FIELDS.map((f) => (
            <div key={f.name}>
              <Text size="sm" fw={600}>
                {f.label}
              </Text>
              <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                {v[f.name] === "" ? "(empty)" : v[f.name]}
              </Text>
            </div>
          ))}
        </Stack>
      </Card>
      {definition.versions?.length > 1 && (
        <Text size="xs" c="dimmed">
          Versions: {definition.versions.map((x) => `${x.version} (${x.status === "APPROVED" ? "approved" : "provisional"}, ${formatDay(x.effectiveFrom)})`).join("; ")}
        </Text>
      )}
    </Stack>
  );
}
