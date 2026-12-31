// The Risks tab of the chart (W8, W10): fall and pressure-sore risk, each with its latest level, when it is due again
// (24 hours after the latest, and after a transfer to another ward) and its history. The admission's nursing assessment is
// the first entry of each kind and cannot be changed. A nurse reassesses; a wrong entry is marked as entered in error.
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, NativeSelect, Stack, Table, Text, Textarea, TextInput, Title } from "@mantine/core";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { OBSERVATION_NOTE_MAX, RISK_KIND_LABELS, RISK_LEVEL_VALUES, riskAssessmentRequest } from "@his/shared/contracts/ward-care";
import { fieldErrors } from "../../../shared/errors.js";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { wardCareRefusalText } from "../words.js";
import { EnteredInErrorDialog } from "./EnteredInErrorDialog.jsx";
import { issuesByField, wholeOrNull } from "./nursing-forms.js";
import { useReassessRisk, useRisks } from "./nursing.queries.js";

const LEVEL_WORDS = Object.freeze({ LOW: "Low", HIGH: "High" });
const SOURCE_WORDS = Object.freeze({ ADMISSION: "Admission assessment", WARD: "Ward" });
// Written out here: the colour contrast check reads the names in the file.
const LEVEL_COLOR = Object.freeze({ LOW: "green", HIGH: "red" });

function LevelBadge({ level }) {
  return (
    <Badge color={LEVEL_COLOR[level] ?? "gray"} variant="light">
      {LEVEL_WORDS[level] ?? level}
    </Badge>
  );
}

function ReassessForm({ chart, kind, onDone }) {
  const add = useReassessRisk(chart.admissionId);
  const attempt = useAttemptKey();
  const [fields, setFields] = useState({ level: "", score: "", note: "" });
  const [errors, setErrors] = useState({});
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setFields((f) => ({ ...f, [name]: value }));
  };

  function submit() {
    add.reset();
    const body = { kind, level: fields.level || undefined, score: wholeOrNull(fields.score) };
    if (fields.note.trim()) body.note = fields.note.trim();
    const parsed = riskAssessmentRequest.safeParse(body);
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error));
      return;
    }
    setErrors({});
    add.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          onDone();
        },
      },
    );
  }

  const err = add.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const shown = { ...(err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err) : {}), ...errors };
  return (
    <Card withBorder aria-label={`Reassess ${RISK_KIND_LABELS[kind]}`}>
      <Stack gap="sm">
        <Title order={4} component="h4">
          Reassess {RISK_KIND_LABELS[kind].toLowerCase()}
        </Title>
        <Group grow align="flex-start">
          <NativeSelect
            label="Level"
            withAsterisk
            data={[{ value: "", label: "Choose one" }, ...RISK_LEVEL_VALUES.map((l) => ({ value: l, label: LEVEL_WORDS[l] }))]}
            value={fields.level}
            error={shown.level}
            disabled={add.isPending}
            onChange={set("level")}
          />
          <TextInput label="Score (optional)" inputMode="numeric" maxLength={3} description="From the tool the hospital uses, 0 to 100" value={fields.score} error={shown.score} disabled={add.isPending} onChange={set("score")} />
        </Group>
        <Textarea label="Note" description="Name the tool if you give a score" autosize minRows={1} maxLength={OBSERVATION_NOTE_MAX} value={fields.note} error={shown.note} disabled={add.isPending} onChange={set("note")} />
        {err && uncertain && (
          <Alert color="orange" title="Not sure the assessment was saved" role="alert">
            The answer did not arrive. Selecting Save assessment again will not save it twice.
          </Alert>
        )}
        {err && !uncertain && (
          <Alert color="red" role="alert">
            {wardCareRefusalText(err)}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" disabled={add.isPending} onClick={onDone}>
            Cancel
          </Button>
          <Button loading={add.isPending} onClick={submit}>
            Save assessment
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

const struck = { textDecoration: "line-through" };

function RiskCard({ chart, risk, canRecord, onMark }) {
  const [reassessing, setReassessing] = useState(false);
  const label = RISK_KIND_LABELS[risk.kind];
  const latest = risk.latest;
  return (
    <Card withBorder aria-label={label}>
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start">
          <Stack gap={2}>
            <Title order={3} size="h4">
              {label}
            </Title>
            {latest ? (
              <Group gap="xs">
                <LevelBadge level={latest.level} />
                {latest.score !== null && <Text size="sm">Score {latest.score}</Text>}
                <Text size="xs" c="dimmed">
                  {formatInstant(latest.assessedAt)}, {latest.assessedBy.fullName}
                </Text>
              </Group>
            ) : (
              <Text size="sm" c="dimmed">
                Not assessed yet
              </Text>
            )}
            {risk.due ? (
              <Badge color="orange" variant="light" w="fit-content">
                Reassessment due{risk.dueAt ? ` since ${formatInstant(risk.dueAt)}` : ""}
              </Badge>
            ) : (
              risk.dueAt && (
                <Text size="xs" c="dimmed">
                  Next reassessment due {formatInstant(risk.dueAt)}
                </Text>
              )
            )}
          </Stack>
          {canRecord && !reassessing && (
            <Button size="xs" aria-label={`Reassess ${label.toLowerCase()}`} onClick={() => setReassessing(true)}>
              Reassess
            </Button>
          )}
        </Group>
        {reassessing && <ReassessForm chart={chart} kind={risk.kind} onDone={() => setReassessing(false)} />}
        {risk.history.length > 0 && (
          <Table aria-label={`History of ${label.toLowerCase()}`} verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Assessed</Table.Th>
                <Table.Th>Level</Table.Th>
                <Table.Th>Score</Table.Th>
                <Table.Th>By</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {risk.history.map((h) => {
                const inError = h.status === "ENTERED_IN_ERROR";
                const style = inError ? struck : undefined;
                return (
                  <Table.Tr key={h.id}>
                    <Table.Td style={style}>{formatInstant(h.assessedAt)}</Table.Td>
                    <Table.Td style={style}>
                      <LevelBadge level={h.level} />
                    </Table.Td>
                    <Table.Td style={style}>{h.score ?? "-"}</Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {h.assessedBy.fullName} · {SOURCE_WORDS[h.source] ?? h.source}
                      </Text>
                      {h.note && <Text size="xs">{h.note}</Text>}
                      {inError && (
                        <Badge size="xs" color="gray" variant="filled">
                          Entered in error
                        </Badge>
                      )}
                      {inError && h.enteredInError && (
                        <Text size="xs" c="dimmed">
                          {h.enteredInError.reason} · {h.enteredInError.by.fullName}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td ta="right">
                      {canRecord && !inError && h.source === "WARD" && (
                        <Button size="compact-xs" color="gray" variant="subtle" aria-label={`Mark the ${label.toLowerCase()} assessment of ${formatInstant(h.assessedAt)} as entered in error`} onClick={() => onMark(h)}>
                          Mark as entered in error
                        </Button>
                      )}
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Card>
  );
}

export function RisksTab({ chart }) {
  const query = useRisks(chart.admissionId);
  const [marking, setMarking] = useState(null);
  const data = query.data;
  const canRecord = Boolean(chart.youCan?.recordObservations);
  return (
    <Stack gap="md">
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
      {data?.risks.map((r) => (
        <RiskCard key={r.kind} chart={chart} risk={r} canRecord={canRecord} onMark={setMarking} />
      ))}
      {marking && <EnteredInErrorDialog kind="risk" row={marking} what="The assessment" onClose={() => setMarking(null)} />}
    </Stack>
  );
}
