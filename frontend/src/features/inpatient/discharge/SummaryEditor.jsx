// Discharge 2: the summary draft. The server's parts (patient and stay, OT cases, offered results, allergies) are read only; the doctor types
// the diagnoses, bedside procedures, course, condition, medicines (Fill from current orders), follow-up and advice, ticks the results to
// include, saves, and signs (the consultant or the head of the department). Signing freezes the version.
import { useState } from "react";
import { Alert, Button, Card, Checkbox, Group, List, NativeSelect, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import {
  CONDITIONS,
  CONDITION_LABELS,
  FOLLOW_UP_PROBLEM_TEXT,
  SUMMARY_LIMITS,
  followUpDateProblem,
  saveSummaryDraftRequest,
  summarySignProblems,
} from "@his/shared/contracts/discharge";
import { hospitalDate } from "@his/shared/dates";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { formatDay } from "../../../shared/when.js";
import { useSaveSummary, useSignSummary, useSummarySuggestions } from "./discharge.queries.js";
import { emptyMedicine, formFromSections, sectionsFromForm } from "./summary-form.js";
import { dischargeRefusalText, reasonsOf } from "./words.js";

const L = SUMMARY_LIMITS;

function Lines({ label, values, onChange, max, maxChars, addLabel }) {
  return (
    <Stack gap={4} aria-label={label}>
      <Text size="sm" fw={600}>
        {label}
      </Text>
      {values.map((v, i) => (
        <Group key={i} gap="xs" wrap="nowrap">
          <TextInput aria-label={`${label} ${i + 1}`} style={{ flex: 1 }} value={v} maxLength={maxChars} onChange={(e) => onChange(values.map((x, j) => (j === i ? e.currentTarget.value : x)))} />
          <Button variant="subtle" color="gray" size="xs" onClick={() => onChange(values.filter((_, j) => j !== i))}>
            Remove
          </Button>
        </Group>
      ))}
      {values.length < max && (
        <Group>
          <Button variant="default" size="xs" onClick={() => onChange([...values, ""])}>
            {addLabel}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

function Medicines({ values, onChange, suggestions }) {
  const set = (i, name, value) => onChange(values.map((m, j) => (j === i ? { ...m, [name]: value } : m)));
  const fill = () =>
    onChange(
      suggestions.medicineLines.map((m) => ({ ...m, durationDays: m.durationDays === null ? "" : String(m.durationDays), instructions: m.instructions ?? "" })),
    );
  return (
    <Stack gap="xs" aria-label="Medicines on discharge">
      <Group justify="space-between">
        <Text size="sm" fw={600}>
          Medicines on discharge
        </Text>
        <Button variant="default" size="xs" disabled={!suggestions} onClick={fill}>
          Fill from current orders
        </Button>
      </Group>
      <Text size="xs" c="dimmed">
        Advice printed on the summary, not a prescription. Fill from current orders replaces the lines below with the patient's verified medicine orders that are not stopped; edit, add or remove lines after.
      </Text>
      {values.map((m, i) => (
        <Group key={i} gap="xs" align="flex-end" wrap="wrap">
          <TextInput label="Medicine" value={m.medicine} maxLength={L.medicineNameMax} onChange={(e) => set(i, "medicine", e.currentTarget.value)} />
          <TextInput label="Dose" w={90} value={m.dose} maxLength={L.doseMax} onChange={(e) => set(i, "dose", e.currentTarget.value)} />
          <TextInput label="Route" w={90} value={m.route} maxLength={L.routeMax} onChange={(e) => set(i, "route", e.currentTarget.value)} />
          <TextInput label="How often" w={120} value={m.frequency} maxLength={L.frequencyMax} onChange={(e) => set(i, "frequency", e.currentTarget.value)} />
          <TextInput label="Days" w={70} value={m.durationDays} inputMode="numeric" onChange={(e) => set(i, "durationDays", e.currentTarget.value)} />
          <TextInput label="Instructions" value={m.instructions} maxLength={L.medicineInstructionsMax} onChange={(e) => set(i, "instructions", e.currentTarget.value)} />
          <Button variant="subtle" color="gray" size="xs" onClick={() => onChange(values.filter((_, j) => j !== i))}>
            Remove medicine
          </Button>
        </Group>
      ))}
      {values.length < L.medicineLines && (
        <Group>
          <Button variant="default" size="xs" onClick={() => onChange([...values, emptyMedicine()])}>
            Add a medicine
          </Button>
        </Group>
      )}
    </Stack>
  );
}

export function SummaryEditor({ discharge, head, draft }) {
  const { admissionId, youCan } = discharge;
  const [f, setF] = useState(() => formFromSections(draft));
  const [saved, setSaved] = useState(() => JSON.stringify(formFromSections(draft)));
  const [problem, setProblem] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const save = useSaveSummary(head.id);
  const sign = useSignSummary(head.id);
  const suggestions = useSummarySuggestions(admissionId, { enabled: youCan.writeSummary });
  const set = (name) => (value) => setF((x) => ({ ...x, [name]: value }));
  const setText = (name) => (e) => set(name)(e.currentTarget.value);
  const dirty = JSON.stringify(f) !== saved;

  function doSave() {
    save.reset();
    sign.reset();
    const built = sectionsFromForm(f);
    if (built.error) return setProblem(built.error);
    if (built.sections.followUpDate) {
      const p = followUpDateProblem(built.sections.followUpDate, hospitalDate(new Date()));
      if (p) return setProblem(FOLLOW_UP_PROBLEM_TEXT[p]);
    }
    const body = saveSummaryDraftRequest.parse({ version: head.version, sections: built.sections });
    setProblem(null);
    save.mutate({ body }, { onSuccess: () => setSaved(JSON.stringify(f)) });
  }

  // What signing still lacks, worked out from the saved draft (the server checks again).
  const savedProblems = summarySignProblems({
    finalDiagnoses: draft.diagnoses.finalDiagnoses,
    course: draft.course,
    condition: draft.condition,
    hasLiveAdvice: discharge.advice !== null,
    isDraft: true,
  });
  const resultKey = (r) => `${r.kind}:${r.reportId}`;
  return (
    <Card withBorder aria-label="Summary draft">
      <Stack gap="md">
        <Title order={4} component="h3">
          Summary draft (version {head.versionNo})
        </Title>
        {head.amendmentReason && <Text size="sm">Amendment: {head.amendmentReason}</Text>}
        <Text size="sm">
          Patient and stay, OT cases and allergies are filled by the system. Provisional diagnosis: {draft.diagnoses.provisional ?? "-"}.
        </Text>
        {draft.procedures.otCases.map((c) => (
          <Text key={c.caseId} size="sm">
            OT: {c.procedure}, {formatDay(c.date)}, {c.surgeon.fullName}
          </Text>
        ))}
        <Lines label="Final diagnoses" values={f.finalDiagnoses} onChange={set("finalDiagnoses")} max={L.finalDiagnoses} maxChars={L.diagnosisChars} addLabel="Add a diagnosis" />
        <Lines label="Bedside procedures" values={f.bedsideProcedures} onChange={set("bedsideProcedures")} max={L.bedsideProcedures} maxChars={L.procedureChars} addLabel="Add a procedure" />
        <Stack gap={4} aria-label="Key results">
          <Text size="sm" fw={600}>
            Key results to include
          </Text>
          {draft.keyResults.available.length === 0 && (
            <Text size="sm" c="dimmed">
              No released lab or imaging reports.
            </Text>
          )}
          {draft.keyResults.available.map((r) => (
            <Checkbox
              key={resultKey(r)}
              label={`${r.test}, ${formatDay(r.date)}${r.flags.length ? ` (${r.flags.join(", ")})` : ""}`}
              checked={f.included.includes(resultKey(r))}
              onChange={(e) => {
                const { checked } = e.currentTarget;
                set("included")(checked ? [...f.included, resultKey(r)] : f.included.filter((k) => k !== resultKey(r)));
              }}
            />
          ))}
        </Stack>
        <Textarea label="Course in hospital" withAsterisk autosize minRows={3} maxLength={L.courseMax} value={f.course} onChange={setText("course")} />
        <Group grow align="flex-start">
          <NativeSelect
            label="Condition at discharge"
            withAsterisk
            data={[{ value: "", label: "Choose" }, ...CONDITIONS.map((c) => ({ value: c, label: CONDITION_LABELS[c] }))]}
            value={f.condition}
            onChange={setText("condition")}
          />
          <TextInput label="Condition notes" maxLength={L.conditionTextMax} value={f.conditionText} onChange={setText("conditionText")} />
        </Group>
        <Medicines values={f.medicines} onChange={set("medicines")} suggestions={suggestions.data} />
        <Group grow align="flex-start">
          <TextInput label="Follow-up date" type="date" value={f.followUpDate} onChange={setText("followUpDate")} />
          <TextInput label="Follow-up instructions" maxLength={L.followUpInstructionsMax} value={f.followUpInstructions} onChange={setText("followUpInstructions")} />
        </Group>
        {draft.followUp.department && (
          <Text size="xs" c="dimmed">
            Follow-up with {draft.followUp.department.name}
            {draft.followUp.doctor ? `, ${draft.followUp.doctor.fullName}` : ""} (kept as saved).
          </Text>
        )}
        <Textarea label="Advice: diet" autosize minRows={1} maxLength={L.adviceMax} value={f.adviceDiet} onChange={setText("adviceDiet")} />
        <Textarea label="Advice: activity" autosize minRows={1} maxLength={L.adviceMax} value={f.adviceActivity} onChange={setText("adviceActivity")} />
        <Textarea label="Advice: warning signs to return for" autosize minRows={1} maxLength={L.adviceMax} value={f.adviceWarningSigns} onChange={setText("adviceWarningSigns")} />

        {problem && (
          <Alert color="red" role="alert">
            {problem}
          </Alert>
        )}
        {save.error && (
          <Alert color="red" role="alert">
            {dischargeRefusalText(save.error)}
          </Alert>
        )}
        {youCan.writeSummary && (
          <Group>
            <Button loading={save.isPending} disabled={!dirty} onClick={doSave}>
              Save draft
            </Button>
          </Group>
        )}
        {savedProblems.length > 0 && (
          <Alert color="gray" role="status" title="Needed before signing">
            <List size="sm">
              {savedProblems.map((p) => (
                <List.Item key={p.code}>{p.text}</List.Item>
              ))}
            </List>
          </Alert>
        )}
        {youCan.signSummary ? (
          <Group>
            <Button color="teal" disabled={dirty} onClick={() => setConfirming(true)}>
              Sign summary
            </Button>
            {dirty && (
              <Text size="xs" c="dimmed">
                Save the draft before signing.
              </Text>
            )}
          </Group>
        ) : (
          <Text size="xs" c="dimmed">
            Only the patient's consultant or the head of the department signs the summary.
          </Text>
        )}
        <ConfirmDialog
          opened={confirming}
          title="Sign the summary"
          confirmLabel="Sign summary"
          pending={sign.isPending}
          error={sign.error ? [dischargeRefusalText(sign.error), ...reasonsOf(sign.error).map((r) => r.text)].join(" ") : null}
          onCancel={() => {
            setConfirming(false);
            sign.reset();
          }}
          onConfirm={() => sign.mutate({ body: { version: head.version } }, { onSuccess: () => setConfirming(false) })}
        >
          Signing freezes this version. To change it afterwards you amend it, which makes a new version.
        </ConfirmDialog>
      </Stack>
    </Card>
  );
}
