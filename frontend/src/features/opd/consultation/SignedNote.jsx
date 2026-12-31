// A signed consultation note, read-only: the latest version in full, and
// every earlier version under "Earlier versions" (an amendment never
// overwrites: each version stays readable, with who signed it, when, and why
// it was amended). Used by the consultation and the visit page.
import { Accordion, Badge, Group, Stack, Table, Text } from "@mantine/core";
import { formatInstant } from "../../../shared/when.js";
import { NOTE_SECTIONS, versionsNewestFirst } from "./note-form.js";

function Diagnoses({ diagnoses }) {
  if (!diagnoses?.length) return null;
  const sorted = [...diagnoses].sort((a, b) => Number(b.isPrincipal) - Number(a.isPrincipal));
  return (
    <Stack gap={4}>
      <Text size="sm" fw={700}>
        Diagnoses (ICD-10)
      </Text>
      <Table aria-label="Diagnoses">
        <Table.Tbody>
          {sorted.map((d) => (
            <Table.Tr key={d.code}>
              <Table.Td w={90}>
                <Text ff="monospace">{d.code}</Text>
              </Table.Td>
              <Table.Td>
                {d.title}
                {d.qualifier ? <Text span c="dimmed" inherit>{` (${d.qualifier})`}</Text> : null}
              </Table.Td>
              <Table.Td w={110}>
                {d.isPrincipal && (
                  <Badge color="blue" variant="light" tt="none">
                    Principal
                  </Badge>
                )}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}

/** One signed version: who signed it and when, why it was amended, its sections and diagnoses. */
export function NoteVersion({ version }) {
  const sections = NOTE_SECTIONS.filter((s) => typeof version[s.field] === "string" && version[s.field].trim() !== "");
  return (
    <Stack gap="sm" aria-label={`Version ${version.versionNo}`}>
      <Group gap="xs">
        <Badge color="gray" variant="light" tt="none">
          Version {version.versionNo}
        </Badge>
        <Text size="sm">
          Signed {formatInstant(version.signedAt)}
          {version.signedBy?.displayName ? ` by ${version.signedBy.displayName}` : ""}
        </Text>
      </Group>
      {version.amendmentReason && <Text size="sm">Amended because: {version.amendmentReason}</Text>}
      {sections.map((s) => (
        <div key={s.field}>
          <Text size="sm" fw={700}>
            {s.label}
          </Text>
          <Text style={{ whiteSpace: "pre-wrap" }}>{version[s.field]}</Text>
        </div>
      ))}
      <Diagnoses diagnoses={version.diagnoses} />
    </Stack>
  );
}

/** The latest signed version, then the earlier ones; nothing when none is signed. */
export function SignedNote({ note }) {
  const versions = versionsNewestFirst(note);
  if (versions.length === 0) return null;
  const [latest, ...earlier] = versions;
  return (
    <Stack gap="md">
      <NoteVersion version={latest} />
      {earlier.length > 0 && (
        <Accordion variant="contained" aria-label="Earlier versions">
          {earlier.map((v) => (
            <Accordion.Item key={v.versionNo} value={String(v.versionNo)}>
              <Accordion.Control>
                Version {v.versionNo}, signed {formatInstant(v.signedAt)}
              </Accordion.Control>
              <Accordion.Panel>
                <NoteVersion version={v} />
              </Accordion.Panel>
            </Accordion.Item>
          ))}
        </Accordion>
      )}
    </Stack>
  );
}
