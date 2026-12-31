// The Observations tab of the chart (W4 to W6, W10): a table by time (newest first) with each parameter's points and the
// band coloured, late entries and entries in error marked. A ward nurse records observations with the score shown live
// from the shared rules (it is computed again on the server and stored there); a doctor records a review on a flagged row.
// An entry is never edited: it is marked as entered in error, with a reason.
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, NativeSelect, Stack, Table, Text, Textarea, TextInput, Title } from "@mantine/core";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { EWS_PARAMETER_LABELS, ewsReviewRequest, OBS_CONSCIOUSNESS, OBS_CONSCIOUSNESS_LABELS, OBSERVATION_NOTE_MAX, recordObservationRequest, REVIEW_NOTE_MAX } from "@his/shared/contracts/ward-care";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { fieldErrors } from "../../../shared/errors.js";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { hospitalLocalNow, localToInstant } from "../times.js";
import { wardCareRefusalText } from "../words.js";
import { BandBadge } from "./BandBadge.jsx";
import { EnteredInErrorDialog } from "./EnteredInErrorDialog.jsx";
import { PROVISIONAL_SCALE_WORDS, SINGLE_SIGN_WORDS, scoreWords } from "./chart-words.js";
import { EMPTY_OBSERVATION, issuesByField, observationBody, previewScore } from "./nursing-forms.js";
import { useObservations, useRecordObservation, useReviewObservation } from "./nursing.queries.js";

const NEEDS_A_MEASURE = "Record at least one measure";
const dash = (v) => (v === null || v === undefined ? "-" : v);

/** A measure with the points it scored, "22 (2)" when the score was calculated. */
function Measure({ value, points }) {
  if (value === null || value === undefined) return <Text size="sm" c="dimmed">-</Text>;
  return (
    <Text size="sm">
      {value}
      {typeof points === "number" && (
        <Text span size="xs" c="dimmed">
          {" "}
          ({points})
        </Text>
      )}
    </Text>
  );
}

function ScorePreview({ fields }) {
  const score = previewScore(fields);
  return (
    <Alert color="gray" role="status" aria-label="Score preview" title="Score (estimate)">
      <Group gap="xs">
        <Text size="sm">{scoreWords(score)}</Text>
        <BandBadge band={score.band} />
      </Group>
      <Text size="xs" c="dimmed">
        An estimate; the server stores the final score.
      </Text>
      {score.band === "LOW_MEDIUM" && (
        <Text size="sm" c="orange.8">
          {SINGLE_SIGN_WORDS}
        </Text>
      )}
    </Alert>
  );
}

