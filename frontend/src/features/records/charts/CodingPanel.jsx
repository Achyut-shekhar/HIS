// The Coding part of the record page (E5): the principal diagnosis, secondary diagnoses, external cause (for an injury or poisoning), underlying
// cause of death (for a death) and procedures, each chosen from the master by search. Suggestions (the provisional diagnosis, the discharge summary's
// diagnoses, the certified cause of death, the operations) are shown and used only when the officer chooses them. Save replaces the coding as a draft;
// Close (in the page) needs a principal diagnosis. Read only unless the server says the user can save the coding.
import { useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Group, List, Stack, Text, TextInput, Title } from "@mantine/core";
import { codingRequest } from "@his/shared/contracts/records";
import { hospitalDate } from "@his/shared/dates";
import { formatDay } from "../../../shared/when.js";
import { CodeSearch } from "./CodeSearch.jsx";
import { useIcd10Search, useProcedureSearch, useSaveCoding } from "./charts.queries.js";
import { recordsRefusalText, refusalList } from "./words.js";

const fromView = (coding) => ({
  principal: coding.principal,
  secondary: coding.secondary,
  externalCause: coding.externalCause,
  underlyingCause: coding.underlyingCause,
  procedures: coding.procedures,
});
const bodyOf = (d, version) => ({
  principal: d.principal?.code ?? null,
  secondary: d.secondary.map((c) => c.code),
  externalCause: d.externalCause?.code ?? null,
  underlyingCause: d.underlyingCause?.code ?? null,
  procedures: d.procedures.map((p) => ({ code: p.code, doneOn: p.doneOn, otCaseId: p.otCaseId ?? null })),
  version,
});

function Chosen({ code, onRemove, disabled, label }) {
  if (!code) return null;
  return (
    <Group gap="xs">
      <Badge size="lg" variant="light" radius="sm" tt="none">
        {code.code}: {code.title}
      </Badge>
      {!disabled && (
        <Button size="compact-xs" variant="subtle" color="red" onClick={onRemove} aria-label={`Remove ${label} ${code.code}`}>
          Remove
        </Button>
      )}
    </Group>
  );
}

