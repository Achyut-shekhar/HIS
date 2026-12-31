// The report editor (/radiology/studies/:bookingId): the radiologist writes
// Technique, Findings and Impression (the template fills the first draft), ticks
// Critical finding, saves the draft as often as needed, and Verify and release
// writes version 1 (one step by one person: no second person here). After release
// the same page Amends with a reason, which writes version 2 and on; earlier
// versions stay readable (View report).
// - Verify and release saves any unsaved edits first, so the released text is what is on the screen.
// - Releasing a report marked critical opens a critical entry (Critical values): the
//   radiologist tells the ordering doctor and records who was told there.
// - One Idempotency-Key per attempt at release or amend.
import { useEffect, useRef, useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Checkbox, Group, Stack, Text, Textarea, TextInput, Title } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { RETRYABLE } from "@his/shared/problems";
import { Link, useParams } from "react-router";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { RADIOLOGY_REPORTING } from "../crumbs.js";
import { useAmendReport, useReleaseReport, useReportDraft, useSaveDraft } from "../radiology.queries.js";
import { modalityWords, radiologyRefusalText } from "../words.js";
import { SECTION_LABELS, SECTION_MAX, amendBody, formFromDraft, isDirty, releaseProblems, saveBody } from "./report-form.js";

const SECTIONS = Object.freeze(["technique", "findings", "impression"]);

