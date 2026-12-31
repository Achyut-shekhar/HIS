// The dialogs of the inpatient bill page: Make final bill again (a reason), Collect settlement (the one typed amount, at most the amount due),
// Request refund (no amount: the server computes it), Propose discharge credit (the amount is the amount due, computed). Each carries one
// Idempotency-Key per attempt, so a Retry after "Not sure this was saved" never does it twice. Nothing here is typed as a price.
import { useState } from "react";
import { Alert, Button, Group, List, Modal, Radio, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import {
  BILL_REASON_MIN,
  DISCHARGE_CREDIT_NOTE_MIN,
  DISCHARGE_CREDIT_REASON_LABELS,
  DISCHARGE_CREDIT_REASONS,
  PAYER_REFERENCE_MAX,
  dischargeCreditRequest,
  makeFinalBillAgainRequest,
  refundRequestRequest,
  settlementRequest,
} from "@his/shared/contracts/discharge";
import { REFUND_PAYEE_NAME_MAX, REFUND_PAYEE_RELATION_MAX } from "@his/shared/contracts/stay-ends";
import { PAYMENT_MODES } from "@his/shared/contracts/billing";
import { MAX_REFERENCE_LENGTH } from "@his/shared/billing-limits";
import { formatPaisePlain } from "@his/shared/money";
import { RETRYABLE } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { readRupees } from "../cashier/cashier-money.js";
import { PAYMENT_MODE_WORDS, REFERENCE_HINT } from "../words.js";
import { useCollectSettlement, useMakeFinalBillAgain, useProposeDischargeCredit, useRequestDepositRefund } from "./ip-bill.queries.js";
import { blockedReasons, ipBillRefusalText } from "./words.js";

const issues = (error) => Object.fromEntries(error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]).reverse());

/** The refusal of a write, with its reasons when it carries them, and "Not sure this was saved" when the answer did not arrive. */
function Outcome({ mutation, onRetry }) {
  const err = mutation.error;
  if (!err) return null;
  const uncertain = RETRYABLE.includes(err.code) || err.status >= 500;
  if (uncertain) {
    return (
      <Alert color="orange" title="Not sure this was saved" role="alert">
        <Stack gap="xs">
          <Text size="sm">The answer did not arrive. Retry will not do it twice.</Text>
          {describeError(err).reference && <Text size="xs">Reference for IT: {describeError(err).reference}</Text>}
          <Group>
            <Button size="xs" onClick={onRetry}>
              Retry
            </Button>
          </Group>
        </Stack>
      </Alert>
    );
  }
  const reasons = blockedReasons(err);
  return (
    <Alert color="red" role="alert">
      <Text size="sm">{ipBillRefusalText(err)}</Text>
      {reasons.length > 0 && (
        <List size="sm" mt={4}>
          {reasons.map((r) => (
            <List.Item key={r.code}>{r.text}</List.Item>
          ))}
        </List>
      )}
    </Alert>
  );
}

function Shell({ title, onClose, pending, children }) {
  return (
    <Modal
      opened
      centered
      onClose={() => !pending && onClose()}
      title={
        <Title order={4} component="span">
          {title}
        </Title>
      }
    >
      {children}
    </Modal>
  );
}

function Buttons({ onClose, pending, label }) {
  return (
    <Group justify="space-between">
      <Button variant="subtle" color="gray" onClick={onClose} disabled={pending}>
        Cancel
      </Button>
      <Button type="submit" loading={pending}>
        {label}
      </Button>
    </Group>
  );
}

/** Make final bill again: `bill` is the live final bill being replaced. */
export function FinalAgainDialog({ admissionId, bill, onClose }) {
  const make = useMakeFinalBillAgain(admissionId);
  const attempt = useAttemptKey();
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  function send(body) {
    make.mutate({ body, idempotencyKey: attempt.keyFor(body) }, { onSuccess: onClose });
  }
  function submit() {
    if (make.isPending) return;
    const parsed = makeFinalBillAgainRequest.safeParse({ billId: bill.id, reason: reason.trim() });
    if (!parsed.success) return setErrors(issues(parsed.error));
    setErrors({});
    send(parsed.data);
  }
  return (
    <Shell title="Make the final bill again" onClose={onClose} pending={make.isPending}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">
            Final bill {bill.number} is replaced by a new numbered bill. The old one stays on record as superseded, and an approved discharge credit for it stops counting.
          </Text>
          <Textarea
            label="Why is the final bill made again?"
            description={`At least ${BILL_REASON_MIN} characters`}
            value={reason}
            error={errors.reason}
            disabled={make.isPending}
            autosize
            minRows={2}
            withAsterisk
            onChange={(e) => setReason(e.currentTarget.value)}
          />
          <Outcome mutation={make} onRetry={() => make.variables && send(make.variables.body)} />
          <Buttons onClose={onClose} pending={make.isPending} label="Make final bill again" />
        </Stack>
      </form>
    </Shell>
  );
}

