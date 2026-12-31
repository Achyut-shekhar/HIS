// One approval request (GET /approvals/:id): the header, then the kind's own
// Review (from the app's kind list), then the decisions the user may take.
//
// - Approve sends the payload hash of the request as this page loaded it;
//   the page does not read the request again on its own (Reload does).
// - Reject needs a note; Approve and Withdraw take an optional one.
// - A refusal is shown in words (decision-state.js), with the lines it names,
//   and focus moves to it. Nothing is retried on its own: the user reloads,
//   or rejects a request that can no longer be approved. The one exception
//   is reauth_required (a kind that needs a fresh password, such as
//   privileged access): the re-authentication dialog asks, and the decision
//   is sent exactly once more.
// - A kind's Result (such as the one-time password of an approved password
//   reset) is shown from the decision's result, which lives only in the
//   mutation (gcTime 0) and is reset on its Done; every other result is
//   dropped at once.
//
// Keys: Ctrl+Enter in the note confirms; Esc cancels the decision.
import { Suspense, useEffect, useReducer, useRef, useState } from "react";
import { Alert, Button, Card, Center, Code, Group, List, Loader, Paper, Stack, Text, Textarea } from "@mantine/core";
import { getHotkeyHandler } from "@mantine/hooks";
import { useParams } from "react-router";
import { approvalIdParams } from "@his/shared/contracts/approvals";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useApproval, useDecision } from "./approvals.queries.js";
import { APPROVALS_INBOX, MY_REQUESTS } from "./crumbs.js";
import { availableDecisions, DECISION, decisionOutcome, decisionReducer, decisionRequest, initDecision } from "./decision-state.js";
import { useApprovalKinds } from "./kinds.jsx";
import { BlockedBadge, StatusBadge } from "./RequestStatus.jsx";

const START = Object.freeze({ [DECISION.APPROVE]: "Approve", [DECISION.REJECT]: "Reject", [DECISION.WITHDRAW]: "Withdraw request" });
const CONFIRM = Object.freeze({ [DECISION.APPROVE]: "Confirm approval", [DECISION.REJECT]: "Confirm rejection", [DECISION.WITHDRAW]: "Confirm withdrawal" });
const NOTE_LABEL = Object.freeze({
  [DECISION.APPROVE]: "Note (optional)",
  [DECISION.REJECT]: "Why are you rejecting it? (the requester sees this)",
  [DECISION.WITHDRAW]: "Note (optional)",
});
const DONE = Object.freeze({ [DECISION.APPROVE]: "Approved.", [DECISION.REJECT]: "Rejected.", [DECISION.WITHDRAW]: "Withdrawn." });
const COLOR = Object.freeze({ [DECISION.APPROVE]: "green", [DECISION.REJECT]: "red", [DECISION.WITHDRAW]: "gray" });

/** Whether `kind` has something to show for an approval's `result` (its Result and showsResult say so). */
function showsResult(kind, result) {
  return Boolean(kind?.Result && result && kind.showsResult?.(result));
}

function LoadState({ query, valid }) {
  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Alert color="gray" role="status" maw={520}>
        There is no request at this address.
      </Alert>
    );
  }
  if (query.error?.code === PROBLEM.FORBIDDEN) {
    return (
      <Alert color="gray" role="status" maw={520}>
        You may not open this request.
      </Alert>
    );
  }
  if (query.error) {
    const { message, reference } = describeError(query.error);
    return (
      <Alert color="red" role="alert" maw={520}>
        <Stack gap="xs">
          <Text size="sm">{message}</Text>
          {reference && <Text size="xs">Reference for IT: {reference}</Text>}
          <Group>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Stack>
      </Alert>
    );
  }
  return (
    <Center mt="xl">
      <Loader />
    </Center>
  );
}

function Header({ request }) {
  return (
    <Card withBorder>
      <Stack gap={4}>
        <Group gap={4}>
          <StatusBadge status={request.status} />
          <BlockedBadge blockedBy={request.blockedBy} />
        </Group>
        <Text>{request.summary}</Text>
        <Text size="sm" c="dimmed">
          Requested by {request.requestedBy?.displayName ?? "an unknown user"}
          {request.mine ? " (you)" : ""}, {formatInstant(request.requestedAt)}
        </Text>
        {request.decidedAt && (
          <Text size="sm">
            {request.status === "WITHDRAWN" ? "Withdrawn" : "Decided"} by {request.decidedBy?.displayName ?? "an unknown user"}, {formatInstant(request.decidedAt)}
            {request.decisionNote ? `: ${request.decisionNote}` : ""}
          </Text>
        )}
      </Stack>
    </Card>
  );
}

