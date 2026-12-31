// "Add hourly entry" (ICU3): the vitals, the ICU fields (CVP, GCS, pupils, RASS, ventilation, glucose), infusions, and intake and output
// lines, saved as one entry. MAP and the GCS total are shown as they are worked out (the server works them out again and stores them);
// the form never sends them. Sent once with an Idempotency-Key; an entry is never edited, only marked as entered in error.
import { useState } from "react";
import { Alert, Button, Card, Divider, Group, NativeSelect, SimpleGrid, Stack, Text, Textarea, TextInput, Title } from "@mantine/core";
import { OBS_CONSCIOUSNESS, OBS_CONSCIOUSNESS_LABELS } from "@his/shared/contracts/ward-care";
import { FLUID_ROUTE_LABELS, FLUID_ROUTES, FLUID_VOLUME_RANGE } from "@his/shared/contracts/ward-care";
import { ICU_FLUID_LINES_MAX, ICU_INFUSION_TEXT_MAX, ICU_INFUSIONS_MAX, ICU_NOTE_MAX, PUPIL_REACTIONS, PUPIL_REACTION_LABELS, VENT_MODES, VENT_MODE_LABELS, icuEntryRequest } from "@his/shared/contracts/icu";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { fieldErrors } from "../../../shared/errors.js";
import { useAttemptKey } from "../attempt.js";
import { hospitalLocalNow, localToInstant } from "../times.js";
import { EMPTY_FLUID_LINE, EMPTY_ICU_ENTRY, icuBody, liveGcs, liveMap } from "./icu-forms.js";
import { useRecordIcuEntry } from "./icu.queries.js";
import { GCS_WORDS, MAP_WORDS, VENTILATOR_RULE_WORDS, icuRefusalText } from "./words.js";

const NEEDS_A_MEASURE = "Record at least one measure";
const DIRECTION_WORDS = Object.freeze({ IN: "In", OUT: "Out" });
const GCS_VERBAL = Object.freeze(["1", "2", "3", "4", "5", "T"]);

