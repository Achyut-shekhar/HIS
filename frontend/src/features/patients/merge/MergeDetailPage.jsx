// One merge (/patients/merges/:mergeId, patients.merge.read): the two records, the reason, who proposed and approved it,
// what moved (counts only), the warnings that were acknowledged and, if reversed, the reversal. For a user who may
// propose, Propose reversal (a reason, then a second person approves): offered only while the merge is applied, not
// reversed and has no reversal waiting (the server says: canReverse). One Idempotency-Key per attempt.
import { useRef, useState } from "react";
import { Alert, Button, Card, Group, Stack, Text, Textarea, Title } from "@mantine/core";
import { useParams } from "react-router";
import { mergeIdParams, proposeReversalRequest } from "@his/shared/contracts/patient-merge";
import { hospitalDate } from "@his/shared/dates";
import { MERGE_REASON_MAX } from "@his/shared/patient-merge-rules";
import { PROBLEM } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDate } from "../format.js";
import { MergeStatusBadge, RecordLink } from "./MergeHistoryPage.jsx";
import { clashText, mergeRefusalText } from "./merge-words.js";
import { useMerge, useProposeReversal } from "./merge.queries.js";

const MERGES = Object.freeze({ label: "Merge history", to: "/patients/merges" });

function Fact({ label, children }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm" component="div">
        {children}
      </Text>
    </div>
  );
}

function ReversalForm({ mergeId }) {
  const propose = useProposeReversal(mergeId);
  const keyRef = useRef(newAttemptKey());
  const [reason, setReason] = useState("");
  const [sent, setSent] = useState(false);
  const body = { reason: reason.trim() };
  const valid = proposeReversalRequest.safeParse(body).success;
  if (sent) {
    return (
      <Alert color="green" role="status" title="Reversal proposed">
        A reversal is waiting for approval: a second person must approve it.
      </Alert>
    );
  }
  return (
    <Stack gap="xs">
      <Textarea
        label="Reason for reversing"
        description="Why these two records are not the same person, or why the merge was wrong."
        maxLength={MERGE_REASON_MAX}
        autosize
        minRows={2}
        value={reason}
        onChange={(e) => {
          setReason(e.currentTarget.value);
          keyRef.current = newAttemptKey();
          propose.reset();
        }}
      />
      {propose.error && (
        <Alert color="red" role="alert">
          {mergeRefusalText(propose.error)}
        </Alert>
      )}
      <Group>
        <Button
          disabled={!valid || propose.isPending}
          loading={propose.isPending}
          onClick={() => propose.mutate({ body, idempotencyKey: keyRef.current }, { onSuccess: () => setSent(true) })}
        >
          Propose reversal
        </Button>
      </Group>
    </Stack>
  );
}

export function MergeDetailPage() {
  const { mergeId } = useParams();
  const valid = mergeIdParams.safeParse({ id: mergeId }).success;
  const query = useMerge(mergeId, { enabled: valid });
  const m = query.data;
  const header = <PageHeader title="Merge" parents={[MERGES]} />;
  if (!valid || query.error?.code === PROBLEM.NOT_FOUND) {
    return (
      <Stack maw={900}>
        {header}
        <Alert color="gray" role="status">
          There is no merge at this address.
        </Alert>
      </Stack>
    );
  }
  if (!m) {
    return (
      <Stack maw={900}>
        {header}
        {query.error ? (
          <Alert color="red" role="alert">
            <Group justify="space-between">
              <Text size="sm">{describeError(query.error).message}</Text>
              <Button size="xs" onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        ) : null}
      </Stack>
    );
  }
  const day = (iso) => formatDate(hospitalDate(new Date(iso)));
  return (
    <Stack maw={900}>
      {header}
      <Card withBorder aria-label="Merge">
        <Stack gap="sm">
          <Group gap="xl" align="flex-start">
            <Fact label="Record that stays">
              <RecordLink record={m.survivor} />
            </Fact>
            <Fact label="Record merged into it">
              <RecordLink record={m.merged} />
            </Fact>
            <Fact label="Status">
              <MergeStatusBadge merge={m} />
            </Fact>
          </Group>
          <Group gap="xl" align="flex-start">
            <Fact label="Merged on">{day(m.mergedAt)}</Fact>
            <Fact label="Proposed by">{m.proposedBy.fullName}</Fact>
            <Fact label="Approved by">{m.approvedBy.fullName}</Fact>
          </Group>
          <Fact label="Reason">
            <span style={{ whiteSpace: "pre-wrap" }}>{m.reason}</span>
          </Fact>
          <Fact label="Moved to the record that stays">
            {m.moved.identifiers} identifiers, {m.moved.allergies} allergies, {m.moved.flattened} earlier merged records
            {m.moved.allergyStateChanged ? ". Its allergy status was updated." : "."}
          </Fact>
          {m.warningsAcknowledged.length > 0 && (
            <Fact label="Warnings acknowledged">
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {m.warningsAcknowledged.map((code) => (
                  <li key={code}>{clashText(code)}</li>
                ))}
              </ul>
            </Fact>
          )}
        </Stack>
      </Card>
      {m.reversal && (
        <Card withBorder aria-label="Reversal">
          <Stack gap="xs">
            <Title order={3} size="h4">
              Reversal
            </Title>
            <Text size="sm">
              Reversed on {day(m.reversal.reversedAt)}. Proposed by {m.reversal.proposedBy.fullName}, approved by {m.reversal.approvedBy.fullName}.
            </Text>
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              Reason: {m.reversal.reason}
            </Text>
          </Stack>
        </Card>
      )}
      {m.reversalPending && (
        <Alert color="blue" role="status">
          A reversal is waiting for approval.
        </Alert>
      )}
      {m.canReverse && (
        <Card withBorder aria-label="Reverse this merge">
          <Stack gap="xs">
            <Title order={3} size="h4">
              Reverse this merge
            </Title>
            <ReversalForm mergeId={m.id} />
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