export function ApprovalPage() {
  const { approvalId } = useParams();
  const valid = approvalIdParams.safeParse({ id: approvalId }).success;
  const kinds = useApprovalKinds();
  const query = useApproval(approvalId, { enabled: valid });
  const request = query.data;
  const kind = request ? (kinds[request.kind] ?? null) : null;
  const decision = useDecision(approvalId, { alsoInvalidate: kind?.affectedKeys ?? [] });
  const [state, dispatch] = useReducer(decisionReducer, undefined, initDecision);
  const [noteError, setNoteError] = useState(null);
  const [done, setDone] = useState(null);
  const noteRef = useRef(null);
  const outcomeRef = useRef(null);
  // Focus moves to a refusal once the send has ended (the buttons are
  // disabled while it is pending, so the mutation's callback is too early).
  const focusOutcome = useRef(false);

  useEffect(() => {
    if (decision.isPending || !focusOutcome.current) return;
    focusOutcome.current = false;
    outcomeRef.current?.focus();
  });
  useEffect(() => {
    if (state.mode) noteRef.current?.focus();
  }, [state.mode]);

  if (!valid || !request) {
    return (
      <Stack maw={1100}>
        <PageHeader title="Request" />
        <LoadState query={query} valid={valid} />
      </Stack>
    );
  }

  const actions = availableDecisions(request);
  const error = decision.error;
  const outcome = error ? decisionOutcome(error, { lineCodeWords: kind?.lineCodeWords, outcomeWords: kind?.outcomeWords }) : null;
  const other = error && !outcome ? describeError(error) : null;

  function open(mode) {
    setDone(null);
    setNoteError(null);
    dispatch({ type: "open", mode });
  }

  function confirm() {
    if (decision.isPending || !state.mode) return;
    const req = decisionRequest(state.mode, state.note, request);
    if (!req.ok) {
      setNoteError(req.message);
      noteRef.current?.focus();
      return;
    }
    setNoteError(null);
    const mode = state.mode;
    decision.mutate(
      { action: mode, body: req.body },
      {
        onSuccess: (data) => {
          dispatch({ type: "cancel" });
          setDone(mode);
          // Keep the result only while a kind's Result (such as a one-time password) shows it.
          if (!(mode === DECISION.APPROVE && showsResult(kind, data?.result))) decision.reset();
        },
        onError: () => {
          focusOutcome.current = true;
        },
      },
    );
  }

  function reload() {
    decision.reset();
    dispatch({ type: "cancel" });
    setDone(null);
    query.refetch();
  }

  const noteKeys = getHotkeyHandler([
    ["ctrl+Enter", confirm],
    ["Escape", () => dispatch({ type: "cancel" })],
  ]);
  const Review = kind?.Review ?? null;
  const Result = showsResult(kind, decision.data?.result) ? kind.Result : null;

  return (
    <Stack maw={1100}>
      <PageHeader title={request.title} parents={[request.mine ? MY_REQUESTS : APPROVALS_INBOX]} current="Request" />
      <Header request={request} />

      {done && (
        <Alert color="green" role="status">
          {DONE[done]}
        </Alert>
      )}

      {outcome && (
        <Alert color="orange" role="alert" title="Not done" ref={outcomeRef} tabIndex={-1}>
          <Stack gap="xs">
            <Text size="sm">{outcome.message}</Text>
            {outcome.lines.length > 0 && (
              <List size="sm">
                {outcome.lines.map((l) => (
                  <List.Item key={`${l.line}-${l.text}`}>
                    Line {l.line}: {l.text}
                  </List.Item>
                ))}
              </List>
            )}
            <Group>
              <Button size="xs" variant="default" onClick={reload}>
                Reload the request
              </Button>
              {outcome.offerReject && actions.includes(DECISION.REJECT) && state.mode !== DECISION.REJECT && (
                <Button size="xs" color="red" onClick={() => open(DECISION.REJECT)}>
                  Reject with a note
                </Button>
              )}
            </Group>
          </Stack>
        </Alert>
      )}
      {other && (
        <Alert color="red" role="alert" ref={outcomeRef} tabIndex={-1}>
          {other.message}
          {other.reference && (
            <Text size="xs" mt={4}>
              Reference for IT: <Code>{other.reference}</Code>
            </Text>
          )}
        </Alert>
      )}

      {actions.length > 0 && !state.mode && (
        <Group>
          {actions.map((mode) => (
            <Button key={mode} color={COLOR[mode]} variant={mode === DECISION.APPROVE ? "filled" : "light"} onClick={() => open(mode)}>
              {START[mode]}
            </Button>
          ))}
        </Group>
      )}

      {state.mode && (
        <Paper withBorder p="md">
          <form
            noValidate
            aria-label={START[state.mode]}
            onSubmit={(e) => {
              e.preventDefault();
              confirm();
            }}
          >
            <Stack gap="sm">
              <Textarea
                ref={noteRef}
                name="note"
                label={NOTE_LABEL[state.mode]}
                autosize
                minRows={2}
                maxLength={500}
                value={state.note}
                error={noteError}
                onKeyDown={noteKeys}
                onChange={(e) => {
                  const { value } = e.currentTarget;
                  dispatch({ type: "note", note: value });
                  setNoteError(null);
                }}
              />
              <Group>
                <Button type="submit" color={COLOR[state.mode]} loading={decision.isPending}>
                  {CONFIRM[state.mode]}
                </Button>
                <Button variant="default" disabled={decision.isPending} onClick={() => dispatch({ type: "cancel" })}>
                  Cancel
                </Button>
                <Text size="xs" c="dimmed">
                  Ctrl+Enter: confirm. Esc: cancel.
                </Text>
              </Group>
            </Stack>
          </form>
        </Paper>
      )}

      {Review ? (
        <Suspense
          fallback={
            <Center>
              <Loader />
            </Center>
          }
        >
          <Review request={request} detail={request.detail} />
        </Suspense>
      ) : (
        <Alert color="gray" role="status">
          This kind of request cannot be shown on this screen.
        </Alert>
      )}
      {Result && (
        <Suspense fallback={null}>
          <Result result={decision.data.result} detail={request.detail} onDone={() => decision.reset()} />
        </Suspense>
      )}
    </Stack>
  );
}