export function IcuEntryForm({ admissionId, onDone }) {
  const record = useRecordIcuEntry(admissionId);
  const attempt = useAttemptKey();
  const [fields, setFields] = useState(() => ({ ...EMPTY_ICU_ENTRY, observedAtText: hospitalLocalNow() }));
  const [errors, setErrors] = useState({});
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setFields((f) => ({ ...f, [name]: value }));
  };
  const err = record.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const server = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err) : {};
  const shown = { ...server, ...errors };
  const busy = record.isPending;

  const num = (name, label, extra = {}) => <TextInput label={label} inputMode="numeric" autoComplete="off" maxLength={5} value={fields[name]} error={shown[name]} disabled={busy} onChange={set(name)} {...extra} />;
  const pick = (name, label, data, extra = {}) => (
    <NativeSelect label={label} data={[{ value: "", label: "Not recorded" }, ...data]} value={fields[name]} error={shown[name]} disabled={busy} onChange={set(name)} {...extra} />
  );

  const setList = (name, next) => setFields((f) => ({ ...f, [name]: next }));
  const setLine = (i, patch) => setList("fluids", fields.fluids.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  function submit() {
    record.reset();
    const observedAt = localToInstant(fields.observedAtText);
    if (!observedAt) {
      setErrors({ observedAt: "Enter when the observations were taken" });
      return;
    }
    const parsed = icuEntryRequest.safeParse(icuBody(fields, observedAt));
    if (!parsed.success) {
      setErrors(issuesByPath(parsed.error));
      return;
    }
    setErrors({});
    record.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          onDone();
        },
      },
    );
  }

  const map = liveMap(fields);
  const gcs = liveGcs(fields);
  return (
    <Card withBorder aria-label="Add hourly entry">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Add hourly entry
        </Title>
        <TextInput type="datetime-local" label="Time taken" withAsterisk value={fields.observedAtText} error={shown.observedAt} disabled={busy} onChange={set("observedAtText")} description="Up to 2 hours ago. A later entry is marked as a late entry." />

        <Text fw={600} size="sm">
          Vital signs
        </Text>
        <Group grow align="flex-start">
          {num("respiratoryRate", "Respiratory rate (breaths a minute)", { error: shown.respiratoryRate === NEEDS_A_MEASURE ? undefined : shown.respiratoryRate })}
          {num("spo2", "SpO2 (%)")}
          {pick("oxygen", "Air or oxygen", [{ value: "AIR", label: "Room air" }, { value: "OXYGEN", label: "On oxygen" }], { error: shown.onOxygen })}
        </Group>
        <Group grow align="flex-start">
          {num("systolicBp", "Systolic BP (mmHg)")}
          {num("diastolicBp", "Diastolic BP (mmHg)")}
          {num("pulse", "Pulse (a minute)")}
        </Group>
        <Text size="sm" aria-label="Mean arterial pressure" role="status">
          Mean arterial pressure (MAP): {map === null ? "not worked out yet" : `${map} mmHg`}
        </Text>
        <Text size="xs" c="dimmed">
          {MAP_WORDS}
        </Text>
        <Group grow align="flex-start">
          {num("temperature", "Temperature (°C)", { maxLength: 4, description: "For example 36.8" })}
          {pick("consciousness", "Consciousness", OBS_CONSCIOUSNESS.map((c) => ({ value: c, label: OBS_CONSCIOUSNESS_LABELS[c] })))}
          {num("painScore", "Pain score (0 to 10)", { maxLength: 2 })}
        </Group>

        <Divider label="ICU measures" labelPosition="left" />
        <Group grow align="flex-start">
          {num("cvp", "Central venous pressure (cmH2O)", { maxLength: 3 })}
          {num("rass", "RASS (-5 to +4)", { maxLength: 2 })}
          {num("glucose", "Blood glucose (mg/dL)")}
        </Group>
        <Text fw={600} size="sm">
          Glasgow coma score
        </Text>
        <Group grow align="flex-start">
          {num("gcsEye", "Eye opening (1 to 4)", { maxLength: 1, error: shown.gcsEye })}
          {pick("gcsVerbal", "Verbal response (1 to 5, or T)", GCS_VERBAL.map((v) => ({ value: v, label: v === "T" ? "T (intubated)" : v })))}
          {num("gcsMotor", "Motor response (1 to 6)", { maxLength: 1 })}
        </Group>
        <Text size="sm" role="status" aria-label="Glasgow coma score total">
          GCS total: {gcs ? gcs.text : "not worked out yet"}
        </Text>
        <Text size="xs" c="dimmed">
          {GCS_WORDS}
        </Text>
        <Text fw={600} size="sm">
          Pupils
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 4 }}>
          {num("pupilLeftMm", "Left pupil (mm)", { maxLength: 1 })}
          {pick("pupilLeftReaction", "Left reaction", PUPIL_REACTIONS.map((r) => ({ value: r, label: PUPIL_REACTION_LABELS[r] })))}
          {num("pupilRightMm", "Right pupil (mm)", { maxLength: 1 })}
          {pick("pupilRightReaction", "Right reaction", PUPIL_REACTIONS.map((r) => ({ value: r, label: PUPIL_REACTION_LABELS[r] })))}
        </SimpleGrid>

        <Text fw={600} size="sm">
          Ventilation
        </Text>
        <Group grow align="flex-start">
          {pick("ventMode", "Ventilation mode", VENT_MODES.map((m) => ({ value: m, label: VENT_MODE_LABELS[m] })))}
          {num("fio2", "FiO2 (%)")}
          {num("peep", "PEEP (cmH2O)")}
        </Group>
        <Group grow align="flex-start">
          {num("setRate", "Set rate (a minute)")}
          {num("tidalVolume", "Tidal volume (mL)")}
          {num("peakPressure", "Peak pressure (cmH2O)")}
        </Group>
        <Text size="xs" c="dimmed">
          {VENTILATOR_RULE_WORDS}
        </Text>

        <Divider label="Infusions" labelPosition="left" />
        {fields.infusions.map((text, i) => (
          <Group key={i} align="flex-end" wrap="nowrap">
            <TextInput style={{ flex: 1 }} label={`Infusion ${i + 1}`} description={i === 0 ? "The drug and its rate, for example Noradrenaline 6 mL/h" : undefined} maxLength={ICU_INFUSION_TEXT_MAX} value={text} error={shown[`infusions.${i}`] ?? (i === 0 ? shown.infusions : undefined)} disabled={busy} onChange={(e) => setList("infusions", fields.infusions.map((t, j) => (j === i ? e.currentTarget.value : t)))} />
            <Button variant="subtle" color="gray" disabled={busy} aria-label={`Remove infusion ${i + 1}`} onClick={() => setList("infusions", fields.infusions.filter((_, j) => j !== i))}>
              Remove
            </Button>
          </Group>
        ))}
        <Group>
          <Button variant="light" size="xs" disabled={busy || fields.infusions.length >= ICU_INFUSIONS_MAX} onClick={() => setList("infusions", [...fields.infusions, ""])}>
            Add infusion
          </Button>
        </Group>

        <Divider label="Intake and output" labelPosition="left" />
        {fields.fluids.map((line, i) => (
          <Group key={i} align="flex-start" wrap="wrap" aria-label={`Intake or output line ${i + 1}`}>
            <NativeSelect label="In or out" data={Object.entries(DIRECTION_WORDS).map(([value, label]) => ({ value, label }))} value={line.direction} disabled={busy} onChange={(e) => setLine(i, { direction: e.currentTarget.value, route: FLUID_ROUTES[e.currentTarget.value][0] })} />
            <NativeSelect label="Route" data={FLUID_ROUTES[line.direction].map((r) => ({ value: r, label: FLUID_ROUTE_LABELS[r] }))} value={line.route} error={shown[`fluids.${i}.route`]} disabled={busy} onChange={(e) => setLine(i, { route: e.currentTarget.value })} />
            <TextInput label="Volume (mL)" inputMode="numeric" autoComplete="off" maxLength={4} description={`${FLUID_VOLUME_RANGE.min} to ${FLUID_VOLUME_RANGE.max}`} value={line.volume} error={shown[`fluids.${i}.volumeMl`]} disabled={busy} onChange={(e) => setLine(i, { volume: e.currentTarget.value })} />
            <TextInput label="Line note" maxLength={120} value={line.note} disabled={busy} onChange={(e) => setLine(i, { note: e.currentTarget.value })} />
            <Button mt={25} variant="subtle" color="gray" disabled={busy} aria-label={`Remove intake or output line ${i + 1}`} onClick={() => setList("fluids", fields.fluids.filter((_, j) => j !== i))}>
              Remove
            </Button>
          </Group>
        ))}
        <Group>
          <Button variant="light" size="xs" disabled={busy || fields.fluids.length >= ICU_FLUID_LINES_MAX} onClick={() => setList("fluids", [...fields.fluids, { ...EMPTY_FLUID_LINE }])}>
            Add intake or output line
          </Button>
        </Group>

        {shown.respiratoryRate === NEEDS_A_MEASURE && (
          <Text size="sm" c="red.8" role="alert">
            {NEEDS_A_MEASURE}
          </Text>
        )}
        <Textarea label="Note" autosize minRows={1} maxLength={ICU_NOTE_MAX} value={fields.note} error={shown.note} disabled={busy} onChange={set("note")} />
        {err && uncertain && (
          <Alert color="orange" title="Not sure the entry was saved" role="alert">
            The answer did not arrive. Selecting Save entry again will not save it twice.
          </Alert>
        )}
        {err && !uncertain && (
          <Alert color="red" role="alert">
            {icuRefusalText(err)}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" disabled={busy} onClick={onDone}>
            Cancel
          </Button>
          <Button loading={busy} onClick={submit}>
            Save entry
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

/** The schema's paths use the request's names; the form's boxes use theirs. A list's issue is keyed "fluids.0.volumeMl" or "infusions.1". */
const RENAMED = Object.freeze({ cvpCmH2o: "cvp", tidalVolumeMl: "tidalVolume", glucoseMgDl: "glucose", temperatureTenths: "temperature" });
function issuesByPath(error) {
  const out = {};
  for (const issue of error.issues) {
    const [head, ...rest] = issue.path;
    const key = [RENAMED[head] ?? String(head ?? "form"), ...rest].join(".");
    out[key] ??= issue.message;
  }
  return out;
}
