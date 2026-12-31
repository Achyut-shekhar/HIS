// Small pieces the alert screens share (slice 34, alerts builder): the loading and refusal line of a read, Show more, the status, severity and Overdue badges, the
// acknowledge dialog and the paging helper. Plain text only: a title or a name is shown on the screen, never put in an address or a key.
import { useState } from "react";
import { Alert, Badge, Button, Center, Group, Loader, Modal, Stack, Text, Textarea, Title } from "@mantine/core";
import { acknowledgeRequest } from "@his/shared/contracts/alerts";
import { Outlet } from "react-router";
import { useAttemptKey } from "../inpatient/attempt.js";
import { useAuth } from "../platform/auth/index.js";
import { useAcknowledge } from "./alerts.queries.js";
import { alertRefusalText, alertSeverityWords, alertStatusWords } from "./words.js";

export function QueryState({ query, what }) {
  if (query.isPending && query.fetchStatus !== "idle") {
    return (
      <Center py="md" role="status" aria-label={`Loading ${what}`}>
        <Loader size="sm" />
      </Center>
    );
  }
  if (query.isError) {
    return (
      <Alert color="red" role="alert">
        {alertRefusalText(query.error)}
      </Alert>
    );
  }
  return null;
}

export function ShowMore({ query }) {
  if (!query.hasNextPage) return null;
  return (
    <Group>
      <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
        Show more
      </Button>
    </Group>
  );
}

/** Every row of every page loaded so far. */
export const rowsOf = (query) => query.data?.pages.flatMap((p) => p.rows) ?? [];

const STATUS_COLOR = { OPEN: "blue", ACKNOWLEDGED: "green", SETTLED: "gray", CANCELLED: "gray" };
const SEVERITY_COLOR = { CRITICAL: "red", HIGH: "orange", NORMAL: "blue" };
export const StatusBadge = ({ status }) => (
  <Badge color={STATUS_COLOR[status] ?? "gray"} variant="light">
    {alertStatusWords(status)}
  </Badge>
);
export const SeverityBadge = ({ severity }) => (
  <Badge color={SEVERITY_COLOR[severity] ?? "gray"} variant="light">
    {alertSeverityWords(severity)}
  </Badge>
);
export const OverdueBadge = ({ overdue }) =>
  overdue ? (
    <Badge color="red" variant="filled">
      Overdue
    </Badge>
  ) : null;

/** The acknowledge dialog: an optional note (3 to 500 characters when given). alert: a row or a detail. onClose(); onDone(). */
export function AcknowledgeDialog({ alert, onClose, onDone }) {
  const ack = useAcknowledge();
  const attempt = useAttemptKey();
  const [note, setNote] = useState("");
  const [error, setError] = useState(null);
  function submit() {
    if (ack.isPending) return;
    const parsed = acknowledgeRequest.safeParse({ note: note.trim() === "" ? null : note.trim() });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    ack.mutate({ id: alert.id, body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => (onDone ?? onClose)() });
  }
  return (
    <Modal
      opened
      centered
      onClose={() => !ack.isPending && onClose()}
      title={
        <Title order={4} component="span">
          Acknowledge alert
        </Title>
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">{alert.title}</Text>
          <Text size="xs" c="dimmed">
            Acknowledging tells the system you have seen it and stops it going to the next level. It does not close the lab, radiology or incident record.
          </Text>
          <Textarea
            label="Note"
            description="Optional: what you did or will do"
            name="note"
            autosize
            minRows={2}
            data-autofocus
            value={note}
            error={error}
            disabled={ack.isPending}
            onChange={(e) => {
              setNote(e.currentTarget.value);
              setError(null);
              ack.reset();
            }}
          />
          {ack.error && (
            <Alert color="red" role="alert">
              {alertRefusalText(ack.error)}
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={ack.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={ack.isPending}>
              Acknowledge
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

/** Route guard: renders the child routes when the login holds any one of `codes`, else says there is no access. */
export function RequireAnyPermission({ codes }) {
  const { can } = useAuth();
  if (!codes.some((code) => can(code, { hospitalWide: true }))) {
    return (
      <Center mt="xl">
        <Alert color="gray" role="status" maw={480}>
          You do not have access to this screen. Ask IT if you need it.
        </Alert>
      </Center>
    );
  }
  return <Outlet />;
}
