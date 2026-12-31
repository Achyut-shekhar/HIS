// What a pathologist reads before deciding a lab test setup change (GET /approvals/:id, kind
// lab.test_setup_change). A new setup shows its container, parameters, ranges and limits. New ranges show,
// for every parameter, its bands and limits before and after, changed ones highlighted.
import { Badge, List, Table, Text } from "@mantine/core";
import { DiffTable } from "../../../shared/masters/parts.jsx";
import { readDetail } from "../../../shared/masters/detail.js";
import { ReviewFrame } from "../../../shared/masters/ReviewFrame.jsx";
import { YES_NO } from "../../../shared/masters/words.js";
import { perParameter } from "./range-text.js";
import { containerWords, KIND_WORDS } from "./setup-form.js";

const Lines = ({ lines, empty }) =>
  lines.length === 0 ? (
    <Text size="sm" c="dimmed">
      {empty}
    </Text>
  ) : (
    <List size="sm" listStyleType="none" spacing={2}>
      {lines.map((l) => (
        <List.Item key={l}>{l}</List.Item>
      ))}
    </List>
  );

const block = (p) => [...p.bands, ...(p.limits ? [p.limits] : [])];
const NONE = "No range or limits";

/** The per-parameter table: bands and limits before (null for a new setup) and after. */
function BandTable({ parameters, before, after }) {
  const old = before ? perParameter(parameters, before.ranges, before.rules) : null;
  const next = perParameter(parameters, after.ranges, after.rules);
  return (
    <Table withTableBorder aria-label="Ranges by parameter" verticalSpacing={6}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Parameter</Table.Th>
          {old && <Table.Th>Before</Table.Th>}
          <Table.Th>{old ? "After" : "Proposed"}</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {next.map((p, i) => {
          const was = old ? block(old[i]) : null;
          const now = block(p);
          const changed = was !== null && was.join("|") !== now.join("|");
          return (
            <Table.Tr key={p.code} data-parameter={p.code} data-changed={changed ? "true" : "false"} style={changed ? { backgroundColor: "var(--mantine-color-yellow-light)" } : undefined}>
              <Table.Td>
                <Text size="sm" fw={600}>
                  {p.name}
                </Text>
                <Text size="xs" c="dimmed">
                  {p.code}, {KIND_WORDS[p.kind] ?? p.kind}
                  {p.unit ? `, ${p.unit}` : ""}
                </Text>
              </Table.Td>
              {was && (
                <Table.Td>
                  <Lines lines={was} empty={p.kind === "TEXT" ? "Text result" : NONE} />
                </Table.Td>
              )}
              <Table.Td>
                <Lines lines={now} empty={p.kind === "TEXT" ? "Text result" : NONE} />
                {changed && (
                  <Badge size="xs" color="yellow" mt={4}>
                    Changed
                  </Badge>
                )}
              </Table.Td>
            </Table.Tr>
          );
        })}
      </Table.Tbody>
    </Table>
  );
}

/** Whether the new set says the same as the base set, parameter by parameter (the words of every band and limit). */
function isUnchanged(before, after) {
  if (!before) return false;
  const a = perParameter(before.parameters, before.ranges, before.rules).map(block);
  const z = perParameter(before.parameters, after.ranges, after.rules).map(block);
  return JSON.stringify(a) === JSON.stringify(z);
}

export function TestSetupChangeReview({ request, detail }) {
  const review = readDetail(detail);
  const { change: c, before: b, op } = review;
  if (!c) return null;
  return (
    <ReviewFrame request={request} review={review}>
      {op === "DEFINITION_CREATE" && (
        <>
          <DiffTable
            showBefore={false}
            afterHeader="Proposed"
            rows={[
              { label: "Container", after: containerWords(c.container) },
              { label: "A pathologist must release the result", after: YES_NO(c.needsPathologist) },
              { label: "Parameters", after: c.parameters.map((p) => `${p.code} ${p.name}${p.unit ? ` (${p.unit})` : ""}, ${KIND_WORDS[p.kind] ?? p.kind}`).join("\n") },
            ]}
          />
          <BandTable parameters={c.parameters} before={null} after={c} />
        </>
      )}
      {op === "DEFINITION_UPDATE" && <DiffTable rows={[{ label: "A pathologist must release the result", before: YES_NO(b?.needsPathologist), after: YES_NO(c.needsPathologist) }]} />}
      {op === "RANGE_SET" && (
        <>
          <Text size="sm">
            Written from version {c.baseVersion}
            {b?.status ? ` (${b.status === "APPROVED" ? "approved" : "provisional"})` : ""}.
            {isUnchanged(b, c) ? " Nothing is changed: approving makes these ranges the approved version as they are." : ""}
          </Text>
          <BandTable parameters={b?.parameters ?? []} before={b ? { ranges: b.ranges, rules: b.rules } : null} after={c} />
        </>
      )}
    </ReviewFrame>
  );
}