export function ReportEditorPage() {
  const { bookingId } = useParams();
  const valid = isUuid(bookingId);
  const query = useReportDraft(bookingId, { enabled: valid });
  const draft = query.data?.draft;
  const save = useSaveDraft(bookingId);
  const release = useReleaseReport(bookingId);
  const amend = useAmendReport(bookingId);
  const [form, setForm] = useState(formFromDraft(null));
  const [shown, setShown] = useState(false);
  const [critical, setCritical] = useState(null); // { id } of an entry opened by the last release or amendment
  const keyRef = useRef(newAttemptKey());
  const loadedFor = useRef(null);
  // The form starts from the draft once per draft read (a save keeps the user's own text).
  useEffect(() => {
    if (draft && loadedFor.current !== `${draft.bookingId}:${draft.released}:${draft.versions.length}`) {
      loadedFor.current = `${draft.bookingId}:${draft.released}:${draft.versions.length}`;
      setForm(formFromDraft(draft));
    }
  }, [draft]);
  const released = Boolean(draft?.released);
  // A template-filled draft has no saved row yet: it must be saved once before it can be released.
  const dirty = draft ? isDirty(draft, form) || Boolean(draft.templateFilled && !draft.released) : false;
  const problems = releaseProblems(form, { amending: released });
  const mutation = released ? amend : release;
  const err = save.error ?? mutation.error;
  const uncertain = mutation.error && (RETRYABLE.includes(mutation.error.code) || mutation.error.status >= 500);

  const change = (patch) => {
    keyRef.current = newAttemptKey(); // a different text is a different attempt
    save.reset();
    release.reset();
    amend.reset();
    setForm({ ...form, ...patch });
  };

  function saveDraft() {
    save.mutate(saveBody(draft.version, form));
  }

  async function releaseNow() {
    setShown(true);
    if (Object.keys(problems).length > 0) return;
    try {
      let version = draft.version;
      if (dirty) version = (await save.mutateAsync(saveBody(version, form))).draft.version;
      const answer = await release.mutateAsync({ version, idempotencyKey: keyRef.current });
      keyRef.current = newAttemptKey();
      setCritical(answer.critical ?? null);
      setShown(false);
    } catch {
      // the screen shows the refusal from the mutation's own error
    }
  }

  function amendNow() {
    setShown(true);
    if (Object.keys(problems).length > 0) return;
    amend.mutate(
      { ...amendBody(draft.version, form), idempotencyKey: keyRef.current },
      {
        onSuccess: (answer) => {
          keyRef.current = newAttemptKey();
          setCritical(answer.critical ?? null);
          setShown(false);
        },
      },
    );
  }

  const fieldErr = (k) => (shown ? problems[k] : undefined);
  return (
    <Stack maw={960}>
      <PageHeader
        title="Report"
        parents={[RADIOLOGY_REPORTING]}
        action={
          released && (
            <Button component={Link} to={`/radiology/studies/${bookingId}/report`} variant="default">
              View report
            </Button>
          )
        }
      />
      {!valid && (
        <Alert color="red" role="alert">
          This is not a valid study address.
        </Alert>
      )}
      {valid && query.isError && !draft && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{radiologyRefusalText(query.error) ?? describeError(query.error).message}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {draft && (
        <>
          <Card withBorder aria-label="Study">
            <Stack gap={4}>
              <Group gap="xs">
                <Title order={3} size="h4">
                  {draft.studyName}
                </Title>
                <Text size="sm" c="dimmed">
                  {modalityWords(draft.modality)} · accession <span className="his-mono">{draft.accession}</span>
                </Text>
                {released && <Badge color="green">Released (version {draft.versions.at(-1)?.versionNo})</Badge>}
              </Group>
              <Text size="sm">
                <strong>{draft.patient.fullName}</strong> · <span className="his-mono">{formatUhid(draft.patient.uhid)}</span> · {draft.patient.ageText}
                {draft.patient.ageEstimated ? " (age estimated)" : ""}, {draft.patient.sex}
              </Text>
              <Text size="sm">Clinical question: {draft.clinicalQuestion}</Text>
              {draft.savedAt && !released && (
                <Text size="xs" c="dimmed">
                  Draft saved {formatInstant(draft.savedAt)} by {draft.savedBy?.fullName}
                </Text>
              )}
            </Stack>
          </Card>
          {draft.templateFilled && !released && (
            <Alert color="blue" role="status">
              This draft is the study's template. Edit each section for this patient before releasing.
            </Alert>
          )}
          {released && (
            <Alert color="violet" variant="light" role="status">
              This report is released and frozen. To change it, edit the text below, write the reason and select Amend: a new version is released and earlier versions stay on record.
            </Alert>
          )}
          <Card withBorder aria-label="Report text">
            <Stack>
              {SECTIONS.map((k) => (
                <Textarea
                  key={k}
                  label={SECTION_LABELS[k]}
                  autosize
                  minRows={k === "findings" ? 6 : 2}
                  maxLength={SECTION_MAX[k]}
                  value={form[k]}
                  error={fieldErr(k)}
                  onChange={(e) => change({ [k]: e.currentTarget.value })}
                />
              ))}
              <Checkbox label="Critical finding" description="Opens a critical entry when released: the ordering doctor must be told." checked={form.critical} onChange={(e) => change({ critical: e.currentTarget.checked })} />
              {released && (
                <TextInput label="Reason for the amendment" autoComplete="off" maxLength={200} value={form.reason} error={fieldErr("reason")} onChange={(e) => change({ reason: e.currentTarget.value })} />
              )}
              {err && !uncertain && (
                <Alert color="red" role="alert">
                  {radiologyRefusalText(err)}
                </Alert>
              )}
              {uncertain && (
                <Alert color="orange" title="Not sure it was released" role="alert">
                  <Stack gap="xs">
                    <Text size="sm">The answer did not arrive. If the page now shows Released, it went through: do not release again.</Text>
                    <Group>
                      <Button size="xs" onClick={released ? amendNow : releaseNow}>
                        Retry
                      </Button>
                    </Group>
                  </Stack>
                </Alert>
              )}
              {save.isSuccess && !dirty && !released && (
                <Text size="sm" c="dimmed" role="status">
                  Draft saved.
                </Text>
              )}
              <Group justify="flex-end">
                {!released && (
                  <>
                    <Button variant="default" disabled={!dirty} loading={save.isPending && !release.isPending} onClick={saveDraft}>
                      Save draft
                    </Button>
                    <Button loading={release.isPending} onClick={releaseNow}>
                      Verify and release
                    </Button>
                  </>
                )}
                {released && (
                  <Button loading={amend.isPending} disabled={!dirty} onClick={amendNow}>
                    Amend
                  </Button>
                )}
              </Group>
            </Stack>
          </Card>
          {critical && (
            <Alert color="red" role="alert" title="Critical finding: tell the ordering doctor">
              The report is released and a critical entry is open. Tell the ordering doctor, then record who was told on{" "}
              <Anchor component={Link} to="/lab/critical">
                Critical values
              </Anchor>
              . It shows Overdue after 30 minutes.
            </Alert>
          )}
          {draft.versions.length > 0 && (
            <Card withBorder aria-label="Report versions">
              <Stack gap={4}>
                <Title order={4} component="h3">
                  Versions
                </Title>
                {draft.versions.map((v) => (
                  <Group key={v.versionNo} gap="xs">
                    <Anchor component={Link} to={`/radiology/studies/${bookingId}/report?version=${v.versionNo}`} size="sm">
                      Version {v.versionNo}
                    </Anchor>
                    <Text size="xs" c="dimmed">
                      released {formatInstant(v.releasedAt)}
                      {v.amendReason ? `, amended: ${v.amendReason}` : ""}
                    </Text>
                  </Group>
                ))}
              </Stack>
            </Card>
          )}
        </>
      )}
    </Stack>
  );
}
