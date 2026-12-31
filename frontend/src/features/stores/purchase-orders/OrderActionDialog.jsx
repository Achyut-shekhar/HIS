// Cancel or Short-close an order: a reason of at least 3 characters, and the order's version (a stale one is a 409). The request is checked with the
// shared schema. Cancel is for an order nothing has been received against; Short-close says the rest of a part-received order will not come.
import { useState } from "react";
import { Alert, Button, Group, Modal, Stack, Textarea } from "@mantine/core";
import { orderActionRequest } from "@his/shared/contracts/stores";
import { storesRefusalText } from "../words.js";
import { useCancelOrder, useShortCloseOrder } from "./purchase-orders.queries.js";

const WORDS = Object.freeze({
  cancel: { title: "Cancel this order", button: "Cancel the order", intro: "Nothing has been received against it. A cancelled order cannot be received." },
  "short-close": { title: "Short-close this order", button: "Short-close the order", intro: "The rest of the packs will not come. What has been received stays in stock." },
});

export function OrderActionDialog({ action, order, onClose, onDone }) {
  const cancel = useCancelOrder(order.id);
  const shortClose = useShortCloseOrder(order.id);
  const mutation = action === "cancel" ? cancel : shortClose;
  const words = WORDS[action];
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);

  function submit(e) {
    e.preventDefault();
    if (mutation.isPending) return;
    const parsed = orderActionRequest.safeParse({ version: order.version, reason: reason.trim() });
    if (!parsed.success) {
      setError(parsed.error.issues.find((i) => i.path[0] === "reason")?.message ?? "Say why (at least 3 characters)");
      return;
    }
    setError(null);
    mutation.mutate(parsed.data, { onSuccess: () => onDone(action) });
  }
  return (
    <Modal opened onClose={onClose} title={words.title}>
      <form noValidate onSubmit={submit}>
        <Stack>
          <Alert color="gray" role="note">
            {words.intro}
          </Alert>
          <Textarea
            label="Why?"
            name="reason"
            withAsterisk
            autosize
            minRows={2}
            maxLength={200}
            value={reason}
            error={error}
            disabled={mutation.isPending}
            onChange={(e) => {
              setReason(e.currentTarget.value);
              setError(null);
            }}
          />
          {mutation.error && (
            <Alert color="red" role="alert">
              {storesRefusalText(mutation.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={mutation.isPending}>
              Back
            </Button>
            <Button type="submit" color="red" loading={mutation.isPending}>
              {words.button}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
