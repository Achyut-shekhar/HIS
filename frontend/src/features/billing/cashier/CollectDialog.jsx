// Collect one visit's fee (POST /opd/visits/:id/payment), in the cashier's
// own open session: the amount due (as the fees-due list showed it), the
// mode (Cash, Card or UPI), and for Card and UPI the reference number.
//
// - The server works out the amount; the dialog sends only the amount it
//   showed (expectedAmountPaise). If the amount changed meanwhile, the server
//   refuses (409 amount_changed) and the dialog shows the new amount to
//   check with the patient before collecting again.
// - One Idempotency-Key per dialog: Retry after "Not sure this was taken"
//   never takes a second payment.
// - A session from an earlier day takes no payment (409 session_stale): the
//   dialog says so, and the page (read again) asks to close the session.
// - Taken: the receipt opens, with Print receipt and Print token.
import { useState } from "react";
import { Alert, Anchor, Button, Group, Modal, Radio, Stack, Text, TextInput, Title } from "@mantine/core";
import { Link } from "react-router";
import { visitPaymentRequest } from "@his/shared/contracts/opd";
import { PAYMENT_MODES } from "@his/shared/contracts/billing";
import { MAX_REFERENCE_LENGTH } from "@his/shared/billing-limits";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { isAttemptKey, newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { formatRupees, Money } from "../../../shared/Money.jsx";
import { useCollectPayment } from "../payments.queries.js";
import { discountReasonWords, PAYMENT_MODE_WORDS, paymentRefusalText, REFERENCE_HINT } from "../words.js";

/** Refusals after which the fees-due list (or the session) on screen is out of date. */
const READ_AGAIN = new Set([PROBLEM.DISCOUNT_PENDING, PROBLEM.AMOUNT_CHANGED, PROBLEM.ALREADY_PAID, PROBLEM.INVALID_STATE, PROBLEM.NOT_FOUND, PROBLEM.NO_OPEN_SESSION, PROBLEM.SESSION_STALE, PROBLEM.VISIT_DAY_ENDED]);

function Failure({ err, shownPaise, onRetry }) {
  if (!err || err.code === PROBLEM.VALIDATION_FAILED) return null;
  if (RETRYABLE.includes(err.code) || err.status >= 500) {
    const { reference } = describeError(err);
    return (
      <Alert color="orange" title="Not sure this was taken" role="alert">
        <Stack gap="xs">
          <Text size="sm">The answer did not arrive. Retry will not take the payment twice.</Text>
          {reference && <Text size="xs">Reference for IT: {reference}</Text>}
          <Group>
            <Button size="xs" onClick={onRetry}>
              Retry
            </Button>
          </Group>
        </Stack>
      </Alert>
    );
  }
  if (err.code === PROBLEM.AMOUNT_CHANGED) {
    return (
      <Alert color="orange" title="The amount due has changed" role="alert">
        <Text size="sm">Nothing was taken. The amount due is now {formatRupees(shownPaise)}. Tell the patient, then collect it.</Text>
      </Alert>
    );
  }
  const receiptId = err.code === PROBLEM.ALREADY_PAID ? err.problem?.receiptId : null;
  return (
    <Alert color="red" role="alert">
      <Stack gap="xs">
        <Text size="sm">{paymentRefusalText(err)}</Text>
        {isAttemptKey(receiptId) && (
          <Anchor component={Link} to={`/billing/cashier/receipts/${receiptId}`}>
            Open the receipt
          </Anchor>
        )}
      </Stack>
    </Alert>
  );
}

/** due: a row of the fees due (null: closed). onCollected({ receipt, visit }); onStale(): read the list (and session) again. */
export function CollectDialog({ due, onClose, onCollected, onStale }) {
  const collect = useCollectPayment();
  const [key] = useState(() => newAttemptKey());
  const [mode, setMode] = useState("CASH");
  const [reference, setReference] = useState("");
  const [expected, setExpected] = useState(due.payablePaise ?? due.amountPaise);
  const free = expected === 0; // a discount took the whole fee: nothing to take, the token is issued (spec M3)
  const [errors, setErrors] = useState({});
  const pending = collect.isPending;
  const needsReference = mode === "CARD" || mode === "UPI";

  function send(body) {
    collect.mutate(
      { visitId: due.visitId, body, idempotencyKey: key },
      {
        onSuccess: onCollected,
        onError: (err) => {
          if (err.code === PROBLEM.AMOUNT_CHANGED && Number.isSafeInteger(err.problem?.amountPaise)) setExpected(err.problem.amountPaise);
          if (READ_AGAIN.has(err.code)) onStale();
        },
      },
    );
  }

  function submit() {
    if (pending) return;
    if (free) {
      setErrors({});
      send({ mode: "CASH", reference: null, expectedAmountPaise: 0 });
      return;
    }
    const parsed = visitPaymentRequest.safeParse({ mode, reference: needsReference ? reference : null, expectedAmountPaise: expected });
    if (!parsed.success) {
      const found = {};
      for (const i of parsed.error.issues) found[i.path[0] ?? "mode"] ??= i.message;
      setErrors(found);
      return;
    }
    setErrors({});
    send(parsed.data);
  }

  const err = collect.error;
  const serverReference = err?.code === PROBLEM.VALIDATION_FAILED ? err.errors.find((e) => e.field === "reference")?.message : undefined;
  return (
    <Modal
      opened
      onClose={() => !pending && onClose()}
      centered
      title={
        <Title order={4} component="span">
          Collect the fee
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
            <Text fw={700}>{due.patient.fullName}</Text>
            <Text size="sm" c="dimmed">
              UHID <Text span ff="monospace" inherit>{formatUhid(due.patient.uhid)}</Text>
            </Text>
            <Text size="sm">
              {due.service?.name}, {due.doctor?.fullName ?? "no doctor yet"} ({due.department?.name})
            </Text>
          </div>
          <div>
            <Text size="sm" c="dimmed">
              Amount due
            </Text>
            <Money paise={expected} fz={32} fw={800} aria-label="Amount due" />
            {due.discount?.status === "APPROVED" && (
              <Text size="xs" c="dimmed">
                After a discount of <Money paise={due.discount.amountPaise} /> ({discountReasonWords(due.discount.reasonCode)}) on <Money paise={due.amountPaise} />.
              </Text>
            )}
            {free && (
              <Text size="sm" role="status">
                Nothing to pay: the discount covers the whole fee. Issue the token.
              </Text>
            )}
          </div>
          {!free && <Radio.Group label="Paid by" name="mode" withAsterisk value={mode} error={errors.mode} onChange={(value) => {
            setMode(value);
            setErrors({});
          }}>
            <Group mt={4}>
              {PAYMENT_MODES.map((m) => (
                <Radio key={m} value={m} label={PAYMENT_MODE_WORDS[m]} disabled={pending} />
              ))}
            </Group>
          </Radio.Group>}
          {needsReference && !free && (
            <TextInput
              label="Reference number"
              description={REFERENCE_HINT[mode]}
              name="reference"
              withAsterisk
              autoComplete="off"
              spellCheck={false}
              maxLength={MAX_REFERENCE_LENGTH}
              value={reference}
              error={errors.reference ?? serverReference}
              disabled={pending}
              data-autofocus
              onChange={(e) => {
                const { value } = e.currentTarget;
                setReference(value);
                setErrors((x) => ({ ...x, reference: undefined }));
              }}
            />
          )}
          {errors.expectedAmountPaise && (
            <Alert color="red" role="alert">
              {errors.expectedAmountPaise}
            </Alert>
          )}
          <Failure err={err} shownPaise={expected} onRetry={() => collect.variables && send(collect.variables.body)} />
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" loading={pending} data-autofocus={needsReference ? undefined : true}>
              {free ? "Issue token" : `Collect ${formatRupees(expected)}`}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
