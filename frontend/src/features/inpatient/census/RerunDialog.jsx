// Run again: what it does in plain words, the reason (10 to 300 characters, kept with the new version) and the
// action. Recent authentication is asked by the re-authentication dialog when the server wants it. The dialog stays
// open with the server's words when the run is refused.
import { useEffect, useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { CENSUS_REASON_MAX, CENSUS_REASON_MIN } from "@his/shared/contracts/census";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";

export function RerunDialog({ opened, dayText, pending = false, error = null, onConfirm, onCancel }) {
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(null);
  useEffect(() => {
    if (!opened) {
      setReason("");
      setProblem(null);
    }
  }, [opened]);
  function confirm() {
    const trimmed = reason.trim();
    if (trimmed.length < CENSUS_REASON_MIN) {
      setProblem(`Say why in at least ${CENSUS_REASON_MIN} characters`);
      return;
    }
    setProblem(null);
    onConfirm(trimmed);
  }
  return (
    <ConfirmDialog opened={opened} title={`Run the census of ${dayText} again?`} confirmLabel="Run again" pending={pending} error={error} onConfirm={confirm} onCancel={onCancel}>
      <Stack gap="sm">
        <Text size="sm">
          This counts the beds again from the records as they are now. Only corrections are charged: a patient who is no longer counted is credited, a new one is charged, and a changed room class is credited and charged again. Unchanged lines stay as they are.
        </Text>
        <Textarea
          label="Why is it run again?"
          withAsterisk
          minRows={2}
          autosize
          maxLength={CENSUS_REASON_MAX}
          value={reason}
          error={problem}
          disabled={pending}
          onChange={(e) => {
            setReason(e.currentTarget.value);
            if (problem) setProblem(null);
          }}
        />
      </Stack>
    </ConfirmDialog>
  );
}
