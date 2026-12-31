// The top of every masters Review (an approval's detail): what the request is about, what it does, the
// proposer's note, and the two warnings that explain why approving would now be refused (a newer version was
// approved since it was written; the thing it creates now exists). The kind's own tables go in `children`.
import { Alert, Badge, Group, Paper, Stack, Text } from "@mantine/core";
import { opWords } from "./words.js";

export function ReviewFrame({ request, review, children }) {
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
            <Badge variant="light">{opWords(review.op)}</Badge>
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
        <Alert color="orange" role="status" title="Approving would now be refused">
          A newer version was approved after this was written, so approving is refused. Reject this request with a note; the proposer writes it again from the current version.
        </Alert>
      )}
      {!decided && review.existsNow && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          What this creates now exists (its service has a setup, or its code or name is taken). Reject this request with a note.
        </Alert>
      )}
      {children}
    </Stack>
  );
}
