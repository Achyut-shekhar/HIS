// Close as not seen (front office, POST /opd/visits/:id/not-seen { version,
// reason }): an earlier day's visit whose patient was never seen (fee due, or
// waiting). The reason is required (3 to 200 characters) and recorded with the
// user's name. An unpaid fee is cancelled; a paid fee is refunded in the
// refund step, not here, and the dialog says so.
import { useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { PROBLEM } from "@his/shared/problems";
import { fieldErrors } from "../../../shared/errors.js";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { formatDay } from "../../../shared/when.js";
import { useCloseNotSeen } from "../opd.queries.js";
import { visitRefusalText } from "../words.js";

const REASON_MIN = 3;
const REASON_MAX = 200; // as the server's notSeenRequest

/**
 * visit: { id, version, serviceDate, patient, doctor, feePaid } (a left-open row or a visit view).
 * opened; onClose(): closed, done or not; onRefused(): the visit moved on, so the list is read again.
 */
export function CloseNotSeenDialog({ visit, opened, onClose, onRefused }) {
  const close = useCloseNotSeen(visit.id);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const feePaid = visit.feePaid === true || visit.fee?.status === "PAID";

  function dismiss() {
    if (close.isPending) return;
    close.reset();
    setReason("");
    setError(null);
    onClose();
  }

  function confirm() {
    close.reset();
    const text = reason.trim();
    if (text.length < REASON_MIN) {
      setError("Say why the visit is closed as not seen");
      return;
    }
    setError(null);
    close.mutate(
      { reason: text, version: visit.version },
      {
        onSuccess: () => {
          close.reset();
          setReason("");
          onClose();
        },
        onError: (err) => {
          if (err.code === PROBLEM.CONFLICT || err.code === PROBLEM.INVALID_STATE) onRefused?.();
        },
      },
    );
  }

  const err = close.error;
  const serverField = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err).reason : undefined;
  const failure = err && !serverField ? visitRefusalText(err) : null;
  return (
    <ConfirmDialog
      opened={opened}
      title="Close this visit as not seen?"
      confirmLabel="Close as not seen"
      cancelLabel="Keep it open"
      tone="danger"
      pending={close.isPending}
      error={failure}
      onConfirm={confirm}
      onCancel={dismiss}
    >
      <Stack gap="sm">
        <Text size="sm">
          {`${visit.patient?.fullName ?? "The patient"} was not seen by ${visit.doctor?.fullName} on ${formatDay(visit.serviceDate)}. The visit is closed and cannot be reopened; the patient starts a new visit if they come again.`}
        </Text>
        <Text size="sm">
          {feePaid
            ? "The consultation fee was paid. It is not refunded now: the refund is done in the refund step."
            : "The consultation fee was not paid; it is cancelled with the visit."}
        </Text>
        <Textarea
          label="Why is it closed as not seen?"
          name="reason"
          withAsterisk
          autosize
          minRows={2}
          maxLength={REASON_MAX}
          value={reason}
          error={error ?? serverField}
          disabled={close.isPending}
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