/** chart: the RecordView. onDirty(boolean): whether the draft differs from what is saved (Close waits for a Save). */
export function CodingPanel({ chart, onDirty }) {
  const canSave = chart.youCan.saveCoding;
  const save = useSaveCoding(chart.admissionId);
  const saved = fromView(chart.coding);
  const [draft, setDraft] = useState(saved);
  // What the server holds changed (a save, or another screen): the draft starts again from it.
  const savedKey = JSON.stringify(bodyOf(saved, 0));
  const [seenKey, setSeenKey] = useState(savedKey);
  if (seenKey !== savedKey) {
    setSeenKey(savedKey);
    setDraft(saved);
  }
  const [procDate, setProcDate] = useState(hospitalDate(new Date(chart.endedAt)));
  const [procCase, setProcCase] = useState(null);
  const [problems, setProblems] = useState([]);
  const dirty = JSON.stringify(bodyOf(draft, 0)) !== JSON.stringify(bodyOf(saved, 0));
  useEffect(() => onDirty?.(dirty), [dirty, onDirty]);
  const sug = chart.suggestions;
  const set = (patch) => {
    setDraft((d) => ({ ...d, ...patch }));
    setProblems([]);
    save.reset();
  };
  function submit() {
    if (save.isPending) return;
    const parsed = codingRequest.safeParse(bodyOf(draft, chart.chart.version));
    if (!parsed.success) return setProblems([...new Set(parsed.error.issues.map((i) => i.message))]);
    setProblems([]);
    save.mutate({ body: parsed.data });
  }
  const serverProblems = refusalList(save.error, "problems");
  const addSecondary = (c) => !draft.secondary.some((s) => s.code === c.code) && set({ secondary: [...draft.secondary, c] });
  const addProcedure = (c) => {
    set({ procedures: [...draft.procedures, { code: c.code, title: c.title, system: c.system, doneOn: procDate, otCaseId: procCase }] });
    setProcCase(null);
  };
  return (
    <Card component="section" withBorder aria-label="Coding">
      <Stack>
        <Title order={3}>Coding</Title>
        {!canSave && (
          <Text size="sm" c="dimmed">
            The coding cannot be changed {chart.chart.status === "CLOSED" ? "while the record is closed" : "by you"}.
          </Text>
        )}
        {(sug.provisional || sug.finalDiagnoses.length > 0 || sug.deathCause || sug.procedures.length > 0) && (
          <Alert color="blue" variant="light" title="Suggestions (nothing is saved until you choose and save)">
            <Stack gap={6}>
              {sug.provisional && (
                <Group gap="xs">
                  <Text size="sm">
                    Provisional diagnosis at admission: {sug.provisional.code}, {sug.provisional.title}
                  </Text>
                  {canSave && (
                    <Button size="compact-xs" variant="default" onClick={() => set({ principal: sug.provisional })}>
                      Use as principal diagnosis
                    </Button>
                  )}
                </Group>
              )}
              {sug.finalDiagnoses.length > 0 && (
                <div>
                  <Text size="sm">Final diagnoses in the discharge summary:</Text>
                  <List size="sm">
                    {sug.finalDiagnoses.map((t) => (
                      <List.Item key={t}>{t}</List.Item>
                    ))}
                  </List>
                </div>
              )}
              {sug.deathCause && (
                <div>
                  <Text size="sm">Cause of death as certified:</Text>
                  <List size="sm">
                    <List.Item>Immediate: {sug.deathCause.immediate}</List.Item>
                    {sug.deathCause.antecedentB && <List.Item>Due to: {sug.deathCause.antecedentB}</List.Item>}
                    {sug.deathCause.antecedentC && <List.Item>Due to: {sug.deathCause.antecedentC}</List.Item>}
                    {sug.deathCause.otherConditions && <List.Item>Other conditions: {sug.deathCause.otherConditions}</List.Item>}
                  </List>
                </div>
              )}
              {sug.procedures.map((p) => (
                <Group key={`${p.otCaseId}`} gap="xs">
                  <Text size="sm">
                    Operation on {formatDay(p.date)}: {p.procedure}
                    {p.service ? ` (${p.service})` : ""}
                  </Text>
                  {canSave && (
                    <Button
                      size="compact-xs"
                      variant="default"
                      aria-label={`Use the date of ${p.procedure}`}
                      onClick={() => {
                        setProcDate(p.date);
                        setProcCase(p.otCaseId);
                      }}
                    >
                      Use this date and case
                    </Button>
                  )}
                </Group>
              ))}
            </Stack>
          </Alert>
        )}

        <Stack gap={4}>
          <Text fw={600} size="sm">
            Principal diagnosis
          </Text>
          <Chosen code={draft.principal} label="principal diagnosis" disabled={!canSave} onRemove={() => set({ principal: null })} />
          {canSave && <CodeSearch label="Search the principal diagnosis" useSearch={useIcd10Search} onPick={(c) => set({ principal: c })} noun="ICD-10 code" />}
          {!canSave && !draft.principal && <Text size="sm" c="dimmed">Not coded</Text>}
        </Stack>

        <Stack gap={4}>
          <Text fw={600} size="sm">
            Secondary diagnoses
          </Text>
          {draft.secondary.map((c) => (
            <Chosen key={c.code} code={c} label="secondary diagnosis" disabled={!canSave} onRemove={() => set({ secondary: draft.secondary.filter((s) => s.code !== c.code) })} />
          ))}
          {canSave && <CodeSearch label="Search a secondary diagnosis" useSearch={useIcd10Search} onPick={addSecondary} noun="ICD-10 code" />}
          {!canSave && draft.secondary.length === 0 && <Text size="sm" c="dimmed">None</Text>}
        </Stack>

        <Stack gap={4}>
          <Text fw={600} size="sm">
            External cause
          </Text>
          <Text size="xs" c="dimmed">
            Needed for an injury or poisoning (S00 to T98): a code from V01 to Y98.
          </Text>
          <Chosen code={draft.externalCause} label="external cause" disabled={!canSave} onRemove={() => set({ externalCause: null })} />
          {canSave && <CodeSearch label="Search the external cause" useSearch={useIcd10Search} onPick={(c) => set({ externalCause: c })} noun="ICD-10 code" />}
          {!canSave && !draft.externalCause && <Text size="sm" c="dimmed">None</Text>}
        </Stack>

        {chart.endKind === "DEATH" && (
          <Stack gap={4}>
            <Text fw={600} size="sm">
              Underlying cause of death
            </Text>
            <Chosen code={draft.underlyingCause} label="underlying cause of death" disabled={!canSave} onRemove={() => set({ underlyingCause: null })} />
            {canSave && <CodeSearch label="Search the underlying cause of death" useSearch={useIcd10Search} onPick={(c) => set({ underlyingCause: c })} noun="ICD-10 code" />}
            {!canSave && !draft.underlyingCause && <Text size="sm" c="dimmed">Not coded</Text>}
          </Stack>
        )}

        <Stack gap={4}>
          <Text fw={600} size="sm">
            Procedures
          </Text>
          {draft.procedures.map((p) => (
            <Group key={`${p.code}-${p.doneOn}`} gap="xs">
              <Badge size="lg" variant="light" radius="sm" tt="none">
                {p.code}: {p.title} ({formatDay(p.doneOn)})
              </Badge>
              {canSave && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="red"
                  aria-label={`Remove procedure ${p.code}`}
                  onClick={() => set({ procedures: draft.procedures.filter((x) => !(x.code === p.code && x.doneOn === p.doneOn)) })}
                >
                  Remove
                </Button>
              )}
            </Group>
          ))}
          {!canSave && draft.procedures.length === 0 && <Text size="sm" c="dimmed">None</Text>}
          {canSave && (
            <>
              <TextInput type="date" label="Date the procedure was done" value={procDate} onChange={(e) => setProcDate(e.currentTarget.value)} w={220} />
              <CodeSearch label="Search a procedure" useSearch={useProcedureSearch} onPick={addProcedure} noun="procedure" />
            </>
          )}
        </Stack>

        {(problems.length > 0 || serverProblems.length > 0 || (save.error && serverProblems.length === 0)) && (
          <Alert color="red" role="alert">
            <Text size="sm">{save.error ? recordsRefusalText(save.error) : "Check the coding:"}</Text>
            <List size="sm">
              {[...problems, ...serverProblems.map((p) => p.text)].map((t) => (
                <List.Item key={t}>{t}</List.Item>
              ))}
            </List>
          </Alert>
        )}
        {canSave && (
          <Group>
            <Button onClick={submit} loading={save.isPending} disabled={!dirty}>
              Save the coding
            </Button>
            {save.isSuccess && !dirty && (
              <Text size="sm" c="green.9" role="status">
                The coding is saved.
              </Text>
            )}
          </Group>
        )}
      </Stack>
    </Card>
  );
}
