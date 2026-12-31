// The Rounds tab (W2, W10): the round notes newest first with every version kept ("Amended: reason"), Write round note
// for a doctor (with the latest observations, fluid balance and orders in view beside the form) and Amend for the
// note's author while the admission is in the ward. A note is written and signed in one step. The first note and every
// order need the allergy list reviewed on this admission (the same review as the consultation).
import { useState } from "react";
import { Alert, Badge, Button, Card, Collapse, Group, Loader, SimpleGrid, Stack, Text, Textarea, Title } from "@mantine/core";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { amendRoundNoteRequest, ASSESSMENT_MAX, ERROR_REASON_MAX, FINDINGS_MAX, PLAN_MAX, writeRoundNoteRequest } from "@his/shared/contracts/ward-care";
import { fieldErrors } from "../../../shared/errors.js";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { wardCareRefusalText } from "../words.js";
import { useEncounterAllergyReview } from "./allergy-gate.jsx";
import { InViewPanel } from "./InViewPanel.jsx";
import { useAmendRoundNote, useRoundNotes, useWriteRoundNote } from "./chart.queries.js";

/** The typed fields as the request: findings only when typed. Pure. */
export function roundNoteBody({ findings, assessment, plan }, extra = {}) {
  const body = { assessment: assessment.trim(), plan: plan.trim(), ...extra };
  if (findings.trim()) body.findings = findings.trim();
  return body;
}

/** { body } the schema accepts, or { errors: { field: words } }. Pure. */
export function checkRoundNote(fields, extra, schema) {
  const body = roundNoteBody(fields, extra);
  const parsed = schema.safeParse(body);
  if (parsed.success) return { body };
  const errors = {};
  for (const issue of parsed.error.issues) errors[String(issue.path[0] ?? "form")] ??= issue.message;
  return { errors };
}

function NoteFields({ fields, setFields, errors, disabled }) {
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setFields((f) => ({ ...f, [name]: value }));
  };
  return (
    <>
      <Textarea label="Findings" description="What the patient says and what you found on examination" autosize minRows={2} maxRows={8} maxLength={FINDINGS_MAX} value={fields.findings} error={errors.findings} disabled={disabled} onChange={set("findings")} />
      <Textarea label="Assessment" withAsterisk autosize minRows={2} maxRows={6} maxLength={ASSESSMENT_MAX} value={fields.assessment} error={errors.assessment} disabled={disabled} onChange={set("assessment")} />
      <Textarea label="Plan" withAsterisk autosize minRows={2} maxRows={6} maxLength={PLAN_MAX} value={fields.plan} error={errors.plan} disabled={disabled} onChange={set("plan")} />
    </>
  );
}

