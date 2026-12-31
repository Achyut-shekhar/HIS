// "Propose concession" on the inpatient bill (E3): an amount in rupees or a percent of the patient's part, a reason (the OPD discount reasons) and a note
// (required for Other). The billing head (or the medical superintendent above the head's limit) decides it in Approvals; the amount due falls only then. The
// patient's part and the most a concession can be come from the server (what the patient owes now, less the payer's part); the screen only shows them and
// stops an amount above them before asking. One Idempotency-Key per attempt; a Retry after "Not sure this was sent" sends the same key.
import { useRef, useState } from "react";
import { Alert, Button, Group, Modal, SegmentedControl, Stack, Text, TextInput, Title } from "@mantine/core";
import { proposeConcessionRequest } from "@his/shared/contracts/billing-controls";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { formatRupees, Money } from "../../../shared/Money.jsx";
import { percentOfPaise, readPercent } from "../adjustments/discount-math.js";
import { ReasonNoteFields, reasonNoteErrors } from "../adjustments/ReasonNoteFields.jsx";
import { readRupees } from "../cashier/cashier-money.js";
import { concessionRefusalText } from "../limits/words.js";
import { ADJUSTMENT_NOTE_MAX, DISCOUNT_REASON_WORDS } from "../words.js";
import { useProposeConcession } from "./concessions.queries.js";

/** position: ConcessionPosition. onDone(): the proposal was sent. */
export function ProposeConcessionDialog({ admissionId, position, onClose, onDone }) {
  const propose = useProposeConcession(admissionId);
  const keyRef = useRef(newAttemptKey());
  const [by, setBy] = useState("AMOUNT");
  const [typed, setTyped] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  const pending = propose.isPending;
  const max = position.maxConcessionPaise;

  const read = by === "AMOUNT" ? readRupees(typed) : null;
  const percent = by === "PERCENT" ? readPercent(typed) : null;
  const amountPaise = by === "AMOUNT" ? (read.ok ? read.paise : null) : percent === null ? null : percentOfPaise(max, percent);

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
      found.amount = by === "AMOUNT" ? (read.message ?? "Type the concession in rupees") : "Type a whole percent from 1 to 100";
    } else if (amountPaise > max) {
      found.amount = `The concession cannot be more than the patient's part (${formatRupees(max)})`;
    }
    if (Object.keys(found).length === 0) {
      const parsed = proposeConcessionRequest.safeParse({ amountPaise, reasonCode, note: note.trim() === "" ? null : note.trim() });
      if (!parsed.success) {
        for (const i of parsed.error.issues) found[i.path[0] === "amountPaise" ? "amount" : String(i.path[0])] ??= i.message;
      } else {
        setErrors({});
        return send(parsed.data);
      }
    }
    setErrors(found);
  }

  const err = propose.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const refused = err && !uncertain ? concessionRefusalText(err) : null;
  return (
    <Modal
      opened
      onClose={() => !pending && onClose()}
      centered
      title={
        <Title order={4} component="span">
          Propose concession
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
          <Stack gap={2}>
            <Text size="sm">
              The patient owes now <Money paise={position.duePaise} fw={600} />
              {position.insured && position.payerPaysPaise !== null ? (
                <>
                  , of which the payer pays <Money paise={position.payerPaysPaise} fw={600} /> and the patient pays <Money paise={position.patientPaysPaise} fw={600} />
                </>
              ) : null}
              .
            </Text>
            <Text size="sm">
              The most a concession can be: <Money paise={max} fw={600} /> (the patient's part; deposits are not counted).
            </Text>
          </Stack>
          <SegmentedControl
            aria-label="Give the concession as"
            value={by}
            disabled={pending}
            data={[
              { value: "AMOUNT", label: "Amount (rupees)" },
              { value: "PERCENT", label: "Percent of the patient's part" },
            ]}
            onChange={(value) => {
              setBy(value);
              setTyped("");
              setErrors({});
              touched();
            }}
          />
          <TextInput
            label={by === "AMOUNT" ? "Concession (rupees)" : "Concession (percent)"}
            name="concession"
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
          {amountPaise !== null && amountPaise >= 1 && amountPaise <= max && (
            <Text size="sm" role="status">
              Concession <Money paise={amountPaise} fw={600} />, so the patient would owe <Money paise={position.duePaise - amountPaise} fw={600} /> once it is approved.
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
            The billing head decides this in Approvals, or the medical superintendent when the amount (with every concession already approved on this admission) is above the head's limit.
            The bill changes only when it is approved.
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
