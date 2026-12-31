// Propose a refund of one paid line of the OPD bill (POST /billing/refunds):
// a reason and a note. The amount is never typed: it is what the patient paid
// for the line. Approving cancels the test (or reverses the fee) and the
// cashier then pays the money out from Refunds to pay.
import { useRef, useState } from "react";
import { Alert, Button, Group, Modal, Stack, Text, Title } from "@mantine/core";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { useProposeRefund } from "../adjustments.queries.js";
import { adjustmentRefusalText, ADJUSTMENT_NOTE_MAX, REFUND_REASON_WORDS } from "../words.js";

// A deposit is refunded because the admission was cancelled: only the reasons that fit (the test and visit reasons do not).
const DEPOSIT_REASONS = Object.freeze({ BILLING_ERROR: REFUND_REASON_WORDS.BILLING_ERROR, OTHER: REFUND_REASON_WORDS.OTHER });
import { ReasonNoteFields, reasonNoteErrors } from "./ReasonNoteFields.jsx";

/**
 * line: { chargeId, name, payablePaise }, or for a deposit refund { depositReceiptId, name, payablePaise } (the whole receipt).
 * onDone(): the proposal was sent.
 */
export function ProposeRefundDialog({ line, patientName, onClose, onDone }) {
  const propose = useProposeRefund();
  const keyRef = useRef(newAttemptKey());
  const [reasonCode, setReasonCode] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  const pending = propose.isPending;
  const reasons = line.depositReceiptId ? DEPOSIT_REASONS : REFUND_REASON_WORDS;

  function touched() {
    keyRef.current = newAttemptKey();
    propose.reset();
  }

  function send(body) {
    propose.mutate({ body, idempotencyKey: keyRef.current }, { onSuccess: () => onDone?.() });
  }

  function submit() {
    if (pending) return;
    const found = reasonNoteErrors({ reasonCode, note, reasons });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    send({ ...(line.depositReceiptId ? { depositReceiptId: line.depositReceiptId } : { chargeId: line.chargeId }), reasonCode, note: note.trim() });
  }

  const err = propose.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const refused = err && !uncertain ? adjustmentRefusalText(err) : null;
  return (
    <Modal
      opened
      onClose={() => !pending && onClose()}
      centered
      title={
        <Title order={4} component="span">
          Propose refund
        </Title>
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <div>
            <Text fw={700}>{line.name}</Text>
            <Text size="sm" c="dimmed">
              {patientName}
            </Text>
            <Text size="sm">
              Amount to refund (what the patient paid) <Money paise={line.payablePaise ?? line.amountPaise} fw={600} />
            </Text>
          </div>
          <ReasonNoteFields
            reasons={reasons}
            reasonCode={reasonCode}
            note={note}
            errors={errors}
            disabled={pending}
            onReason={(value) => {
              setReasonCode(value);
              setErrors((x) => ({ ...x, reasonCode: undefined, note: undefined }));
              touched();
            }}
            onNote={(value) => {
              setNote(value.slice(0, ADJUSTMENT_NOTE_MAX));
              setErrors((x) => ({ ...x, note: undefined }));
              touched();
            }}
          />
          <Text size="xs" c="dimmed">
            The billing head must approve. {line.depositReceiptId ? "This refunds the whole deposit of the cancelled admission." : "Approving cancels this line; check outside the portal that the test has not already been done."}
          </Text>
          {uncertain && (
            <Alert color="orange" title="Not sure this was sent" role="alert">
              <Stack gap="xs">
                <Text size="sm">The answer did not arrive. Retry will not send it twice.</Text>
                {describeError(err).reference && <Text size="xs">Reference for IT: {describeError(err).reference}</Text>}
                <Group>
                  <Button size="xs" onClick={() => propose.variables && send(propose.variables.body)}>
                    Retry
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}
          {refused && (
            <Alert color="red" role="alert">
              {refused}
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" loading={pending}>
              Send for approval
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