function WriteForm({ chart, allergy, onDone }) {
  const write = useWriteRoundNote(chart.admissionId);
  const attempt = useAttemptKey();
  const [fields, setFields] = useState({ findings: "", assessment: "", plan: "" });
  const [errors, setErrors] = useState({});

  function submit() {
    write.reset();
    const checked = checkRoundNote(fields, {}, writeRoundNoteRequest);
    setErrors(checked.errors ?? {});
    if (!checked.body) return;
    write.mutate(
      { body: checked.body, idempotencyKey: attempt.keyFor(checked.body) },
      {
        onSuccess: () => {
          attempt.renew();
          onDone();
        },
      },
    );
  }

  const err = write.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const server = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err) : {};
  return (
    <Card withBorder aria-label="Write round note">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Write round note
        </Title>
        {allergy.review}
        <NoteFields fields={fields} setFields={setFields} errors={{ ...server, ...errors }} disabled={write.isPending} />
        <Text size="xs" c="dimmed">
          The note is signed when you save it. Line breaks are saved as spaces.
        </Text>
        {err && uncertain && (
          <Alert color="orange" title="Not sure the note was saved" role="alert">
            The answer did not arrive. Selecting Sign round note again will not save it twice.
          </Alert>
        )}
        {err && !uncertain && (
          <Alert color="red" role="alert">
            {wardCareRefusalText(err)}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" disabled={write.isPending} onClick={onDone}>
            Cancel
          </Button>
          <Button loading={write.isPending} onClick={submit}>
            Sign round note
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function AmendForm({ note, onDone }) {
  const amend = useAmendRoundNote(note.id);
  const current = note.versions[0];
  const [fields, setFields] = useState({ findings: current.findings ?? "", assessment: current.assessment, plan: current.plan });
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});

  function submit() {
    amend.reset();
    const checked = checkRoundNote(fields, { version: note.currentVersionNo, reason: reason.trim() }, amendRoundNoteRequest);
    setErrors(checked.errors ?? {});
    if (!checked.body) return;
    amend.mutate({ body: checked.body }, { onSuccess: onDone });
  }

  return (
    <Stack gap="sm" aria-label="Amend round note">
      <NoteFields fields={fields} setFields={setFields} errors={errors} disabled={amend.isPending} />
      <Textarea label="Why is it amended?" withAsterisk autosize minRows={1} maxLength={ERROR_REASON_MAX} value={reason} error={errors.reason} disabled={amend.isPending} onChange={(e) => setReason(e.currentTarget.value)} />
      {amend.isError && (
        <Alert color="red" role="alert">
          {wardCareRefusalText(amend.error)}
        </Alert>
      )}
      <Group justify="space-between">
        <Button variant="subtle" color="gray" disabled={amend.isPending} onClick={onDone}>
          Cancel
        </Button>
        <Button loading={amend.isPending} onClick={submit}>
          Save amendment
        </Button>
      </Group>
    </Stack>
  );
}

function VersionText({ v }) {
  return (
    <Stack gap={2}>
      {v.findings && (
        <Text size="sm">
          <strong>Findings:</strong> {v.findings}
        </Text>
      )}
      <Text size="sm">
        <strong>Assessment:</strong> {v.assessment}
      </Text>
      <Text size="sm">
        <strong>Plan:</strong> {v.plan}
      </Text>
    </Stack>
  );
}

function NoteCard({ note }) {
  const [amending, setAmending] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);
  const [latest, ...earlier] = note.versions;
  return (
    <Card withBorder aria-label={`Round note of ${formatInstant(note.firstSignedAt)}`}>
      <Stack gap="xs">
        <Group justify="space-between" wrap="wrap">
          <Group gap="xs">
            <Text fw={600}>{formatInstant(note.firstSignedAt)}</Text>
            <Text size="sm" c="dimmed">
              {note.author.fullName}
            </Text>
            {note.currentVersionNo > 1 && (
              <Badge color="gray" variant="light">
                Amended
              </Badge>
            )}
          </Group>
          {note.youCanAmend && !amending && (
            <Button size="xs" variant="light" onClick={() => setAmending(true)}>
              Amend
            </Button>
          )}
        </Group>
        {amending ? (
          <AmendForm note={note} onDone={() => setAmending(false)} />
        ) : (
          <>
            {latest.amendmentReason && (
              <Text size="xs" c="dimmed">
                Amended: {latest.amendmentReason} · {formatInstant(latest.signedAt)}, {latest.signedBy.fullName}
              </Text>
            )}
            <VersionText v={latest} />
          </>
        )}
        {earlier.length > 0 && (
          <>
            <Group>
              <Button size="compact-xs" variant="subtle" onClick={() => setShowEarlier((v) => !v)} aria-expanded={showEarlier}>
                {showEarlier ? "Hide earlier versions" : `Earlier versions (${earlier.length})`}
              </Button>
            </Group>
            <Collapse in={showEarlier}>
              <Stack gap="sm" aria-label="Earlier versions">
                {earlier.map((v) => (
                  <Card key={v.versionNo} withBorder padding="xs">
                    <Text size="xs" c="dimmed">
                      Version {v.versionNo} · {formatInstant(v.signedAt)}, {v.signedBy.fullName}
                      {v.amendmentReason ? ` · Amended: ${v.amendmentReason}` : ""}
                    </Text>
                    <VersionText v={v} />
                  </Card>
                ))}
              </Stack>
            </Collapse>
          </>
        )}
      </Stack>
    </Card>
  );
}

export function RoundsTab({ chart }) {
  const notes = useRoundNotes(chart.admissionId);
  const [writing, setWriting] = useState(false);
  const mayWrite = chart.youCan?.writeRound === true;
  const allergy = useEncounterAllergyReview(chart, mayWrite && writing);
  const rows = (notes.data?.pages ?? []).flatMap((p) => p.notes ?? []);
  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Title order={3} size="h4">
          Round notes
        </Title>
        {mayWrite && !writing && <Button onClick={() => setWriting(true)}>Write round note</Button>}
      </Group>
      {writing && (
        <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md" verticalSpacing="md">
          <WriteForm chart={chart} allergy={allergy} onDone={() => setWriting(false)} />
          <InViewPanel chart={chart} />
        </SimpleGrid>
      )}
      {notes.isPending && !notes.error && <Loader size="sm" aria-label="Reading the round notes" />}
      {notes.error && !notes.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{wardCareRefusalText(notes.error)}</Text>
            <Button size="xs" onClick={() => notes.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {notes.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No round note has been written for this admission yet.
        </Text>
      )}
      {rows.map((n) => (
        <NoteCard key={n.id} note={n} />
      ))}
      {notes.hasNextPage && (
        <Group>
          <Button variant="default" loading={notes.isFetchingNextPage} onClick={() => notes.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}
    </Stack>
  );
}
