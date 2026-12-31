// The versions of a medico-legal record, as they are read (latest first): what was told and seen, the police
// intimation, and who recorded it when. An earlier version is never changed: each update is a new version.
import { Badge, Card, Group, SimpleGrid, Stack, Text } from "@mantine/core";
import { formatInstant } from "../../../shared/when.js";
import { intimationWords, mlcNatureWords } from "../words.js";

function Field({ label, children }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
        {children}
      </Text>
    </div>
  );
}

export function MlcVersionView({ versions }) {
  return (
    <Stack gap="sm" role="list" aria-label="Versions of the medico-legal record">
      {versions.map((v, i) => (
        <Card key={v.versionNo} withBorder padding="sm" role="listitem" aria-label={`Version ${v.versionNo}`}>
          <Stack gap="xs">
            <Group gap="xs">
              <Text fw={700}>Version {v.versionNo}</Text>
              {i === 0 && (
                <Badge variant="light" color="gray">
                  Latest
                </Badge>
              )}
              <Text size="xs" c="dimmed">
                {formatInstant(v.recordedAt)} · {v.recordedBy?.fullName}
              </Text>
            </Group>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <Field label="Nature of the case">{mlcNatureWords(v.nature)}</Field>
              <Field label="Police station">{v.policeStation}</Field>
              <Field label="Police told">
                {formatInstant(v.intimatedAt)}, {intimationWords(v.intimationMode).toLowerCase()}
              </Field>
              <Field label="Brought by the police">{v.broughtByPolice ? "Yes" : "No"}</Field>
              <Field label="Officer">{v.officerName ?? "Not recorded"}</Field>
              <Field label="GD entry number">{v.gdEntryNo ?? "Not recorded"}</Field>
            </SimpleGrid>
            <Field label="History as told">{v.historyAsTold}</Field>
            <Field label="Injuries noted">{v.injuriesNoted}</Field>
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}
