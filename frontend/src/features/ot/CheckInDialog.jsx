// Check in (Inpatient care 9; POST /ot/bookings/:id/check-in): the OT nurse scans the patient's wristband (a keyboard-wedge
// scanner types the UHID and presses Enter) or types the number on it. The server compares it with the booking's patient: a
// wrong wristband is refused in words and never overridable, and the box is cleared so the next scan starts clean.
import { useState } from "react";
import { Stack, Text, TextInput } from "@mantine/core";
import { useNavigate } from "react-router";
import { checkInRequest } from "@his/shared/contracts/ot";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { ConfirmDialog } from "../../shared/ConfirmDialog.jsx";
import { formatTime } from "../../shared/when.js";
import { useAttemptKey } from "../inpatient/attempt.js";
import { useCheckIn } from "./case.queries.js";
import { caseRefusalText } from "./words.js";

export function CheckInDialog({ booking, onClose }) {
  const navigate = useNavigate();
  const send = useCheckIn(booking.bookingId ?? booking.id);
  const attempt = useAttemptKey();
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState(null);

  function confirm() {
    const parsed = checkInRequest.safeParse({ wristbandCode: code });
    if (!parsed.success) {
      setProblem("Scan the wristband, or type the number on it");
      return;
    }
    setProblem(null);
    send.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: (answer) => {
          attempt.renew();
          onClose();
          navigate(`/ot/cases/${encodeURIComponent(answer.case.id)}`);
        },
        onError: (err) => {
          if (err.code === PROBLEM.WRONG_PATIENT) {
            setCode("");
            attempt.renew();
          }
        },
      },
    );
  }

  const err = send.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <ConfirmDialog
      opened
      title="Check in the patient"
      confirmLabel="Check in"
      cancelLabel="Cancel"
      pending={send.isPending}
      error={err ? (uncertain ? "Not sure this was saved. Press Check in again: the patient will not be checked in twice." : caseRefusalText(err)) : null}
      onConfirm={confirm}
      onCancel={() => !send.isPending && onClose()}
    >
      <Stack gap="sm">
        <Text size="sm">
          {booking.patient.fullName}, {booking.procedureText}, {formatTime(booking.startAt)}.
        </Text>
        <TextInput
          label="Scan the wristband"
          description="Scan the patient's wristband, or type the number on it, then press Enter."
          withAsterisk
          autoComplete="off"
          data-autofocus
          value={code}
          error={problem}
          disabled={send.isPending}
          onChange={(e) => {
            setCode(e.currentTarget.value);
            if (problem) setProblem(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              confirm();
            }
          }}
        />
      </Stack>
    </ConfirmDialog>
  );
}
