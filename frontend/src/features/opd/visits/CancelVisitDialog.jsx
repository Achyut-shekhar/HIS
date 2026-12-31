// Cancel a visit (front office, POST /opd/visits/:id/cancel { reason,
// version }): one with the fee due, or one waiting for the doctor with no fee
// paid (a panel visit booked to the wrong doctor, say). Not once a receipt
// exists (that needs a refund, not built yet) nor once the doctor has called
// the patient in: the server answers 409 invalid_state. The reason is
// required and recorded with the user's name.
import { useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { cancelVisitRequest } from "@his/shared/contracts/opd";
import { PROBLEM } from "@his/shared/problems";
import { fieldErrors } from "../../../shared/errors.js";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { useCancelVisit } from "../opd.queries.js";
import { visitRefusalText } from "../words.js";

const CANCEL_REASON_MAX = 200; // as cancelVisitRequest

/** opened: whether it shows; onClose(): closed, done or not. The visit is read again on a refusal that means it moved on. */
export function CancelVisitDialog({ visit, opened, onClose, onRefused }) {
  const cancel = useCancelVisit(visit.id);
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
    const parsed = cancelVisitRequest.safeParse({ reason, version: visit.version });
    if (!parsed.success) {
      setError(parsed.error.issues.find((i) => i.path[0] === "reason")?.message ?? "Reload the visit, then try again");
      return;
    }
    setError(null);
    cancel.mutate(
      parsed.data,
      {
        onSuccess: () => {
          cancel.reset();
          setReason("");
          onClose();
        },
        onError: (err) => {
          if (err.code === PROBLEM.CONFLICT || err.code === PROBLEM.INVALID_STATE || err.code === PROBLEM.ALREADY_PAID) onRefused?.();
        },
      },
    );
  }

  const err = cancel.error;
  const serverField = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err).reason : undefined;
  const failure = err && !serverField ? visitRefusalText(err) : null;
  return (
    <ConfirmDialog
      opened={opened}
      title="Cancel this visit?"
      confirmLabel="Cancel visit"
      cancelLabel="Keep the visit"
      tone="danger"
      pending={cancel.isPending}
      error={failure}
      onConfirm={confirm}
      onCancel={close}
    >
      <Stack gap="sm">
        <Text size="sm">
          {visit.token
            ? `The visit to ${visit.doctor?.fullName} is cancelled and token ${visit.token.no} leaves the doctor's queue.`
            : `The visit to ${visit.doctor?.fullName} is cancelled and no fee is taken.`}{" "}
          The patient can be given a new visit later.
        </Text>
        <Textarea
          label="Why is it cancelled?"
          name="reason"
          withAsterisk
          autosize
          minRows={2}
          maxLength={CANCEL_REASON_MAX}
          value={reason}
          error={error ?? serverField}
          disabled={cancel.isPending}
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