/** Collect settlement against the current final bill: the amount (rupees, default the amount due), the mode and, for Card and UPI, the reference. */
export function SettlementDialog({ admissionId, bill, duePaise, onClose, onDone }) {
  const collect = useCollectSettlement(admissionId);
  const attempt = useAttemptKey();
  const [amount, setAmount] = useState(formatPaisePlain(duePaise));
  const [mode, setMode] = useState("CASH");
  const [reference, setReference] = useState("");
  const [errors, setErrors] = useState({});
  const reading = readRupees(amount);
  const needsReference = mode === "CARD" || mode === "UPI";
  function send(body) {
    collect.mutate({ body, idempotencyKey: attempt.keyFor(body) }, { onSuccess: onDone });
  }
  function submit() {
    if (collect.isPending) return;
    const found = {};
    if (!reading.ok) found.amountPaise = reading.message ?? "Type the amount in rupees, e.g. 5000";
    else if (reading.paise > duePaise) found.amountPaise = "The amount is more than the amount due";
    const parsed = settlementRequest.safeParse({ finalBillId: bill.id, amountPaise: reading.ok ? reading.paise : 0, mode, reference: needsReference ? reference.trim() : null });
    if (!parsed.success) for (const [k, v] of Object.entries(issues(parsed.error))) found[k] ??= v;
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    send(parsed.data);
  }
  return (
    <Shell title="Collect settlement" onClose={onClose} pending={collect.isPending}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">
            Final bill {bill.number}. Amount due <Money paise={duePaise} fw={700} />.
          </Text>
          <TextInput
            label="Amount (rupees)"
            description={reading.ok ? `Reads as ${reading.text}` : "The amount being paid now, at most the amount due"}
            name="amountPaise"
            withAsterisk
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            error={errors.amountPaise}
            disabled={collect.isPending}
            onChange={(e) => {
              setAmount(e.currentTarget.value);
              setErrors((x) => ({ ...x, amountPaise: undefined }));
            }}
          />
          <Radio.Group label="Paid by" name="mode" withAsterisk value={mode} error={errors.mode} onChange={(v) => { setMode(v); setErrors({}); }}>
            <Group mt={4}>
              {PAYMENT_MODES.map((m) => (
                <Radio key={m} value={m} label={PAYMENT_MODE_WORDS[m]} disabled={collect.isPending} />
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
              error={errors.reference}
              disabled={collect.isPending}
              onChange={(e) => {
                setReference(e.currentTarget.value);
                setErrors((x) => ({ ...x, reference: undefined }));
              }}
            />
          )}
          <Outcome mutation={collect} onRetry={() => collect.variables && send(collect.variables.body)} />
          <Buttons onClose={onClose} pending={collect.isPending} label={reading.ok ? `Collect ${reading.text}` : "Collect settlement"} />
        </Stack>
      </form>
    </Shell>
  );
}

/** Request refund of the deposit left over: no amount is typed. The server computes it and splits it across the deposit receipts. */
export function RefundRequestDialog({ admissionId, bill, creditPaise, ended = false, onClose, onDone }) {
  const request = useRequestDepositRefund(admissionId);
  const attempt = useAttemptKey();
  const [note, setNote] = useState("");
  const [payeeName, setPayeeName] = useState("");
  const [payeeRelation, setPayeeRelation] = useState("");
  const [error, setError] = useState(null);
  const [errors, setErrors] = useState({});
  function send(body) {
    request.mutate({ body, idempotencyKey: attempt.keyFor(body) }, { onSuccess: onDone });
  }
  function submit() {
    if (request.isPending) return;
    // The payee is asked only once the stay has ended (after a death the refund goes to a named relative; the server decides when it is required).
    const payee = ended ? { payeeName: payeeName.trim() === "" ? null : payeeName.trim(), payeeRelation: payeeRelation.trim() === "" ? null : payeeRelation.trim() } : {};
    const parsed = refundRequestRequest.safeParse({ finalBillId: bill.id, note: note.trim() === "" ? null : note.trim(), ...payee });
    if (!parsed.success) {
      const found = issues(parsed.error);
      setErrors(found);
      return setError(found.note ?? null);
    }
    setError(null);
    setErrors({});
    send(ended ? parsed.data : { finalBillId: parsed.data.finalBillId, note: parsed.data.note });
  }
  return (
    <Shell title="Request refund" onClose={onClose} pending={request.isPending}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">
            The deposit left over after final bill {bill.number} is <Money paise={creditPaise} fw={700} />. The amount is worked out by the system, split across the deposit receipts, and sent to the billing head for approval. The cashier pays it from
            Refunds to pay.
          </Text>
          {ended && (
            <>
              <Text size="sm">The stay has ended. After a death the refund is paid to a relative: enter the relative's name and relation. Otherwise leave both empty.</Text>
              <TextInput
                label="Paid to (name)"
                name="payeeName"
                autoComplete="off"
                maxLength={REFUND_PAYEE_NAME_MAX}
                value={payeeName}
                error={errors.payeeName}
                disabled={request.isPending}
                onChange={(e) => setPayeeName(e.currentTarget.value)}
              />
              <TextInput
                label="Relation to the patient"
                name="payeeRelation"
                autoComplete="off"
                maxLength={REFUND_PAYEE_RELATION_MAX}
                value={payeeRelation}
                error={errors.payeeRelation}
                disabled={request.isPending}
                onChange={(e) => setPayeeRelation(e.currentTarget.value)}
              />
            </>
          )}
          <Textarea label="Note (optional)" value={note} error={error} disabled={request.isPending} autosize minRows={2} onChange={(e) => setNote(e.currentTarget.value)} />
          <Outcome mutation={request} onRetry={() => request.variables && send(request.variables.body)} />
          <Buttons onClose={onClose} pending={request.isPending} label="Send for approval" />
        </Stack>
      </form>
    </Shell>
  );
}

/** Propose a discharge credit for the amount due: Payer will pay (with the payer's reference) or Dues accepted (with a note). */
export function CreditDialog({ admissionId, bill, duePaise, payerKind, onClose, onDone }) {
  const propose = useProposeDischargeCredit(admissionId);
  const attempt = useAttemptKey();
  const [reason, setReason] = useState(payerKind === "PANEL" ? "PAYER_WILL_PAY" : "DUES_ACCEPTED");
  const [payerReference, setPayerReference] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  function send(body) {
    propose.mutate({ body, idempotencyKey: attempt.keyFor(body) }, { onSuccess: onDone });
  }
  function submit() {
    if (propose.isPending) return;
    const parsed = dischargeCreditRequest.safeParse({
      finalBillId: bill.id,
      reason,
      payerReference: reason === "PAYER_WILL_PAY" && payerReference.trim() !== "" ? payerReference.trim() : null,
      note: note.trim() === "" ? null : note.trim(),
    });
    if (!parsed.success) return setErrors(issues(parsed.error));
    setErrors({});
    send(parsed.data);
  }
  return (
    <Shell title="Propose discharge credit" onClose={onClose} pending={propose.isPending}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">
            The credit is for the amount due on final bill {bill.number}, <Money paise={duePaise} fw={700} />. A second person approves it.
          </Text>
          <Radio.Group
            label="Reason"
            name="reason"
            withAsterisk
            value={reason}
            error={errors.reason}
            onChange={(v) => {
              setReason(v);
              setErrors({});
            }}
          >
            <Stack mt={4} gap={4}>
              {DISCHARGE_CREDIT_REASONS.map((r) => (
                <Radio key={r} value={r} label={DISCHARGE_CREDIT_REASON_LABELS[r]} disabled={propose.isPending} />
              ))}
            </Stack>
          </Radio.Group>
          {reason === "PAYER_WILL_PAY" && (
            <TextInput
              label="Payer's approval reference"
              name="payerReference"
              withAsterisk
              autoComplete="off"
              spellCheck={false}
              maxLength={PAYER_REFERENCE_MAX}
              value={payerReference}
              error={errors.payerReference}
              disabled={propose.isPending}
              onChange={(e) => setPayerReference(e.currentTarget.value)}
            />
          )}
          <Textarea
            label={reason === "DUES_ACCEPTED" ? "Note" : "Note (optional)"}
            description={reason === "DUES_ACCEPTED" ? `At least ${DISCHARGE_CREDIT_NOTE_MIN} characters` : `If you write one, at least ${DISCHARGE_CREDIT_NOTE_MIN} characters`}
            value={note}
            error={errors.note}
            withAsterisk={reason === "DUES_ACCEPTED"}
            disabled={propose.isPending}
            autosize
            minRows={2}
            onChange={(e) => setNote(e.currentTarget.value)}
          />
          <Outcome mutation={propose} onRetry={() => propose.variables && send(propose.variables.body)} />
          <Buttons onClose={onClose} pending={propose.isPending} label="Send for approval" />
        </Stack>
      </form>
    </Shell>
  );
}
