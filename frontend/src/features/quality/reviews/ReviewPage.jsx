// One review (/quality/reviews/:reviewId; E9). The case: kind, patient, department, when it happened, the due date or days overdue (red),
// and a medico-legal flag only (the details stay in the MLC register). An open review is a form (Save draft, Close the review). A closed
// review is read only, with who closed it and when (and "closed late"), its addenda and Add an addendum. Each action shows its owner and
// status; the owner marks it Done with a note.
import { useState } from "react";
import { Alert, Badge, Button, Center, Group, Loader, Stack, Table, Text, Textarea, Title } from "@mantine/core";
import {
  DEATH_CLASSIFICATION_LABELS,
  LAMA_REASON_LABELS,
  REFERRAL_GAP_LABELS,
  REVIEW_ACTION_STATUS_LABELS,
  REVIEW_KIND_LABELS,
  REVIEW_LIMITS,
  REVIEW_STATUS_LABELS,
  addendumRequest,
} from "@his/shared/contracts/reviews";
import { formatUhid } from "@his/shared/uhid";
import { useParams } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { ActionDoneDialog } from "./ActionDoneDialog.jsx";
import { ReviewForm } from "./ReviewForm.jsx";
import { useAddReviewAddendum, useReview } from "./reviews.queries.js";
import { reviewRefusalText } from "./words.js";

const REVIEWS = Object.freeze({ label: "Reviews", to: "/quality/reviews" });
const yesNo = (v) => (v === true ? "Yes" : v === false ? "No" : "Not answered");

function Line({ label, children }) {
  return (
    <Group gap="xs" align="baseline">
      <Text size="sm" c="dimmed" w={200}>
        {label}
      </Text>
      <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
        {children}
      </Text>
    </Group>
  );
}

function ClassificationLines({ review }) {
  const c = review.classification;
  if (review.kind === "DEATH") return <Line label="Classification of the death">{c.deathClassification ? DEATH_CLASSIFICATION_LABELS[c.deathClassification] : "Not answered"}</Line>;
  if (review.kind === "LAMA") {
    return (
      <>
        <Line label="Main reason for leaving">{c.lamaMainReason ? LAMA_REASON_LABELS[c.lamaMainReason] : "Not answered"}</Line>
        <Line label="Preventable">{yesNo(c.lamaPreventable)}</Line>
      </>
    );
  }
  return (
    <>
      <Line label="Referral appropriate">{yesNo(c.referralAppropriate)}</Line>
      <Line label="What was missing here">{c.referralGap ? REFERRAL_GAP_LABELS[c.referralGap] : "Not answered"}</Line>
    </>
  );
}

function AddendumForm({ review }) {
  const add = useAddReviewAddendum(review.id);
  const attempt = useAttemptKey();
  const [text, setText] = useState("");
  const [error, setError] = useState(null);
  function submit() {
    if (add.isPending) return;
    const parsed = addendumRequest.safeParse({ version: review.version, text });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    add.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { attempt.renew(); setText(""); } });
  }
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Stack gap="xs">
        <Textarea
          label="Addendum"
          description="A closed review cannot change; an addendum is added with your name and the time"
          autosize
          minRows={2}
          maxLength={REVIEW_LIMITS.addendumMax}
          value={text}
          error={error}
          disabled={add.isPending}
          onChange={(e) => {
            setText(e.currentTarget.value);
            setError(null);
            add.reset();
          }}
        />
        {add.error && (
          <Alert color="red" role="alert">
            {reviewRefusalText(add.error)}
          </Alert>
        )}
        <Group>
          <Button type="submit" variant="default" loading={add.isPending}>
            Add the addendum
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

