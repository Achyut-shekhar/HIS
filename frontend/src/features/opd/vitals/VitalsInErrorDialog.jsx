// Entered in error (POST /opd/vitals/:id/entered-in-error { reason, version }):
// a set recorded by mistake is never deleted. It stays on the visit, struck
// through, with the reason and the user's name; a new set is then recorded.
import { useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { PROBLEM } from "@his/shared/problems";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { fieldErrors } from "../../../shared/errors.js";
import { formatInstant } from "../../../shared/when.js";
import { checkReason, REASON_LIMITS } from "../reason.js";
import { clinicalRefusalText } from "../words.js";
import { useVitalsInError } from "./vitals.queries.js";

/** `set`: the set to mark (null: closed). onClose(): closed, done or not. onRefused(): the list is out of date. */
export function VitalsInErrorDialog({ visitId, set, onClose, onRefused }) {
  const mark = useVitalsInError(visitId);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);

  function close() {
    if (mark.isPending) return;
    mark.reset();
    setReason("");
    setError(null);
    onClose();
  }

  function confirm() {
    mark.reset();
    const checked = checkReason(reason, "Say why it was entered in error");
    if (checked.error) {
      setError(checked.error);
      return;
    }
    setError(null);
    mark.mutate(
      { vitalsId: set.id, reason: checked.reason, version: set.version },
      {
        onSuccess: () => {
          mark.reset();
          setReason("");
          onClose();
        },
        onError: (err) => {
          if (err.code === PROBLEM.CONFLICT || err.code === PROBLEM.NOT_FOUND || err.code === PROBLEM.INVALID_STATE) onRefused?.();
        },
      },
    );
  }

  const err = mark.error;
  const serverField = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err).reason : undefined;
  return (
    <ConfirmDialog
      opened={set !== null}
      title="Mark these vitals entered in error?"
      confirmLabel="Entered in error"
      cancelLabel="Keep them"
      tone="danger"
      pending={mark.isPending}
      error={err && !serverField ? clinicalRefusalText(err, "vitals") : null}
      onConfirm={confirm}
      onCancel={close}
    >
      <Stack gap="sm">
        <Text size="sm">
          The vitals recorded at {set ? formatInstant(set.recordedAt) : ""} stop counting: the doctor no longer sees them as the latest, and their flags
          no longer show. They are not deleted. Record the right values as a new set.
        </Text>
        <Textarea
          label="Why were they entered in error?"
          name="reason"
          withAsterisk
          autosize
          minRows={2}
          maxLength={REASON_LIMITS.max}
          value={reason}
          error={error ?? serverField}
          disabled={mark.isPending}
          data-autofocus
          onChange={(e) => {
            const { value } = e.currentTarget;
            setReason(value);
            setError(null);
          }}
        />
      </Stack>
    </ConfirmDialog>
  );
}
