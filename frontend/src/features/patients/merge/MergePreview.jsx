// The two records side by side, and the clashes between them (a merge's preview: shared/src/contracts/patient-merge.js).
// Shared by the Merge records screen (clashes with a tick-box per warning) and the two Review components of the approvals
// inbox (read-only: which warnings were ticked, and the clashes as of now).
import { Alert, Badge, Checkbox, Group, Paper, Stack, Table, Text } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { formatDay } from "../../../shared/when.js";
import { formatMobile, SEX_LABEL } from "../format.js";
import { clashDetailText, clashText } from "./merge-words.js";

function Cell({ children }) {
  return <Table.Td>{children}</Table.Td>;
}

/** Identifiers as "Old hospital number OPD42, ...", or "None". */
const KIND_WORDS = Object.freeze({ LEGACY_MRN: "Old hospital number" });
const identifiersText = (list) => (list.length === 0 ? "None" : list.map((i) => `${KIND_WORDS[i.kind] ?? i.kind} ${i.value}`).join(", "));

/** The two records in two columns: the one that stays, and the one merged into it. */
export function SideBySide({ survivor, merged }) {
  const rows = [
    ["Name", (r) => r.fullName],
    ["UHID", (r) => <Text span ff="monospace">{formatUhid(r.uhid)}</Text>],
    ["Sex", (r) => SEX_LABEL[r.sex] ?? r.sex],
    ["Age", (r) => r.ageText ?? "Not recorded"],
    ["Mobile", (r) => (r.mobile ? formatMobile(r.mobile) : "No mobile")],
    ["Identifiers", (r) => identifiersText(r.identifiers)],
    [
      "Record type",
      (r) =>
        r.isUnknown ? (
          <Badge color="orange" variant="light">
            Unknown patient
          </Badge>
        ) : (
          "Known patient"
        ),
    ],
    ["Visits", (r) => r.counts.visits],
    ["Emergency cases", (r) => r.counts.emergencyCases],
    ["Allergies", (r) => r.counts.allergies],
  ];
  return (
    <Table withTableBorder aria-label="The two records">
      <Table.Thead>
        <Table.Tr>
          <Table.Th />
          <Table.Th>Record that stays</Table.Th>
          <Table.Th>Record merged into it</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map(([label, read]) => (
          <Table.Tr key={label}>
            <Table.Th scope="row">{label}</Table.Th>
            <Cell>{read(survivor)}</Cell>
            <Cell>{read(merged)}</Cell>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/**
 * The clashes: blocking ones in red, each saying what to do; warnings orange.
 * `acknowledged` (a list of warning codes) with `onToggle(code)` gives each warning a tick-box (Merge records);
 * with `acknowledged` only, each warning says whether it was ticked (the Review screens); without, plain lines.
 */
export function ClashList({ clashes, acknowledged = null, onToggle = null }) {
  if (clashes.length === 0) {
    return (
      <Text size="sm" c="dimmed" role="status">
        No clashes found between these two records.
      </Text>
    );
  }
  return (
    <Stack gap="xs" aria-label="Clashes">
      {clashes.map((c) => {
        const detail = clashDetailText(c, formatDay);
        return (
          <Paper key={c.code} withBorder p="xs" data-clash={c.code} style={{ borderColor: c.blocking ? "var(--mantine-color-red-6)" : "var(--mantine-color-orange-6)" }}>
            {c.blocking ? (
              <Alert color="red" role="alert" title="Cannot merge yet" p="xs">
                {clashText(c.code)}
                {detail && ` (${detail})`}
              </Alert>
            ) : onToggle ? (
              <Checkbox
                checked={acknowledged?.includes(c.code) === true}
                onChange={() => onToggle(c.code)}
                label={`${clashText(c.code)}${detail ? ` (${detail})` : ""} I checked this.`}
              />
            ) : (
              <Group gap="xs" wrap="nowrap" align="flex-start">
                <Badge color={acknowledged?.includes(c.code) ? "green" : "orange"} variant="light">
                  {acknowledged === null ? "Warning" : acknowledged.includes(c.code) ? "Acknowledged" : "Not acknowledged"}
                </Badge>
                <Text size="sm">
                  {clashText(c.code)}
                  {detail && ` (${detail})`}
                </Text>
              </Group>
            )}
          </Paper>
        );
      })}
    </Stack>
  );
}
