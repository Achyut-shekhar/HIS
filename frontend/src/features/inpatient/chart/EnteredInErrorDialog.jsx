// "Mark as entered in error" (W4, W7, W8): the row stays, struck through, and stops counting. A reason is required.
// `kind` is observation, fluid or risk; `row` carries the id and version the server gave.
import { useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { enteredInErrorRequest, ERROR_REASON_MAX } from "@his/shared/contracts/ward-care";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { wardCareRefusalText } from "../words.js";
import { useEnteredInError } from "./nursing.queries.js";

export function EnteredInErrorDialog({ kind, row, what, onClose }) {
  const mark = useEnteredInError(kind, row.id);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);

  function confirm() {
    mark.reset();
    const parsed = enteredInErrorRequest.safeParse({ version: row.version, reason: reason.trim() });
    if (!parsed.success) {
      setProblem("Say why it was entered in error (at least 3 characters)");
      return;
    }
    setProblem(null);
    mark.mutate(parsed.data, { onSuccess: onClose });
  }

  return (
    <ConfirmDialog
      opened
      title="Mark as entered in error?"
      confirmLabel="Mark as entered in error"
      cancelLabel="Keep the entry"
      tone="danger"
      pending={mark.isPending}
      error={mark.isError ? wardCareRefusalText(mark.error) : null}
      onConfirm={confirm}
      onCancel={() => {
        if (!mark.isPending) onClose();
      }}
    >
      <Stack gap="sm">
        <Text size="sm">{what} stays on the chart, struck through, and no longer counts.</Text>
        <Textarea label="Why was it entered in error?" withAsterisk autosize minRows={2} maxLength={ERROR_REASON_MAX} value={reason} error={problem} disabled={mark.isPending} onChange={(e) => setReason(e.currentTarget.value)} />
      </Stack>
    </ConfirmDialog>
  );
}