function ReadOnly({ review }) {
  const { user } = useAuth();
  const [doing, setDoing] = useState(null);
  return (
    <Stack>
      <Title order={3}>Review</Title>
      <Line label="Date of the meeting">{review.meetingDate ? formatDay(review.meetingDate) : "Not recorded"}</Line>
      <Line label="Attendees">{review.attendees ?? "Not recorded"}</Line>
      <Line label="Findings">{review.findings ?? "Not recorded"}</Line>
      <ClassificationLines review={review} />
      {review.status === "CLOSED" && (
        <Line label="Closed">
          {formatInstant(review.closedAt)}
          {review.closedBy ? ` by ${review.closedBy.fullName}` : ""}
          {review.closedLate ? ", after the due date (closed late)" : ""}
        </Line>
      )}
      <Title order={4}>Actions</Title>
      {review.actions.length === 0 ? (
        <Text size="sm" c="dimmed">
          No actions.
        </Text>
      ) : (
        <Table aria-label="Review actions">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Action</Table.Th>
              <Table.Th>Owner</Table.Th>
              <Table.Th>Due</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {review.actions.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td>{a.text}</Table.Td>
                <Table.Td>{a.owner.fullName}</Table.Td>
                <Table.Td>
                  {formatDay(a.dueDate)}
                  {a.overdue && (
                    <Badge ml="xs" color="red" variant="light">
                      Overdue
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>
                  {REVIEW_ACTION_STATUS_LABELS[a.status]}
                  {a.doneNote && (
                    <Text size="xs" c="dimmed">
                      {a.doneNote}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  {a.status === "OPEN" && user?.staffId && user.staffId === a.owner.staffId && (
                    <Button size="xs" variant="default" onClick={() => setDoing(a)}>
                      Done
                    </Button>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {doing && <ActionDoneDialog action={doing} onClose={() => setDoing(null)} />}
    </Stack>
  );
}

export function ReviewPage() {
  const { reviewId } = useParams();
  const query = useReview(reviewId);
  const review = query.data?.review;
  return (
    <Stack maw={900}>
      <PageHeader title={review ? `${REVIEW_KIND_LABELS[review.kind]} review` : "Review"} parents={[REVIEWS]} />
      {query.error && !review && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{reviewRefusalText(query.error) ?? describeError(query.error).message}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {review && (
        <>
          <Stack gap={4}>
            <Group gap="xs">
              <Text fw={700}>{review.patient.fullName}</Text>
              <Text ff="monospace" size="sm" c="dimmed">
                {formatUhid(review.patient.uhid)}
              </Text>
              <Badge variant="light" color="gray">
                {REVIEW_STATUS_LABELS[review.status]}
              </Badge>
              {review.medicoLegal && (
                <Badge variant="light" color="gray">
                  Medico-legal case
                </Badge>
              )}
              {review.broughtDead && (
                <Badge variant="light" color="gray">
                  Brought dead
                </Badge>
              )}
            </Group>
            <Text size="sm">
              {review.department.name}. {review.source === "EMERGENCY" ? "Emergency" : "Inpatient"}. Event: {formatInstant(review.eventAt)}.
            </Text>
            {review.status === "OPEN" && (
              <Text size="sm" c={review.overdue ? "red" : "dimmed"} fw={review.overdue ? 700 : undefined} data-overdue={review.overdue ? "true" : undefined}>
                Due {formatDay(review.dueDate)}: {review.daysText}
              </Text>
            )}
          </Stack>
          {review.status === "OPEN" && (review.youCan.saveDraft || review.youCan.close) ? <ReviewForm key={review.version} review={review} /> : <ReadOnly review={review} />}
          {review.addenda.length > 0 && (
            <Stack gap="xs">
              <Title order={4}>Addenda</Title>
              {review.addenda.map((a) => (
                <Stack key={a.id} gap={0}>
                  <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                    {a.text}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {a.addedBy.fullName}, {formatInstant(a.addedAt)}
                  </Text>
                </Stack>
              ))}
            </Stack>
          )}
          {review.youCan.addAddendum && <AddendumForm review={review} />}
        </>
      )}
    </Stack>
  );
}
