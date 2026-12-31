// Cancel a signed prescription (POST /opd/prescriptions/:id/cancel { reason,
// version }): the doctor says why, then writes a new one if the drugs change.
import { useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { PROBLEM } from "@his/shared/problems";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { fieldErrors } from "../../../shared/errors.js";
import { checkReason, REASON_LIMITS } from "../reason.js";
import { prescriptionRefusalText } from "../words.js";
import { useCancelPrescription } from "./prescriptions.queries.js";

/** prescription: the prescription (null: closed). onClose(): closed, done or not. */
export function CancelPrescriptionDialog({ visitId, prescription, onClose }) {
  const cancel = useCancelPrescription(visitId);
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
    const checked = checkReason(reason, "Say why the prescription is cancelled");
    if (checked.error) {
      setError(checked.error);
      return;
    }
    setError(null);
    cancel.mutate(
      { id: prescription.id, reason: checked.reason, version: prescription.version },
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
      opened={Boolean(prescription)}
      title="Cancel this prescription?"
      confirmLabel="Cancel prescription"
      cancelLabel="Keep the prescription"
      tone="danger"
      pending={cancel.isPending}
      error={err && !serverField ? prescriptionRefusalText(err) : null}
      onConfirm={confirm}
      onCancel={close}
    >
      <Stack gap="sm">
        <Text size="sm">A cancelled prescription cannot be printed or used again. Write a new prescription if the drugs change.</Text>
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
