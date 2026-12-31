// Collect for medicines (POST /pharmacy/dispenses/:id/payment), in the
// cashier's own open session: the whole dispense in one receipt (no ticking:
// a patient who will not pay for a line has the dispense cancelled by the
// pharmacist). The mode (Cash, Card or UPI) and, for Card and UPI, the reference.
//
// - The server works out the amount; the dialog sends the amount it showed
//   (expectedAmountPaise). If it changed meanwhile, the server refuses (409
//   amount_changed): nothing is taken, and the dialog shows the list as read again.
// - One Idempotency-Key per attempt; it changes when the mode or reference
//   change. Retry after "Not sure this was taken" sends the same key.
// - Taken: the receipt opens, listing the medicines.
import { useRef, useState } from "react";
import { Alert, Anchor, Button, Group, Modal, Radio, Stack, Text, TextInput, Title } from "@mantine/core";
import { Link } from "react-router";
import { PAYMENT_MODES } from "@his/shared/contracts/billing";
import { MAX_REFERENCE_LENGTH } from "@his/shared/billing-limits";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { isAttemptKey, newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { formatRupees, Money } from "../../../shared/Money.jsx";
import { useCollectMedicinePayment } from "../payments.queries.js";
import { medicinePaymentRefusalText, PAYMENT_MODE_WORDS, REFERENCE_HINT } from "../words.js";

const READ_AGAIN = new Set([PROBLEM.AMOUNT_CHANGED, PROBLEM.ALREADY_PAID, PROBLEM.INVALID_STATE, PROBLEM.NOT_FOUND, PROBLEM.NO_OPEN_SESSION, PROBLEM.SESSION_STALE]);

/** row: a row of Medicines due (read again live by the page). onCollected({ receipt }); onStale(): read the list (and session) again. */
export function CollectMedicinesDialog({ row, onClose, onCollected, onStale }) {
  const collect = useCollectMedicinePayment();
  const keyRef = useRef(newAttemptKey());
  const [mode, setMode] = useState("CASH");
  const [reference, setReference] = useState("");
  const [error, setError] = useState(null);
  const [changed, setChanged] = useState(false);
  const pending = collect.isPending;
  const needsReference = mode === "CARD" || mode === "UPI";
  const total = row.totalDuePaise;

  function touched() {
    keyRef.current = newAttemptKey(); // another body is another attempt
    collect.reset();
  }

  function send(body) {
    collect.mutate(
      { dispenseId: row.dispenseId, body, idempotencyKey: keyRef.current },
      {
        onSuccess: onCollected,
        onError: (err) => {
          if (err.code === PROBLEM.AMOUNT_CHANGED) setChanged(true);
          if (READ_AGAIN.has(err.code)) onStale();
        },
      },
    );
  }

  function submit() {
    if (pending) return;
    const ref = reference.trim();
    if (needsReference && ref === "") {
      setError("Enter the reference number");
      return;
    }
    setError(null);
    setChanged(false);
    send(needsReference ? { mode, reference: ref, expectedAmountPaise: total } : { mode, expectedAmountPaise: total });
  }

  const err = collect.error;
  const serverReference = err?.code === PROBLEM.VALIDATION_FAILED ? err.errors?.find((e) => e.field === "reference")?.message : undefined;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const receiptId = err?.code === PROBLEM.ALREADY_PAID ? err.problem?.receiptId : null;
  return (
    <Modal
      opened
      onClose={() => !pending && onClose()}
      centered
      title={
        <Title order={4} component="span">
          Collect for medicines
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
            <Text fw={700}>{row.patient.fullName}</Text>
            <Text size="sm" c="dimmed">
              UHID{" "}
              <Text span ff="monospace" inherit>
                {formatUhid(row.patient.uhid)}
              </Text>
            </Text>
          </div>
          <Stack gap={2} aria-label="Medicines">
            {row.items.map((i, n) => (
              <Text key={`${i.name}-${n}`} size="sm">
                {i.name} x {i.quantity} (<Money paise={i.amountPaise} />)
              </Text>
            ))}
          </Stack>
          <div>
            <Text size="sm" c="dimmed">
              Total to collect
            </Text>
            <Money paise={total} fz={32} fw={800} aria-label="Total to collect" />
          </div>
          <Radio.Group
            label="Paid by"
            name="mode"
            withAsterisk
            value={mode}
            onChange={(value) => {
              setMode(value);
              setError(null);
              touched();
            }}
          >
            <Group mt={4}>
              {PAYMENT_MODES.map((m) => (
                <Radio key={m} value={m} label={PAYMENT_MODE_WORDS[m]} disabled={pending} />
              ))}
            </Group>
          </Radio.Group>
          {needsReference && (
            <TextInput
              label="Reference number"
              description={REFERENCE_HINT[mode]}
              name="reference"
              withAsterisk
              autoComplete="off"
              spellCheck={false}
              maxLength={MAX_REFERENCE_LENGTH}
              value={reference}
              error={error ?? serverReference}
              disabled={pending}
              data-autofocus
              onChange={(e) => {
                setReference(e.currentTarget.value);
                setError(null);
                touched();
              }}
            />
          )}
          {changed && err?.code === PROBLEM.AMOUNT_CHANGED && (
            <Alert color="orange" title="The amount has changed" role="alert">
              <Text size="sm">Nothing was taken. The list now shows {formatRupees(total)}. Tell the patient, then collect again.</Text>
            </Alert>
          )}
          {uncertain && (
            <Alert color="orange" title="Not sure this was taken" role="alert">
              <Stack gap="xs">
                <Text size="sm">The answer did not arrive. Retry will not take the payment twice.</Text>
                {describeError(err).reference && <Text size="xs">Reference for IT: {describeError(err).reference}</Text>}
                <Group>
                  <Button size="xs" onClick={() => collect.variables && send(collect.variables.body)}>
                    Retry
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}
          {err && !uncertain && err.code !== PROBLEM.AMOUNT_CHANGED && !serverReference && (
            <Alert color="red" role="alert">
              <Stack gap="xs">
                <Text size="sm">{medicinePaymentRefusalText(err)}</Text>
                {isAttemptKey(receiptId) && (
                  <Anchor component={Link} to={`/billing/cashier/receipts/${receiptId}`}>
                    Open the receipt
                  </Anchor>
                )}
              </Stack>
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" loading={pending} data-autofocus={needsReference ? undefined : true}>
              Collect {formatRupees(total)}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
