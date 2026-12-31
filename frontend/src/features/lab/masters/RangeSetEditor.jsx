// Edit the ranges and limits of a lab test: one row per age band (parameter, sex, ages in days, low, high)
// and one row per parameter's limits (critical low and high, delta). A numeric parameter with no range is
// allowed; its values are then flagged "no range", never normal. A text parameter has neither.
import { ActionIcon, Button, NativeSelect, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { blankRange, blankRule, DELTA_KINDS, DELTA_WORDS, RANGE_SEXES, sexWords } from "./setup-form.js";

const CELL = { verticalAlign: "top" };

export function RangeSetEditor({ parameters, ranges, rules, onRanges, onRules, errors = {}, disabled = false }) {
  const numeric = parameters.filter((p) => p.kind === "NUMERIC" && p.code.trim() !== "");
  const options = [{ value: "", label: "Choose" }, ...numeric.map((p) => ({ value: p.code.trim().toUpperCase(), label: `${p.name || p.code}` }))];
  const editRange = (id, name) => (e) => {
    const { value } = e.currentTarget;
    onRanges(ranges.map((r) => (r.id === id ? { ...r, [name]: value } : r)));
  };
  const editRule = (id, name) => (e) => {
    const { value } = e.currentTarget;
    onRules(rules.map((r) => (r.id === id ? { ...r, [name]: value } : r)));
  };
  const first = numeric[0]?.code.trim().toUpperCase() ?? "";
  const nameOf = (code) => numeric.find((p) => p.code.trim().toUpperCase() === code)?.name || code || "parameter";
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Title order={5}>Reference ranges</Title>
        <Text size="xs" c="dimmed">
          Ages are in days. The last age is not included: 0 to 365 covers the first year. An Any row may sit under a Male or Female one; the own-sex row wins.
        </Text>
        <Table withTableBorder aria-label="Reference ranges" verticalSpacing={4}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Parameter</Table.Th>
              <Table.Th>Sex</Table.Th>
              <Table.Th>From age (days)</Table.Th>
              <Table.Th>Up to age (days)</Table.Th>
              <Table.Th>Low</Table.Th>
              <Table.Th>High</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {ranges.map((r, i) => {
              const at = (f) => errors[`ranges[${i}].${f}`];
              const label = (t) => `${t} of range ${i + 1}`;
              return (
                <Table.Tr key={r.id}>
                  <Table.Td style={CELL}>
                    <NativeSelect aria-label={label("Parameter")} data={options} value={r.parameterCode.toUpperCase()} error={at("parameterCode")} disabled={disabled} onChange={editRange(r.id, "parameterCode")} />
                  </Table.Td>
                  <Table.Td style={CELL}>
                    <NativeSelect aria-label={label("Sex")} data={RANGE_SEXES.map((v) => ({ value: v, label: sexWords(v) }))} value={r.sex} error={at("sex")} disabled={disabled} onChange={editRange(r.id, "sex")} />
                  </Table.Td>
                  <Table.Td style={CELL}>
                    <TextInput aria-label={label("From age")} value={r.ageMinDays} error={at("ageMinDays")} disabled={disabled} inputMode="numeric" w={90} onChange={editRange(r.id, "ageMinDays")} />
                  </Table.Td>
                  <Table.Td style={CELL}>
                    <TextInput aria-label={label("Up to age")} placeholder="no end" value={r.ageMaxDays} error={at("ageMaxDays")} disabled={disabled} inputMode="numeric" w={90} onChange={editRange(r.id, "ageMaxDays")} />
                  </Table.Td>
                  <Table.Td style={CELL}>
                    <TextInput aria-label={label("Low")} value={r.low} error={at("low")} disabled={disabled} inputMode="decimal" w={90} onChange={editRange(r.id, "low")} />
                  </Table.Td>
                  <Table.Td style={CELL}>
                    <TextInput aria-label={label("High")} value={r.high} error={at("high")} disabled={disabled} inputMode="decimal" w={90} onChange={editRange(r.id, "high")} />
                  </Table.Td>
                  <Table.Td style={CELL}>
                    <ActionIcon variant="subtle" color="red" aria-label={`Remove range ${i + 1} (${nameOf(r.parameterCode.toUpperCase())})`} disabled={disabled} onClick={() => onRanges(ranges.filter((x) => x.id !== r.id))}>
                      <IconTrash size={16} aria-hidden="true" />
                    </ActionIcon>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
        <div>
          <Button size="xs" variant="default" disabled={disabled || numeric.length === 0} onClick={() => onRanges([...ranges, blankRange(first)])}>
            Add a range
          </Button>
        </div>
      </Stack>

      <Stack gap="xs">
        <Title order={5}>Critical limits and delta check</Title>
        <Text size="xs" c="dimmed">
          A critical low must be at or below every low, a critical high at or above every high. A delta check needs its kind, threshold and window together.
        </Text>
        <Table withTableBorder aria-label="Critical limits and delta checks" verticalSpacing={4}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Parameter</Table.Th>
              <Table.Th>Critical low</Table.Th>
              <Table.Th>Critical high</Table.Th>
              <Table.Th>Delta kind</Table.Th>
              <Table.Th>Delta threshold</Table.Th>
              <Table.Th>Window (days)</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rules.map((r, i) => {
              const at = (f) => errors[`rules[${i}].${f}`];
              const label = (t) => `${t} of limits ${i + 1}`;
              return (
                <Table.Tr key={r.id}>
                  <Table.Td style={CELL}>
                    <NativeSelect aria-label={label("Parameter")} data={options} value={r.parameterCode.toUpperCase()} error={at("parameterCode")} disabled={disabled} onChange={editRule(r.id, "parameterCode")} />
                  </Table.Td>
                  <Table.Td style={CELL}>
                    <TextInput aria-label={label("Critical low")} value={r.criticalLow} error={at("criticalLow")} disabled={disabled} inputMode="decimal" w={90} onChange={editRule(r.id, "criticalLow")} />
                  </Table.Td>
                  <Table.Td style={CELL}>
                    <TextInput aria-label={label("Critical high")} value={r.criticalHigh} error={at("criticalHigh")} disabled={disabled} inputMode="decimal" w={90} onChange={editRule(r.id, "criticalHigh")} />
                  </Table.Td>
                  <Table.Td style={CELL}>
                    <NativeSelect aria-label={label("Delta kind")} data={[{ value: "", label: "None" }, ...DELTA_KINDS.map((v) => ({ value: v, label: DELTA_WORDS[v] }))]} value={r.deltaKind} error={at("deltaKind")} disabled={disabled} onChange={editRule(r.id, "deltaKind")} />
                  </Table.Td>
                  <Table.Td style={CELL}>
                    <TextInput aria-label={label("Delta threshold")} value={r.deltaThreshold} error={at("deltaThreshold")} disabled={disabled} inputMode="decimal" w={90} onChange={editRule(r.id, "deltaThreshold")} />
                  </Table.Td>
                  <Table.Td style={CELL}>
                    <TextInput aria-label={label("Delta window")} value={r.deltaWindowDays} error={at("deltaWindowDays")} disabled={disabled} inputMode="numeric" w={90} onChange={editRule(r.id, "deltaWindowDays")} />
                  </Table.Td>
                  <Table.Td style={CELL}>
                    <ActionIcon variant="subtle" color="red" aria-label={`Remove limits ${i + 1}`} disabled={disabled} onClick={() => onRules(rules.filter((x) => x.id !== r.id))}>
                      <IconTrash size={16} aria-hidden="true" />
                    </ActionIcon>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
        <div>
          <Button size="xs" variant="default" disabled={disabled || numeric.length === 0} onClick={() => onRules([...rules, blankRule(first)])}>
            Add limits
          </Button>
        </div>
      </Stack>
    </Stack>
  );
}
