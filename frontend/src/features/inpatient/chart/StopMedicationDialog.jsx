// "Stop" an inpatient medicine order with a reason (slice 20): doses after the stop time are no longer due, and an order
// still waiting for the pharmacy never reaches it. Carries the order's version: a stale one is a 409 and is read again.
import { useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { MED_REASON_MAX, stopMedicationOrderRequest } from "@his/shared/contracts/medication";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { drugTitle } from "../../opd/index.js";
import { medicationRefusalText } from "../words.js";
import { useStopMedicationOrder } from "./medication.queries.js";

export function StopMedicationDialog({ order, onClose }) {
  const stop = useStopMedicationOrder(order.id);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);

  function confirm() {
    stop.reset();
    const parsed = stopMedicationOrderRequest.safeParse({ version: order.version, reason: reason.trim() });
    if (!parsed.success) {
      setProblem("Say why the order is stopped (at least 3 characters)");
      return;
    }
    setProblem(null);
    stop.mutate(parsed.data, { onSuccess: onClose });
  }

  return (
    <ConfirmDialog
      opened
      title="Stop this order?"
      confirmLabel="Stop order"
      cancelLabel="Keep the order"
      tone="danger"
      pending={stop.isPending}
      error={stop.isError ? medicationRefusalText(stop.error) : null}
      onConfirm={confirm}
      onCancel={() => {
        if (!stop.isPending) onClose();
      }}
    >
      <Stack gap="sm">
        <Text size="sm">{drugTitle(order.item)} is stopped from now. Doses after this are no longer due. A stopped order cannot be started again: order it again if it is needed.</Text>
        <Textarea
          label="Why is it stopped?"
          withAsterisk
          autosize
          minRows={2}
          maxLength={MED_REASON_MAX}
          value={reason}
          error={problem}
          disabled={stop.isPending}
          data-autofocus
          onChange={(e) => {
            setReason(e.currentTarget.value);
            setProblem(null);
          }}
        />
      </Stack>
    </ConfirmDialog>
  );
}
