// "Mark as entered in error" for an ICU entry or a device: the row stays, struck through, and stops counting. A reason is required.
// `mutation` is the hook's result (useIcuEntryInError or useDeviceInError); `row` carries the id and version the server gave.
import { useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { enteredInErrorRequest } from "@his/shared/contracts/icu";
import { ERROR_REASON_MAX } from "@his/shared/contracts/ward-care";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { icuRefusalText } from "./words.js";

export function InErrorDialog({ mutation, row, what, onClose }) {
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);

  function confirm() {
    mutation.reset();
    const parsed = enteredInErrorRequest.safeParse({ version: row.version, reason: reason.trim() });
    if (!parsed.success) {
      setProblem("Say why it was entered in error (at least 3 characters)");
      return;
    }
    setProblem(null);
    mutation.mutate(parsed.data, { onSuccess: onClose });
  }

  return (
    <ConfirmDialog
      opened
      title="Mark as entered in error?"
      confirmLabel="Mark as entered in error"
      cancelLabel="Keep it"
      tone="danger"
      pending={mutation.isPending}
      error={mutation.isError ? icuRefusalText(mutation.error) : null}
      onConfirm={confirm}
      onCancel={() => {
        if (!mutation.isPending) onClose();
      }}
    >
      <Stack gap="sm">
        <Text size="sm">{what} stays on the chart, struck through, and no longer counts.</Text>
        <Textarea label="Why was it entered in error?" withAsterisk autosize minRows={2} maxLength={ERROR_REASON_MAX} value={reason} error={problem} disabled={mutation.isPending} onChange={(e) => setReason(e.currentTarget.value)} />
      </Stack>
    </ConfirmDialog>
  );
}
