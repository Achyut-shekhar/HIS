// The top of the two setup Reviews (the detail of GET /approvals/:id for inpatient.bed_setup and inpatient.money_setup):
// what the request is about, what it does, the proposer's note, and the warnings that explain why approving would now be
// refused (outdated, blocked by the bed's state, already exists). The kind's own old-against-new table goes in children.
import { Alert, Badge, Group, Paper, Stack, Text } from "@mantine/core";
import { SETUP_REFUSAL_TEXT } from "@his/shared/contracts/inpatient-setup";
import { OP_WORDS } from "../setup/PendingBadge.jsx";

/** The detail as the Reviews read it: the request's note and change, and the annotation beside them or under `annotation`. */
export function readSetupDetail(detail) {
  const d = detail ?? {};
  const a = d.annotation && typeof d.annotation === "object" ? d.annotation : d;
  const change = d.change ?? d.payload?.change ?? null;
  return {
    note: d.note ?? d.payload?.note ?? null,
    change,
    subject: a.subject ?? null,
    stale: a.stale === true,
    existsNow: a.existsNow === true,
    blocked: a.blocked ?? null,
    before: a.before ?? null,
    annotation: a,
  };
}

// Each blocked code has its own title and words: a bed in use, a ward with active beds, a service that is no longer a room service.
const BLOCKED_VIEW = Object.freeze({
  BED_NOT_VACANT_FOR_SETUP: {
    title: "Blocked: the bed cannot be changed now",
    text: `${SETUP_REFUSAL_TEXT.BED_NOT_VACANT_FOR_SETUP} The bed is in use now, so approving is refused until it is free. The request stays waiting; reject it, or approve it once the bed is free.`,
  },
  WARD_HAS_ACTIVE_BEDS: {
    title: "Blocked: the ward still has active beds",
    text: "Deactivate every bed of the ward first. The request stays waiting; reject it, or approve it once every bed of the ward is inactive.",
  },
  WARD_NOT_ACTIVE: {
    title: "Blocked: the ward is not active",
    text: `${SETUP_REFUSAL_TEXT.WARD_NOT_ACTIVE}. The request stays waiting; approve it once the ward is active again, or reject it.`,
  },
  SERVICE_NOT_ACCOMMODATION: {
    title: "Blocked: the room service is no longer usable",
    text: "The room service is no longer an active accommodation service; reject this request.",
  },
});
const BLOCKED_OTHER = Object.freeze({ title: "Blocked: approving would now be refused", text: "Something this change depends on has changed. Reject this request with a note." });

export function SetupReviewFrame({ request, review, children }) {
  const decided = request.status !== "PENDING";
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={4}>
          <Group gap="xs">
            <Text size="sm" fw={600}>
              {review.subject?.label ?? "Change"}
            </Text>
            {review.subject?.code && (
              <Text size="xs" c="dimmed">
                {review.subject.code}
              </Text>
            )}
            <Badge variant="light">{OP_WORDS[review.change?.op] ?? "Change"}</Badge>
          </Group>
          {review.note && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Note:
              </Text>{" "}
              {review.note}
            </Text>
          )}
        </Stack>
      </Paper>
      {decided ? (
        <Alert color="gray" role="note" title="This request is decided">
          &quot;Current&quot; is the value as it is now, after the decision. It is not the value before the change.
        </Alert>
      ) : (
        <Text size="xs" c="dimmed">
          &quot;Before&quot; is the value as it is now; changed fields are highlighted.
        </Text>
      )}
      {!decided && review.stale && (
        <Alert color="orange" role="status" title="Outdated: approving would now be refused">
          Another change was approved after this was written. Reject this request with a note; it is written again from the current values.
        </Alert>
      )}
      {!decided && review.existsNow && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          What this creates now exists (its ward code or a bed code is taken). Reject this request with a note.
        </Alert>
      )}
      {!decided && review.blocked && (
        <Alert color="red" role="alert" title={(BLOCKED_VIEW[review.blocked] ?? BLOCKED_OTHER).title}>
          {(BLOCKED_VIEW[review.blocked] ?? BLOCKED_OTHER).text}
        </Alert>
      )}
      {children}
    </Stack>
  );
}
