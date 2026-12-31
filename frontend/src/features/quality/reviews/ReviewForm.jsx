// The review form (E9): meeting date, attendees, findings, the classification of the case's kind, and the actions (text, owner, due date).
// Save draft keeps it open; Close needs the meeting date (today or earlier), findings of at least 30 characters and the classification, and
// lists everything missing at once. A close after the due date is recorded as closed late.
import { useState } from "react";
import { Alert, Button, Group, Radio, Select, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import {
  DEATH_CLASSIFICATIONS,
  DEATH_CLASSIFICATION_LABELS,
  LAMA_REASONS,
  LAMA_REASON_LABELS,
  REFERRAL_GAPS,
  REFERRAL_GAP_LABELS,
  REVIEW_LIMITS,
  closeReviewRequest,
  reviewCloseProblems,
  saveReviewDraftRequest,
} from "@his/shared/contracts/reviews";
import { hospitalDate } from "@his/shared/dates";
import { useAuth } from "../../platform/auth/index.js";
import { bodyFrom, formFrom, issuesText } from "./review-form.js";
import { useCloseReview, useReviewOwners, useSaveReviewDraft } from "./reviews.queries.js";
import { ActionDoneDialog } from "./ActionDoneDialog.jsx";
import { missingOf, reviewRefusalText } from "./words.js";

const yesNo = (v) => (v === true ? "yes" : v === false ? "no" : null);
const fromYesNo = (v) => v === "yes";

function Classification({ kind, value, onChange, disabled }) {
  const set = (field) => (v) => onChange({ ...value, [field]: v });
  if (kind === "DEATH") {
    return (
      <Select
        label="Classification of the death"
        withAsterisk
        disabled={disabled}
        data={DEATH_CLASSIFICATIONS.map((c) => ({ value: c, label: DEATH_CLASSIFICATION_LABELS[c] }))}
        value={value.deathClassification}
        onChange={set("deathClassification")}
        allowDeselect={false}
      />
    );
  }
  if (kind === "LAMA") {
    return (
      <Stack gap="sm">
        <Select
          label="Main reason for leaving"
          withAsterisk
          disabled={disabled}
          data={LAMA_REASONS.map((c) => ({ value: c, label: LAMA_REASON_LABELS[c] }))}
          value={value.lamaMainReason}
          onChange={set("lamaMainReason")}
          allowDeselect={false}
        />
        <Radio.Group label="Was it preventable?" withAsterisk value={yesNo(value.lamaPreventable)} onChange={(v) => set("lamaPreventable")(fromYesNo(v))}>
          <Group mt={4}>
            <Radio value="yes" label="Yes" disabled={disabled} />
            <Radio value="no" label="No" disabled={disabled} />
          </Group>
        </Radio.Group>
      </Stack>
    );
  }
  return (
    <Stack gap="sm">
      <Radio.Group label="Was the referral appropriate?" withAsterisk value={yesNo(value.referralAppropriate)} onChange={(v) => set("referralAppropriate")(fromYesNo(v))}>
        <Group mt={4}>
          <Radio value="yes" label="Yes" disabled={disabled} />
          <Radio value="no" label="No" disabled={disabled} />
        </Group>
      </Radio.Group>
      <Select
        label="What was missing here"
        withAsterisk
        disabled={disabled}
        data={REFERRAL_GAPS.map((c) => ({ value: c, label: REFERRAL_GAP_LABELS[c] }))}
        value={value.referralGap}
        onChange={set("referralGap")}
        allowDeselect={false}
      />
    </Stack>
  );
}

/** review: a ReviewDetail the caller may edit. onChanged(): after a save or a close. */
export function ReviewForm({ review }) {
  const { user } = useAuth();
  const save = useSaveReviewDraft(review.id);
  const close = useCloseReview(review.id);
  const [form, setForm] = useState(() => formFrom(review));
  const [problem, setProblem] = useState(null);
  const [doing, setDoing] = useState(null);
  const [nextKey, setNextKey] = useState(1);
  const busy = save.isPending || close.isPending;
  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setProblem(null);
    save.reset();
    close.reset();
  };
  const ownerList = useReviewOwners();
  const owners = new Map();
  if (user?.staffId) owners.set(user.staffId, `${user.displayName} (you)`);
  for (const a of review.actions) if (!owners.has(a.owner.staffId)) owners.set(a.owner.staffId, a.owner.fullName);
  for (const s of ownerList.data?.staff ?? []) if (!owners.has(s.staffId)) owners.set(s.staffId, s.fullName);
  const ownerData = [...owners].map(([value, label]) => ({ value, label }));
  const setAction = (key, patch) => set({ actions: form.actions.map((a) => (a.key === key ? { ...a, ...patch } : a)) });
  const doneActions = review.actions.filter((a) => a.status === "DONE");

  function send(kind) {
    if (busy) return;
    const body = bodyFrom(review, form);
    if (kind === "close") {
      const missing = reviewCloseProblems({ kind: review.kind, meetingDate: body.meetingDate, findings: body.findings, classification: body }, hospitalDate());
      if (missing.length > 0) return setProblem(missing.map((m) => m.text).join(". "));
    }
    const parsed = (kind === "close" ? closeReviewRequest : saveReviewDraftRequest).safeParse(body);
    if (!parsed.success) return setProblem(issuesText(parsed.error));
    setProblem(null);
    (kind === "close" ? close : save).mutate({ body: parsed.data });
  }
  const error = close.error ?? save.error;
  const missing = missingOf(error);
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        send("close");
      }}
    >
      <Stack>
        <Title order={3}>Review</Title>
        <TextInput
          type="date"
          label="Date of the meeting"
          withAsterisk
          disabled={busy}
          value={form.meetingDate}
          max={hospitalDate()}
          onChange={(e) => set({ meetingDate: e.currentTarget.value })}
          w={220}
        />
        <Textarea
          label="Attendees"
          description="Who attended the meeting"
          autosize
          minRows={2}
          maxLength={REVIEW_LIMITS.attendeesMax}
          disabled={busy}
          value={form.attendees}
          onChange={(e) => set({ attendees: e.currentTarget.value })}
        />
        <Textarea
          label="Findings"
          description={`At least ${REVIEW_LIMITS.findingsMin} characters`}
          withAsterisk
          autosize
          minRows={5}
          maxLength={REVIEW_LIMITS.findingsMax}
          disabled={busy}
          value={form.findings}
          onChange={(e) => set({ findings: e.currentTarget.value })}
        />
        <Classification kind={review.kind} value={form.classification} disabled={busy} onChange={(classification) => set({ classification })} />

        <Title order={4}>Actions</Title>
        {doneActions.map((a) => (
          <Text size="sm" key={a.id}>
            Done: {a.text} ({a.owner.fullName}). {a.doneNote}
          </Text>
        ))}
        {form.actions.map((a, i) => (
          <Stack key={a.key} gap="xs" p="sm" style={{ border: "1px solid var(--mantine-color-gray-3)", borderRadius: 6 }} role="group" aria-label={`Action ${i + 1}`}>
            <Textarea
              label="Action"
              autosize
              minRows={1}
              maxLength={REVIEW_LIMITS.actionTextMax}
              disabled={busy}
              value={a.text}
              onChange={(e) => setAction(a.key, { text: e.currentTarget.value })}
            />
            <Group align="flex-end">
              <Select label="Owner" data={ownerData} disabled={busy} value={a.ownerId} onChange={(v) => setAction(a.key, { ownerId: v })} allowDeselect={false} w={260} />
              <TextInput type="date" label="Due date" disabled={busy} value={a.dueDate} onChange={(e) => setAction(a.key, { dueDate: e.currentTarget.value })} w={190} />
              {a.id && user?.staffId && a.ownerId === user.staffId && (
                <Button variant="default" disabled={busy} onClick={() => setDoing(review.actions.find((x) => x.id === a.id))}>
                  Done
                </Button>
              )}
              <Button variant="subtle" color="gray" disabled={busy} onClick={() => set({ actions: form.actions.filter((x) => x.key !== a.key) })}>
                Remove
              </Button>
            </Group>
          </Stack>
        ))}
        {form.actions.length < REVIEW_LIMITS.actions && (
          <Group>
            <Button
              variant="default"
              disabled={busy}
              onClick={() => {
                set({ actions: [...form.actions, { key: `new-${nextKey}`, id: null, text: "", ownerId: user?.staffId ?? null, dueDate: "" }] });
                setNextKey(nextKey + 1);
              }}
            >
              Add an action
            </Button>
          </Group>
        )}
        {problem && (
          <Alert color="red" role="alert">
            {problem}
          </Alert>
        )}
        {error && (
          <Alert color="red" role="alert">
            {reviewRefusalText(error)}
            {missing.length > 0 && (
              <ul>
                {missing.map((m) => (
                  <li key={m.code}>{m.text}</li>
                ))}
              </ul>
            )}
          </Alert>
        )}
        {save.isSuccess && !error && !problem && (
          <Text size="sm" role="status">
            Draft saved.
          </Text>
        )}
        <Group>
          {review.youCan.saveDraft && (
            <Button variant="default" loading={save.isPending} disabled={close.isPending} onClick={() => send("save")}>
              Save draft
            </Button>
          )}
          {review.youCan.close && (
            <Button type="submit" loading={close.isPending} disabled={save.isPending}>
              Close the review
            </Button>
          )}
        </Group>
      </Stack>
      {doing && <ActionDoneDialog action={doing} onClose={() => setDoing(null)} />}
    </form>
  );
}
