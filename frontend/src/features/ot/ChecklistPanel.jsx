// The surgical safety checklist (the WHO checklist in three phases: sign-in before anaesthesia, time-out before the incision,
// sign-out before the patient leaves). Each phase is completed once, in order, by the person who answers it; every item is
// answered, and a safety item answered No (or equipment problems answered Yes) needs a reason. A completed phase is frozen.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, NativeSelect, Stack, Text, TextInput, Title } from "@mantine/core";
import {
  CHECKLIST_PHASES,
  CHECKLIST_PHASE_LABELS,
  CHECKLIST_REASON_MAX,
  answerNeedsReason,
  answerWords,
  checklistItems,
  completeChecklistPhaseRequest,
} from "@his/shared/contracts/ot";
import { formatInstant } from "../../shared/when.js";
import { checklistBody, checklistFields } from "./case-forms.js";
import { useCaseWrite } from "./case.queries.js";
import { caseRefusalText } from "./words.js";

const shortPhase = (p) => CHECKLIST_PHASE_LABELS[p].split(" (")[0];

function PhaseForm({ case_, phase }) {
  const write = useCaseWrite(case_.id);
  const [fields, setFields] = useState(() => checklistFields(phase, null));
  const [errors, setErrors] = useState({});
  const items = checklistItems(phase);
  const set = (code, patch) => setFields((f) => ({ ...f, [code]: { ...f[code], ...patch } }));

  function complete() {
    write.reset();
    const parsed = completeChecklistPhaseRequest.safeParse(checklistBody(phase, fields));
    if (!parsed.success) {
      const out = {};
      for (const issue of parsed.error.issues) {
        const code = issue.path[0] === "items" && typeof issue.path[1] === "number" ? items[issue.path[1]]?.code : null;
        if (code) out[code] ??= issue.message;
      }
      // An unanswered item is a missing item: the schema names it by code when the answer is empty.
      for (const i of items) if (!fields[i.code].answer) out[i.code] = "Answer this item";
      setErrors(out);
      return;
    }
    setErrors({});
    write.mutate({ path: "checklist", body: parsed.data });
  }
  return (
    <Stack gap="sm">
      {items.map((i) => {
        const f = fields[i.code];
        return (
          <Stack key={i.code} gap={4}>
            <NativeSelect
              label={i.text}
              data={[{ value: "", label: "Choose the answer" }, ...i.answers.map((a) => ({ value: a, label: answerWords(i.code, a) }))]}
              value={f.answer}
              error={errors[i.code]}
              disabled={write.isPending}
              onChange={(e) => set(i.code, { answer: e.currentTarget.value, reason: answerNeedsReason(i.code, e.currentTarget.value) ? f.reason : "" })}
            />
            {answerNeedsReason(i.code, f.answer) && (
              <TextInput label={`Reason for ${i.text}`} withAsterisk maxLength={CHECKLIST_REASON_MAX} autoComplete="off" value={f.reason} disabled={write.isPending} onChange={(e) => set(i.code, { reason: e.currentTarget.value })} />
            )}
          </Stack>
        );
      })}
      {write.isError && (
        <Alert color="red" role="alert">
          {caseRefusalText(write.error)}
        </Alert>
      )}
      <Group>
        <Button loading={write.isPending} onClick={complete}>
          Complete {shortPhase(phase).toLowerCase()}
        </Button>
      </Group>
    </Stack>
  );
}

function PhaseDone({ phase }) {
  return (
    <Stack gap={2}>
      <Text size="xs" c="dimmed">
        Completed by {phase.completedBy?.fullName} on {formatInstant(phase.completedAt)}.
      </Text>
      {phase.items.map((i) => (
        <Text key={i.code} size="sm">
          {i.text}: <b>{i.answer ? answerWords(i.code, i.answer) : "not answered"}</b>
          {i.reason ? ` (reason: ${i.reason})` : ""}
        </Text>
      ))}
    </Stack>
  );
}

export function ChecklistPanel({ case_ }) {
  const { completed, next, phases } = case_.checklist;
  const mayComplete = case_.youCan.completePhase;
  return (
    <Stack gap="sm" aria-label="Surgical safety checklist">
      <Title order={3} size="h4">
        Surgical safety checklist
      </Title>
      {CHECKLIST_PHASES.map((p) => {
        const state = phases.find((x) => x.phase === p) ?? { phase: p, items: [] };
        const done = completed.includes(p);
        return (
          <Card key={p} withBorder aria-label={shortPhase(p)}>
            <Stack gap="xs">
              <Group justify="space-between">
                <Text fw={600}>{CHECKLIST_PHASE_LABELS[p]}</Text>
                <Badge color={done ? "green" : p === next ? "orange" : "gray"} variant="light" tt="none">
                  {done ? "Done" : p === next ? "To do now" : "Waiting for the phase before"}
                </Badge>
              </Group>
              {done ? (
                <PhaseDone phase={state} />
              ) : p === next && mayComplete === p && case_.status === "IN_PROGRESS" ? (
                <PhaseForm case_={case_} phase={p} />
              ) : p === next ? (
                <Text size="sm" c="dimmed">
                  You may not complete this phase.
                </Text>
              ) : null}
            </Stack>
          </Card>
        );
      })}
    </Stack>
  );
}
