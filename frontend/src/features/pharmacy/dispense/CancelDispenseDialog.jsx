// Cancel a prepared dispense (POST /pharmacy/dispenses/:id/cancel { version,
// reason }): the pharmacist says why (the patient did not pay, ...). Stock goes
// back and the charges are reversed. Only while unpaid.
import { useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { PROBLEM } from "@his/shared/problems";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { fieldErrors } from "../../../shared/errors.js";
import { checkReason, REASON_LIMITS } from "../../opd/reason.js";
import { useCancelDispense } from "../pharmacy.queries.js";
import { dispenseActionRefusalText } from "../words.js";

/** dispense: the dispense (null: closed). onClose(): closed, done or not. */
export function CancelDispenseDialog({ dispense, onClose }) {
  const cancel = useCancelDispense(dispense?.id);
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
    const checked = checkReason(reason, "Say why the dispense is cancelled");
    if (checked.error) {
      setError(checked.error);
      return;
    }
    setError(null);
    cancel.mutate(
      { version: dispense.version, reason: checked.reason },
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
      opened={Boolean(dispense)}
      title="Cancel this dispense?"
      confirmLabel="Cancel dispense"
      cancelLabel="Keep the dispense"
      tone="danger"
      pending={cancel.isPending}
      error={err && !serverField ? dispenseActionRefusalText(err) : null}
      onConfirm={confirm}
      onCancel={close}
    >
      <Stack gap="sm">
        <Text size="sm">The medicines go back into stock and the charges are reversed. Do this only if the patient will not pay for them.</Text>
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
