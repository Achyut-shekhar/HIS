// Propose dose rule changes (slice 13): the current version's rules in an editable table. Change a dose,
// tick Remove on a rule to take it out, or add a rule for a generic; what is sent is only what differs from
// the version this page loaded (SET and REMOVE per generic, route and dose unit) plus that version's
// number. If another version is approved first, the request is refused at approval (master_changed) and is
// proposed again. With nothing changed, the request approves the version as it is (the way provisional
// rules become approved): give it a note.
//
// The same rules the server applies (@his/shared masters-rules) are checked here as you type: 0 < smallest
// single <= largest single <= largest daily, one rule per generic, route and dose unit.
import { useMemo, useState } from "react";
import { Alert, Button, Checkbox, Group, NativeSelect, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { mergeDoseRules, ERROR_TEXT } from "@his/shared/contracts/masters";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ProposePanel } from "../../../shared/masters/ProposePanel.jsx";
import { StatusBadge } from "../../../shared/masters/parts.jsx";
import { describeError } from "../../../shared/errors.js";
import { FORMULARY } from "../crumbs.js";
import { GenericPicker } from "./GenericPicker.jsx";
import { doseChanges, newRuleRow, ROUTE_OPTIONS, routeWords, ruleKey, ruleRow, UNIT_OPTIONS, unitWords } from "./formulary-form.js";
import { useCheckFormularyChange, useDoseRules, useProposeFormularyChange } from "./masters.queries.js";

const label = (r) => `${r.genericName ?? r.genericId} ${routeWords(r.route)} ${unitWords(r.doseUnit)}`;

export function DoseRulesProposePage() {
  const query = useDoseRules();
  const set = query.data?.doseRules;
  return (
    <Stack maw={1100}>
      <PageHeader title="Propose dose rule changes" parents={[FORMULARY]} />
      {query.isLoading && <Text size="sm">Reading...</Text>}
      {query.isError && (
        <Alert color="red" role="alert">
          {describeError(query.error).message}
        </Alert>
      )}
      {set && <Editor set={set} />}
    </Stack>
  );
}

function Editor({ set }) {
  const [rows, setRows] = useState(() => set.rules.map(ruleRow));
  const [adding, setAdding] = useState(null);
  const [serverErrors, setServerErrors] = useState({});
  const check = useCheckFormularyChange();
  const propose = useProposeFormularyChange();

  const changes = useMemo(() => doseChanges(set.rules, rows), [set.rules, rows]);
  const merged = useMemo(() => mergeDoseRules(set.rules, changes), [set.rules, changes]);
  const names = new Map(rows.map((r) => [r.genericId, r.genericName]));
  const problems = merged.errors.map((e) => {
    const at = /^(changes|rules)\[(\d+)\]/.exec(e.path);
    const row = at ? (at[1] === "changes" ? changes[Number(at[2])] : merged.rules[Number(at[2])]) : null;
    return `${row ? label({ ...row, genericName: names.get(row.genericId) }) : "A rule"}: ${ERROR_TEXT[e.code] ?? e.code}`;
  });
  const serverProblems = Object.entries(serverErrors).map(([path, text]) => {
    const at = /^changes\[(\d+)\]/.exec(path);
    const row = at ? changes[Number(at[1])] : null;
    return `${row ? label({ ...row, genericName: names.get(row.genericId) }) : path}: ${text}`;
  });

  const edit = (key, patch) => setRows((rs) => rs.map((r) => (ruleKey(r) === key ? { ...r, ...patch } : r)));
  const field = (r, name, text) => (
    <TextInput
      aria-label={`${text} for ${label(r)}`}
      value={r[name]}
      disabled={r.removed}
      inputMode="decimal"
      autoComplete="off"
      w={110}
      onChange={(e) => {
        const { value } = e.currentTarget;
        edit(ruleKey(r), { [name]: value });
      }}
    />
  );
  function addRule() {
    if (!adding) return;
    const row = { ...newRuleRow(adding.generic), route: adding.route, doseUnit: adding.doseUnit };
    setRows((rs) => (rs.some((r) => ruleKey(r) === ruleKey(row)) ? rs : [...rs, row]));
    setAdding(null);
  }

  const noChange = changes.length === 0;
  return (
    <Stack gap="md">
      <Group gap="xs">
        <Title order={4}>From version {set.version}</Title>
        <StatusBadge status={set.status} />
      </Group>
      <Text size="sm">
        {noChange
          ? set.status === "PROVISIONAL"
            ? "Nothing is changed: sending this asks for these rules to be approved as they are."
            : "Nothing is changed yet."
          : `${changes.length} change${changes.length === 1 ? "" : "s"} to send.`}
      </Text>
      <Table withTableBorder aria-label="Dose rules to change" verticalSpacing={4}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Rule</Table.Th>
            <Table.Th>Smallest single dose</Table.Th>
            <Table.Th>Largest single dose</Table.Th>
            <Table.Th>Largest daily dose</Table.Th>
            <Table.Th>Remove</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r) => (
            <Table.Tr key={ruleKey(r)} data-new={r.isNew ? "true" : "false"} style={r.removed ? { textDecoration: "line-through" } : undefined}>
              <Table.Td>
                {label(r)} {r.isNew && <Text span size="xs" c="dimmed">(new)</Text>}
              </Table.Td>
              <Table.Td>{field(r, "minSingle", "Smallest single dose")}</Table.Td>
              <Table.Td>{field(r, "maxSingle", "Largest single dose")}</Table.Td>
              <Table.Td>{field(r, "maxDaily", "Largest daily dose")}</Table.Td>
              <Table.Td>
                <Checkbox
                  aria-label={`Remove ${label(r)}`}
                  checked={r.removed}
                  onChange={(e) => {
                    const { checked } = e.currentTarget;
                    edit(ruleKey(r), { removed: checked });
                  }}
                />
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>

      <Stack gap="xs">
        <Title order={5}>Add a rule</Title>
        <GenericPicker
          label="Generic for the new rule"
          value={adding?.generic ?? null}
          onChange={(generic) => setAdding(generic ? { generic, route: adding?.route ?? "ORAL", doseUnit: adding?.doseUnit ?? "MG" } : null)}
        />
        {adding && (
          <Group align="flex-end">
            <NativeSelect label="Route" data={ROUTE_OPTIONS} value={adding.route} onChange={(e) => { const { value } = e.currentTarget; setAdding((a) => ({ ...a, route: value })); }} />
            <NativeSelect label="Dose unit" data={UNIT_OPTIONS} value={adding.doseUnit} onChange={(e) => { const { value } = e.currentTarget; setAdding((a) => ({ ...a, doseUnit: value })); }} />
            <Button variant="default" onClick={addRule}>
              Add this rule
            </Button>
          </Group>
        )}
      </Stack>

      {[...problems, ...serverProblems].length > 0 && (
        <Alert color="red" role="alert" title="Fix these before sending">
          {[...new Set([...problems, ...serverProblems])].map((p) => (
            <Text key={p} size="sm">
              {p}
            </Text>
          ))}
        </Alert>
      )}
      <ProposePanel
        change={problems.length > 0 ? null : { op: "DOSE_RULES", baseVersion: set.version, changes }}
        check={check}
        propose={propose}
        defaultNote={set.status === "PROVISIONAL" && noChange ? "Approve as they are" : ""}
        submitLabel={noChange ? "Send for approval as they are" : "Send changes for approval"}
        onFieldErrors={setServerErrors}
      />
    </Stack>
  );
}
