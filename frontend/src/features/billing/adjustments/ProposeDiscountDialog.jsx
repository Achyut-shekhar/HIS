// Propose a discount on one unpaid line of the OPD bill (POST
// /billing/discounts): an amount in rupees or a percent of the line, a reason
// and a note. Nothing changes until the billing head approves; the cashier then
// collects the lower amount. No price is typed but the discount: the line's
// amount comes from the bill and the server checks the discount against it.
//
// One Idempotency-Key per attempt; it changes when any field changes. Retry
// after "Not sure this was sent" sends the same key.
import { useRef, useState } from "react";
import { Alert, Button, Group, Modal, SegmentedControl, Stack, Text, TextInput, Title } from "@mantine/core";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { formatRupees, Money } from "../../../shared/Money.jsx";
import { useProposeDiscount } from "../adjustments.queries.js";
import { readRupees } from "../cashier/cashier-money.js";
import { adjustmentRefusalText, ADJUSTMENT_NOTE_MAX, DISCOUNT_REASON_WORDS } from "../words.js";
import { percentOfPaise, readPercent } from "./discount-math.js";
import { ReasonNoteFields, reasonNoteErrors } from "./ReasonNoteFields.jsx";

/** line: { chargeId, name, amountPaise }. onDone(): the proposal was sent. */
export function ProposeDiscountDialog({ line, patientName, onClose, onDone }) {
  const propose = useProposeDiscount();
  const keyRef = useRef(newAttemptKey());
  const [by, setBy] = useState("AMOUNT");
  const [typed, setTyped] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  const pending = propose.isPending;

  const read = by === "AMOUNT" ? readRupees(typed) : null;
  const percent = by === "PERCENT" ? readPercent(typed) : null;
  const amountPaise = by === "AMOUNT" ? (read.ok ? read.paise : null) : percent === null ? null : percentOfPaise(line.amountPaise, percent);

  function touched() {
    keyRef.current = newAttemptKey(); // another body is another attempt
    propose.reset();
  }

  function send(body) {
    propose.mutate({ body, idempotencyKey: keyRef.current }, { onSuccess: () => onDone?.() });
  }

  function submit() {
    if (pending) return;
    const found = reasonNoteErrors({ reasonCode, note, reasons: DISCOUNT_REASON_WORDS });
    if (amountPaise === null || amountPaise < 1) {
      found.amount = by === "AMOUNT" ? (read.message ?? "Type the discount in rupees") : "Type a whole percent from 1 to 100";
    } else if (amountPaise > line.amountPaise) {
      found.amount = `The discount cannot be more than the line (${formatRupees(line.amountPaise)})`;
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    send({ chargeId: line.chargeId, amountPaise, reasonCode, note: note.trim() });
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
          Propose discount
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
              Amount of the line <Money paise={line.amountPaise} fw={600} />
            </Text>
          </div>
          <SegmentedControl
            aria-label="Give the discount as"
            value={by}
            disabled={pending}
            data={[
              { value: "AMOUNT", label: "Amount (rupees)" },
              { value: "PERCENT", label: "Percent of the line" },
            ]}
            onChange={(value) => {
              setBy(value);
              setTyped("");
              setErrors({});
              touched();
            }}
          />
          <TextInput
            label={by === "AMOUNT" ? "Discount (rupees)" : "Discount (percent)"}
            name="discount"
            withAsterisk
            autoComplete="off"
            inputMode={by === "AMOUNT" ? "decimal" : "numeric"}
            spellCheck={false}
            disabled={pending}
            value={typed}
            error={errors.amount}
            data-autofocus
            onChange={(e) => {
              setTyped(e.currentTarget.value);
              setErrors((x) => ({ ...x, amount: undefined }));
              touched();
            }}
          />
          {amountPaise !== null && amountPaise >= 1 && amountPaise <= line.amountPaise && (
            <Text size="sm" role="status">
              Discount <Money paise={amountPaise} fw={600} />, so the patient pays <Money paise={line.amountPaise - amountPaise} fw={600} />.
            </Text>
          )}
          <ReasonNoteFields
            reasons={DISCOUNT_REASON_WORDS}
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
            The billing head must approve this in Approvals before the cashier can collect the lower amount.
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
