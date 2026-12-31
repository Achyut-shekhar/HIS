// Reject a medicine order (POST /pharmacy/medication-orders/:id/reject { version, reason }): the pharmacist says why
// (up to 200 characters). The doctor sees "Rejected by pharmacy: <reason>" on the Medicines tab and orders again.
import { useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { PROBLEM } from "@his/shared/problems";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { fieldErrors } from "../../../shared/errors.js";
import { checkReason, REASON_LIMITS } from "../../opd/reason.js";
import { medicationRefusalText } from "../words.js";
import { useRejectOrder } from "./medication.queries.js";

/** row: the order row (null: closed). onClose(): closed, done or not. */
export function RejectOrderDialog({ row, onClose }) {
  const reject = useRejectOrder(row?.order?.id);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);

  function close() {
    if (reject.isPending) return;
    reject.reset();
    setReason("");
    setError(null);
    onClose();
  }

  function confirm() {
    reject.reset();
    const checked = checkReason(reason, "Say why the order is rejected");
    if (checked.error) {
      setError(checked.error);
      return;
    }
    setError(null);
    reject.mutate(
      { version: row.order.version, reason: checked.reason },
      {
        onSuccess: () => {
          reject.reset();
          setReason("");
          onClose();
        },
      },
    );
  }

  const err = reject.error;
  const serverField = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err).reason : undefined;
  return (
    <ConfirmDialog
      opened={Boolean(row)}
      title="Reject this order?"
      confirmLabel="Reject order"
      cancelLabel="Keep the order"
      tone="danger"
      pending={reject.isPending}
      error={err && !serverField ? medicationRefusalText(err) : null}
      onConfirm={confirm}
      onCancel={close}
    >
      <Stack gap="sm">
        <Text size="sm">The doctor will see your reason on the Medicines tab and must order again. Nothing is dispensed for a rejected order.</Text>
        <Textarea
          label="Why is it rejected?"
          name="reason"
          withAsterisk
          autosize
          minRows={2}
          maxLength={REASON_LIMITS.max}
          value={reason}
          error={error ?? serverField}
          disabled={reject.isPending}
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