function RecordForm({ chart, provisional, onDone }) {
  const record = useRecordObservation(chart.admissionId);
  const attempt = useAttemptKey();
  const [fields, setFields] = useState(() => ({ ...EMPTY_OBSERVATION, observedAtText: hospitalLocalNow() }));
  const [errors, setErrors] = useState({});
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setFields((f) => ({ ...f, [name]: value }));
  };
  const num = (name, label, extra = {}) => <TextInput label={label} inputMode="numeric" autoComplete="off" maxLength={5} value={fields[name]} error={shown[name]} disabled={record.isPending} onChange={set(name)} {...extra} />;

  function submit() {
    record.reset();
    const observedAt = localToInstant(fields.observedAtText);
    if (!observedAt) {
      setErrors({ observedAt: "Enter when the observation was taken" });
      return;
    }
    const parsed = recordObservationRequest.safeParse(observationBody(fields, observedAt));
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error));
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

  const err = record.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const server = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err) : {};
  const shown = { ...server, ...errors };
  return (
    <Card withBorder aria-label="Record observations">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Record observations
        </Title>
        <TextInput type="datetime-local" label="Time taken" withAsterisk value={fields.observedAtText} error={shown.observedAt} disabled={record.isPending} onChange={set("observedAtText")} description="Up to 2 hours ago. A later entry is marked as a late entry." />
        <Group grow align="flex-start">
          {num("respiratoryRate", "Respiratory rate (breaths a minute)", { error: shown.respiratoryRate === NEEDS_A_MEASURE ? undefined : shown.respiratoryRate })}
          {num("spo2", "SpO2 (%)")}
          <NativeSelect
            label="Air or oxygen"
            data={[
              { value: "", label: "Not recorded" },
              { value: "AIR", label: "Room air" },
              { value: "OXYGEN", label: "On oxygen" },
            ]}
            value={fields.oxygen}
            error={shown.onOxygen}
            disabled={record.isPending}
            onChange={set("oxygen")}
          />
        </Group>
        <Group grow align="flex-start">
          {num("systolicBp", "Systolic BP (mmHg)")}
          {num("diastolicBp", "Diastolic BP (mmHg)")}
          {num("pulse", "Pulse (a minute)")}
        </Group>
        <Group grow align="flex-start">
          {num("temperature", "Temperature (°C)", { maxLength: 4, description: "For example 36.8" })}
          <NativeSelect
            label="Consciousness"
            data={[{ value: "", label: "Not recorded" }, ...OBS_CONSCIOUSNESS.map((c) => ({ value: c, label: OBS_CONSCIOUSNESS_LABELS[c] }))]}
            value={fields.consciousness}
            error={shown.consciousness}
            disabled={record.isPending}
            onChange={set("consciousness")}
          />
          {num("painScore", "Pain score (0 to 10)", { maxLength: 2 })}
        </Group>
        {shown.respiratoryRate === NEEDS_A_MEASURE && (
          <Text size="sm" c="red.8" role="alert">
            Record at least one measure
          </Text>
        )}
        <Textarea label="Note" autosize minRows={1} maxLength={OBSERVATION_NOTE_MAX} value={fields.note} error={shown.note} disabled={record.isPending} onChange={set("note")} />
        <ScorePreview fields={fields} />
        {provisional && (
          <Text size="xs" c="dimmed">
            {PROVISIONAL_SCALE_WORDS}
          </Text>
        )}
        {err && uncertain && (
          <Alert color="orange" title="Not sure the observation was saved" role="alert">
            The answer did not arrive. Selecting Save observation again will not save it twice.
          </Alert>
        )}
        {err && !uncertain && (
          <Alert color="red" role="alert">
            {wardCareRefusalText(err)}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" disabled={record.isPending} onClick={onDone}>
            Cancel
          </Button>
          <Button loading={record.isPending} onClick={submit}>
            Save observation
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function ReviewDialog({ observation, onClose }) {
  const review = useReviewObservation(observation.id);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState(null);
  function confirm() {
    review.reset();
    const parsed = ewsReviewRequest.safeParse({ note: note.trim() });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0].message);
      return;
    }
    setProblem(null);
    review.mutate(parsed.data, { onSuccess: onClose });
  }
  return (
    <ConfirmDialog
      opened
      title="Record review"
      confirmLabel="Record review"
      pending={review.isPending}
      error={review.isError ? wardCareRefusalText(review.error) : null}
      onConfirm={confirm}
      onCancel={() => {
        if (!review.isPending) onClose();
      }}
    >
      <Stack gap="sm">
        <Text size="sm">
          The review is for the observation taken at {formatInstant(observation.observedAt)} ({scoreWords(observation.score)}). It is signed with your name and the time.
        </Text>
        <Textarea label="What was done" withAsterisk autosize minRows={2} maxLength={REVIEW_NOTE_MAX} value={note} error={problem} disabled={review.isPending} onChange={(e) => setNote(e.currentTarget.value)} />
      </Stack>
    </ConfirmDialog>
  );
}

const flaggedStyle = { backgroundColor: "var(--mantine-color-red-0)" };
const struck = { textDecoration: "line-through" };

