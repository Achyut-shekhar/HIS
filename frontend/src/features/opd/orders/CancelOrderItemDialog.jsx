// Cancel one unpaid order item (POST /opd/order-items/:id/cancel { reason,
// version }): the doctor says why; the item's charge is reversed. A paid item
// cannot be cancelled here (409 order_paid: a refund comes later).
import { useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { PROBLEM } from "@his/shared/problems";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { fieldErrors } from "../../../shared/errors.js";
import { checkReason, REASON_LIMITS } from "../reason.js";
import { orderRefusalText } from "../words.js";
import { useCancelOrderItem } from "./orders.queries.js";

/** item: the order item (null: closed). onClose(): closed, done or not. */
export function CancelOrderItemDialog({ visitId, item, onClose }) {
  const cancel = useCancelOrderItem(visitId);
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
    const checked = checkReason(reason, "Say why the order is cancelled");
    if (checked.error) {
      setError(checked.error);
      return;
    }
    setError(null);
    cancel.mutate(
      { itemId: item.id, reason: checked.reason, version: item.version },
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
      opened={Boolean(item)}
      title="Cancel this order?"
      confirmLabel="Cancel order"
      cancelLabel="Keep the order"
      tone="danger"
      pending={cancel.isPending}
      error={err && !serverField ? orderRefusalText(err) : null}
      onConfirm={confirm}
      onCancel={close}
    >
      <Stack gap="sm">
        <Text size="sm">{item?.service.name} is cancelled and its charge is reversed. Only an unpaid order can be cancelled.</Text>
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
