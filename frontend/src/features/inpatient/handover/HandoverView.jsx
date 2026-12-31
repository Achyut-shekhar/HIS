// A handover read-only (slice 21, Inpatient care 6): its status line, the notes of its patients and, for a handed-over
// one, Accept handover (or the reason the button is missing). Used by the ward's Handover page (current and previous
// shift) and the Handovers page.
import { useState } from "react";
import { Alert, Badge, Button, Group, Stack, Text, Textarea } from "@mantine/core";
import { acceptOpensAt } from "@his/shared/handover-rules";
import { ACCEPT_COMMENT_MAX, SAME_NURSE_TEXT, acceptHandoverRequest } from "@his/shared/contracts/handover-diet";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { formatInstant, formatTime } from "../../../shared/when.js";
import { NoteCard } from "./HandoverNotes.jsx";
import { useAcceptHandover } from "./handover.queries.js";
import { handoverFlagWords, handoverRefusalText, handoverStatusWords, shiftWords } from "./handover-words.js";

const STATUS_COLOR = Object.freeze({ DRAFT: "gray", SUBMITTED: "orange", ACCEPTED: "green", CLOSED: "gray" });

export function StatusBadge({ status }) {
  return (
    <Badge color={STATUS_COLOR[status] ?? "gray"} variant="light" tt="none">
      {handoverStatusWords(status)}
    </Badge>
  );
}

export function FlagBadge({ flag }) {
  if (!flag) return null;
  return (
    <Badge color="red" variant="filled" size="sm" tt="none">
      {handoverFlagWords(flag)}
    </Badge>
  );
}

function AcceptDialog({ handover, onClose }) {
  const accept = useAcceptHandover(handover.id);
  const [comment, setComment] = useState("");
  const [problem, setProblem] = useState(null);
  function confirm() {
    accept.reset();
    const parsed = acceptHandoverRequest.safeParse({ version: handover.version, comment });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Check the comment");
      return;
    }
    setProblem(null);
    accept.mutate({ body: parsed.data }, { onSuccess: () => onClose() });
  }
  return (
    <ConfirmDialog
      opened
      title="Accept this handover?"
      confirmLabel="Accept handover"
      pending={accept.isPending}
      error={accept.isError ? handoverRefusalText(accept.error) : null}
      onConfirm={confirm}
      onCancel={() => {
        if (!accept.isPending) onClose();
      }}
    >
      <Stack gap="xs">
        <Text size="sm">Accepting says you have read the notes and take over these patients.</Text>
        <Textarea label="Comment (optional)" value={comment} onChange={(e) => setComment(e.currentTarget.value)} maxLength={ACCEPT_COMMENT_MAX} autosize minRows={2} error={problem} />
      </Stack>
    </ConfirmDialog>
  );
}

/**
 * waiting: this is the handover the server names in data.waiting (default true for views that never offer Accept). showNotes: false when the notes are
 * shown as editors instead.
 * handover: a Handover (see the contract header). youCan: the page's youCan (accept, acceptRefusal, addendum). Accept is offered on a
 * SUBMITTED handover; the writer sees the reason it is missing instead.
 */
export function HandoverView({ handover, youCan = {}, title, waiting = true, showNotes = true }) {
  const [accepting, setAccepting] = useState(false);
  // Accept is offered only on the handover the server names as waiting (the page passes waiting={false} for any other).
  const submitted = handover.status === "SUBMITTED" && waiting;
  const addendumOpen = handover.status !== "DRAFT" && (!handover.addendaOpenUntil || Date.now() <= Date.parse(handover.addendaOpenUntil));
  return (
    <Stack gap="sm" aria-label={title ?? "Handover"}>
      <Group gap="sm">
        <Text fw={600}>{title ?? shiftWords(handover)}</Text>
        <StatusBadge status={handover.status} />
        <FlagBadge flag={handover.flag} />
      </Group>
      <Text size="xs" c="dimmed">
        {handover.submittedBy ? `Handed over by ${handover.submittedBy.fullName}, ${formatInstant(handover.submittedAt)}. ` : ""}
        {handover.acceptedBy ? `Accepted by ${handover.acceptedBy.fullName}, ${formatInstant(handover.acceptedAt)}. ` : ""}
        {handover.status === "CLOSED" ? `Closed${handover.closedBy ? ` by ${handover.closedBy.fullName}` : ""}, ${formatInstant(handover.closedAt)}: ${handover.closeReason ?? ""}` : ""}
      </Text>
      {handover.acceptComment && (
        <Text size="sm">
          <Text span fw={600}>
            Comment on accepting:
          </Text>{" "}
          {handover.acceptComment}
        </Text>
      )}
      {submitted && youCan.accept && (
        <Group>
          <Button onClick={() => setAccepting(true)}>Accept handover</Button>
        </Group>
      )}
      {submitted && !youCan.accept && !youCan.acceptRefusal && youCan.write && Date.now() < Date.parse(acceptOpensAt({ date: handover.date, shift: handover.shift })) && (
        <Text size="sm" c="dimmed" role="status">
          You can accept from {formatTime(acceptOpensAt({ date: handover.date, shift: handover.shift }))}.
        </Text>
      )}
      {submitted && !youCan.accept && youCan.acceptRefusal && (
        <Alert color="gray" role="status">
          {SAME_NURSE_TEXT}
        </Alert>
      )}
      {!showNotes ? null : handover.notes.length === 0 ? (
        <Text size="sm" c="dimmed">
          No patient was in a bed of this ward, so there are no notes.
        </Text>
      ) : (
        handover.notes.map((n) => <NoteCard key={n.id} note={n} canAddendum={Boolean(youCan.addendum) && addendumOpen} />)
      )}
      {accepting && <AcceptDialog handover={handover} onClose={() => setAccepting(false)} />}
    </Stack>
  );
}
