// Cancel a dispense line (POST /pharmacy/ward-dispense-lines/:id/cancel { reason }): only while no dose was charted from it.
// The stock comes back and the charge is reversed.
import { useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { PROBLEM } from "@his/shared/problems";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { fieldErrors } from "../../../shared/errors.js";
import { checkReason, REASON_LIMITS } from "../../opd/reason.js";
import { medicationRefusalText } from "../words.js";
import { useCancelLine } from "./medication.queries.js";

/** line: the dispense line (null: closed). */
export function CancelLineDialog({ line, admissionId, onClose }) {
  const cancel = useCancelLine(line?.id, admissionId);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);

  function close() {
    if (cancel.isPending) return;
    cancel.reset();
    setReason("");
    setError(null);
    onClose();
  }

  function confirm() {
    cancel.reset();
    const checked = checkReason(reason, "Say why the line is cancelled");
    if (checked.error) {
      setError(checked.error);
      return;
    }
    setError(null);
    cancel.mutate(
      { reason: checked.reason },
      {
        onSuccess: () => {
          cancel.reset();
          setReason("");
          onClose();
        },
      },
    );
  }

  const err = cancel.error;
  const serverField = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err).reason : undefined;
  return (
    <ConfirmDialog
      opened={Boolean(line)}
      title="Cancel this line?"
      confirmLabel="Cancel line"
      cancelLabel="Keep the line"
      tone="danger"
      pending={cancel.isPending}
      error={err && !serverField ? medicationRefusalText(err) : null}
      onConfirm={confirm}
      onCancel={close}
    >
      <Stack gap="sm">
        <Text size="sm">The medicines go back into stock and the charge is reversed. The label can no longer be used. This is only possible while no dose has been charted from it.</Text>
        <Textarea
          label="Why is it cancelled?"
          name="reason"
          withAsterisk
          autosize
          minRows={2}
          maxLength={REASON_LIMITS.max}
          value={reason}
          error={error ?? serverField}
          disabled={cancel.isPending}
          data-autofocus
          onChange={(e) => {
            setReason(e.currentTarget.value);
            setError(null);
          }}
        />
      </Stack>
    </ConfirmDialog>
  );
}