function ObservationRow({ o, canMark, onMark, onReview }) {
  const inError = o.status === "ENTERED_IN_ERROR";
  const pts = o.score?.points ?? {};
  const cell = { style: inError ? struck : undefined };
  return (
    <Table.Tr style={o.flagged && !inError ? flaggedStyle : undefined} data-flagged={o.flagged && !inError ? "true" : undefined}>
      <Table.Td {...cell}>
        <Text size="sm" fw={600}>
          {formatInstant(o.observedAt)}
        </Text>
        <Group gap={4}>
          {o.late && (
            <Badge size="xs" color="gray" variant="light">
              Late entry
            </Badge>
          )}
          {inError && (
            <Badge size="xs" color="gray" variant="filled">
              Entered in error
            </Badge>
          )}
          {o.flagged && !inError && (
            <Badge size="xs" color="red" variant="filled">
              Needs review
            </Badge>
          )}
        </Group>
      </Table.Td>
      <Table.Td {...cell}>
        <Measure value={o.respiratoryRate} points={pts.RESPIRATORY_RATE} />
      </Table.Td>
      <Table.Td {...cell}>
        <Measure value={o.spo2} points={pts.SPO2} />
      </Table.Td>
      <Table.Td {...cell}>
        <Measure value={o.onOxygen === null || o.onOxygen === undefined ? null : o.onOxygen ? "Oxygen" : "Air"} points={pts.OXYGEN} />
      </Table.Td>
      <Table.Td {...cell}>
        <Measure value={o.systolicBp === null || o.systolicBp === undefined ? null : `${o.systolicBp}${o.diastolicBp ? `/${o.diastolicBp}` : ""}`} points={pts.SYSTOLIC_BP} />
      </Table.Td>
      <Table.Td {...cell}>
        <Measure value={o.pulse} points={pts.PULSE} />
      </Table.Td>
      <Table.Td {...cell}>
        <Measure value={o.temperatureTenths === null || o.temperatureTenths === undefined ? null : (o.temperatureTenths / 10).toFixed(1)} points={pts.TEMPERATURE} />
      </Table.Td>
      <Table.Td {...cell}>
        <Measure value={o.consciousness ? OBS_CONSCIOUSNESS_LABELS[o.consciousness] : null} points={pts.CONSCIOUSNESS} />
      </Table.Td>
      <Table.Td {...cell}>
        <Text size="sm">{dash(o.painScore)}</Text>
      </Table.Td>
      <Table.Td>
        <Group gap={4} wrap="nowrap">
          <BandBadge band={o.score?.band} />
          <Text size="sm" style={inError ? struck : undefined}>
            {o.score?.calculated ? o.score.total : ""}
          </Text>
        </Group>
        {!o.score?.calculated && !inError && (
          <Text size="xs" c="dimmed">
            {scoreWords(o.score)}
          </Text>
        )}
        {o.review && (
          <Text size="xs" c="dimmed">
            Reviewed by {o.review.reviewedBy.fullName}, {formatInstant(o.review.reviewedAt)}: {o.review.note}
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        <Text size="xs" c="dimmed">
          {o.recordedBy.fullName}, {formatInstant(o.recordedAt)}
        </Text>
        {o.note && <Text size="xs">{o.note}</Text>}
        {inError && o.enteredInError && (
          <Text size="xs" c="dimmed">
            Entered in error: {o.enteredInError.reason} · {o.enteredInError.by.fullName}, {formatInstant(o.enteredInError.at)}
          </Text>
        )}
      </Table.Td>
      <Table.Td ta="right">
        <Group gap={4} justify="flex-end" wrap="nowrap">
          {o.canReview && !inError && (
            <Button size="compact-xs" color="red" variant="light" aria-label={`Record review of ${formatInstant(o.observedAt)}`} onClick={() => onReview(o)}>
              Record review
            </Button>
          )}
          {canMark && !inError && o.icuEntry && (
            <Text size="xs" c="dimmed">
              Entered on the ICU tab; mark it as entered in error there.
            </Text>
          )}
          {canMark && !inError && !o.icuEntry && (
            <Button size="compact-xs" color="gray" variant="subtle" aria-label={`Mark the observation of ${formatInstant(o.observedAt)} as entered in error`} onClick={() => onMark(o)}>
              Mark as entered in error
            </Button>
          )}
        </Group>
      </Table.Td>
    </Table.Tr>
  );
}

/** chart: the chart answer ({ youCan } says what this user may do). */
export function ObservationsTab({ chart }) {
  const query = useObservations(chart.admissionId);
  const [recording, setRecording] = useState(false);
  const [marking, setMarking] = useState(null);
  const [reviewing, setReviewing] = useState(null);
  const data = query.data;
  const canRecord = Boolean(chart.youCan?.recordObservations);
  const rows = [...(data?.observations ?? [])].reverse();
  const provisional = data?.scale?.provisional ?? chart.scale?.provisional;

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center">
        <Group gap="xs">
          <Title order={3} size="h4">
            Observations
          </Title>
          {provisional && (
            <Badge color="gray" variant="light">
              Provisional scale
            </Badge>
          )}
        </Group>
        {canRecord && !recording && (
          <Button onClick={() => setRecording(true)}>Record observations</Button>
        )}
      </Group>
      {recording && <RecordForm chart={chart} provisional={provisional} onDone={() => setRecording(false)} />}
      {query.error && !data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{wardCareRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isPending && !query.error && (
        <Center>
          <Loader size="sm" />
        </Center>
      )}
      {data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No observation in the last 48 hours.
        </Text>
      )}
      {rows.length > 0 && (
        <Table.ScrollContainer minWidth={1000}>
          <Table aria-label="Observations" verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Time taken</Table.Th>
                <Table.Th>{EWS_PARAMETER_LABELS.RESPIRATORY_RATE}</Table.Th>
                <Table.Th>{EWS_PARAMETER_LABELS.SPO2}</Table.Th>
                <Table.Th>Air or oxygen</Table.Th>
                <Table.Th>BP</Table.Th>
                <Table.Th>{EWS_PARAMETER_LABELS.PULSE}</Table.Th>
                <Table.Th>Temperature</Table.Th>
                <Table.Th>Consciousness</Table.Th>
                <Table.Th>Pain</Table.Th>
                <Table.Th>Score</Table.Th>
                <Table.Th>Recorded</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((o) => (
                <ObservationRow key={o.id} o={o} canMark={canRecord} onMark={setMarking} onReview={setReviewing} />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {rows.length > 0 && (
        <Text size="xs" c="dimmed">
          The points each measure scored are in brackets. It updates every minute.
        </Text>
      )}
      {marking && <EnteredInErrorDialog kind="observation" row={marking} what="The observation" onClose={() => setMarking(null)} />}
      {reviewing && <ReviewDialog observation={reviewing} onClose={() => setReviewing(null)} />}
    </Stack>
  );
}
