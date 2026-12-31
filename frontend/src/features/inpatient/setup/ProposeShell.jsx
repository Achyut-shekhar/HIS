// The frame of every setup proposal dialog: the fields (children), an optional note for the approver, and the send
// button. The body is built by the dialog and checked against the shared schema before anything is sent; the dialog
// stays open with the words when the server refuses. One Idempotency-Key per attempt; another body is another attempt.
import { useEffect, useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { useAttemptKey } from "../attempt.js";
import { setupRefusalText } from "../words.js";

const NOTE_MAX = 300;

/**
 * schema: the shared request schema. change: the change as the dialog has it (or null while a field is not filled).
 * mutation: useProposeBedChange() or useProposeMoneyChange(). onDone(answer): the proposal was sent.
 */
export function ProposeShell({ opened, title, intro, confirmLabel = "Send for approval", schema, change, formProblem = null, mutation, onClose, onDone, children }) {
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState(null);
  const attempt = useAttemptKey();
  const { reset } = mutation;
  useEffect(() => {
    if (!opened) {
      setNote("");
      setProblem(null);
      reset();
    }
  }, [opened, reset]);
  function send() {
    if (mutation.isPending) return;
    if (formProblem || !change) {
      setProblem(formProblem ?? "Fill in the form");
      return;
    }
    const trimmed = note.trim();
    const body = trimmed ? { note: trimmed, change } : { change };
    const read = schema.safeParse(body);
    if (!read.success) {
      setProblem(read.error.issues[0]?.message ?? "Check the form");
      return;
    }
    setProblem(null);
    mutation.mutate({ body: read.data, idempotencyKey: attempt.keyFor(read.data) }, { onSuccess: (answer) => { attempt.renew(); onDone?.(answer); } });
  }
  const shown = problem ?? (mutation.error ? setupRefusalText(mutation.error) : null);
  return (
    <ConfirmDialog opened={opened} title={title} confirmLabel={confirmLabel} pending={mutation.isPending} error={shown} onConfirm={send} onCancel={onClose}>
      <Stack gap="sm">
        {intro && <Text size="sm">{intro}</Text>}
        {children}
        <Textarea label="Note for the approver (optional)" minRows={2} autosize maxLength={NOTE_MAX} value={note} disabled={mutation.isPending} onChange={(e) => setNote(e.currentTarget.value)} />
      </Stack>
    </ConfirmDialog>
  );
}
