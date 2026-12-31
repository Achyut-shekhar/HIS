// A confirmation that asks for a reason (cancel, void, undo, reprint, block, cancel transfer, waiver): the reason is
// required (3 characters at least), is sent as typed (trimmed), and the dialog stays open with the server's words
// when the action is refused.
import { useEffect, useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { REASON_MAX, WRITE_REASON_MIN } from "../words.js";

export function ReasonDialog({ opened, title, description, label = "Why?", placeholder, confirmLabel, cancelLabel = "Cancel", tone = "normal", pending = false, error = null, max = REASON_MAX, onConfirm, onCancel }) {
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);
  useEffect(() => {
    if (!opened) {
      setReason("");
      setProblem(null);
    }
  }, [opened]);
  function confirm() {
    const trimmed = reason.trim();
    if (trimmed.length < WRITE_REASON_MIN) {
      setProblem("Say why (at least 3 characters)");
      return;
    }
    setProblem(null);
    onConfirm(trimmed);
  }
  function cancel() {
    setProblem(null);
    setReason("");
    onCancel();
  }
  return (
    <ConfirmDialog opened={opened} title={title} confirmLabel={confirmLabel} cancelLabel={cancelLabel} tone={tone} pending={pending} error={error} onConfirm={confirm} onCancel={cancel}>
      <Stack gap="sm">
        {description && <Text size="sm">{description}</Text>}
        <Textarea
          label={label}
          placeholder={placeholder}
          withAsterisk
          minRows={2}
          autosize
          maxLength={max}
          value={reason}
          error={problem}
          disabled={pending}
          onChange={(e) => {
            setReason(e.currentTarget.value);
            if (problem) setProblem(null);
          }}
        />
      </Stack>
    </ConfirmDialog>
  );
}
