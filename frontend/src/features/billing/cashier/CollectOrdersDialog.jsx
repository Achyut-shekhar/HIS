// Collect a visit's unpaid orders (POST /opd/visits/:id/order-payment), in the
// cashier's own open session: the items with their amounts, all ticked; the
// patient may decline some, so unticking one lowers the total (the items left
// unticked stay on Orders due). The mode (Cash, Card or UPI) and, for Card and
// UPI, the reference.
//
// - The server works out the amount from the ticked items; the dialog sends
//   the ticked ids and the amount it showed (expectedAmountPaise). If an
//   amount changed meanwhile, the server refuses (409 amount_changed): nothing
//   is taken, and the dialog shows the list as read again.
// - One Idempotency-Key per attempt; it changes when the ticks, mode or
//   reference change (a different body is a different attempt). Retry after
//   "Not sure this was taken" sends the same key.
// - A consultation fee priced late (row.fee) is one more tickable line, sent as includeFee.
// - Taken: the receipt opens, listing the items it pays.
import { useRef, useState } from "react";
import { Alert, Anchor, Button, Checkbox, Group, Modal, Radio, Stack, Text, TextInput, Title } from "@mantine/core";
import { Link } from "react-router";
import { orderPaymentRequest } from "@his/shared/contracts/orders";
import { PAYMENT_MODES } from "@his/shared/contracts/billing";
import { MAX_REFERENCE_LENGTH } from "@his/shared/billing-limits";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { isAttemptKey, newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { formatRupees, Money } from "../../../shared/Money.jsx";
import { useCollectOrderPayment } from "../payments.queries.js";
import { PAYMENT_MODE_WORDS, orderPaymentRefusalText, REFERENCE_HINT } from "../words.js";
import { sumPaise } from "./cashier-money.js";

const READ_AGAIN = new Set([PROBLEM.DISCOUNT_PENDING, PROBLEM.AMOUNT_CHANGED, PROBLEM.ALREADY_PAID, PROBLEM.INVALID_STATE, PROBLEM.NOT_FOUND, PROBLEM.NO_OPEN_SESSION, PROBLEM.SESSION_STALE, PROBLEM.ITEM_CANCELLED]);

/** row: a row of Orders due (read again live by the page). onCollected({ receipt }); onStale(): read the list (and session) again. */
export function CollectOrdersDialog({ row, onClose, onCollected, onStale }) {
  const collect = useCollectOrderPayment();
  const keyRef = useRef(newAttemptKey());
  const [mode, setMode] = useState("CASH");
  const [reference, setReference] = useState("");
  const [unticked, setUnticked] = useState(() => new Set());
  const [errors, setErrors] = useState({});
  const [changed, setChanged] = useState(false);
  const [feeLeft, setFeeLeft] = useState(false);
  const pending = collect.isPending;
  const needsReference = mode === "CARD" || mode === "UPI";
  const payable = (i) => i.payablePaise ?? i.amountPaise;
  // An item discounted to nothing is not collected here (the server refuses a free line); it has nothing to pay.
  const items = (row?.items ?? []).filter((i) => payable(i) > 0);
  // A line with a discount awaiting approval cannot be collected: it is shown, not tickable (M2).
  const awaiting = (i) => i.discount?.status === "PENDING";
  const ticked = items.filter((i) => !unticked.has(i.id) && !awaiting(i));
  // A consultation fee priced late is collected with the items (includeFee), unless its discount is awaiting approval.
  const fee = row?.fee ?? null;
  const feeAwaiting = fee?.discount?.status === "PENDING";
  const feeOn = fee !== null && !feeAwaiting && !feeLeft;
  const total = sumPaise([...ticked.map(payable), ...(feeOn ? [fee.payablePaise] : [])]);

  function touched() {
    keyRef.current = newAttemptKey(); // another body is another attempt
    collect.reset();
  }

  function send(body) {
    collect.mutate(
      { visitId: row.visitId, body, idempotencyKey: keyRef.current },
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
    if (ticked.length === 0 && !feeOn) {
      setErrors({ items: "Tick at least one item, or close this window." });
      return;
    }
    const parsed = orderPaymentRequest.safeParse({ orderItemIds: ticked.map((i) => i.id), includeFee: feeOn, mode, reference: needsReference ? reference : null, expectedAmountPaise: total });
    if (!parsed.success) {
      const found = {};
      for (const i of parsed.error.issues) found[i.path[0] ?? "mode"] ??= i.message;
      setErrors(found);
      return;
    }
    setErrors({});
    setChanged(false);
    send(parsed.data);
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
          Collect for tests and procedures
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
            <Text size="sm">{row.doctor?.fullName}</Text>
          </div>
          <Checkbox.Group label="Items the patient pays for now" error={errors.items} value={ticked.map((i) => i.id)} onChange={(ids) => {
            setUnticked(new Set(items.filter((i) => !awaiting(i) && !ids.includes(i.id)).map((i) => i.id)));
            setErrors({});
            setChanged(false);
            touched();
          }}>
            <Stack gap="xs" mt={4}>
              {items.map((i) => (
                <Checkbox
                  key={i.id}
                  value={i.id}
                  disabled={pending || awaiting(i)}
                  label={
                    <>
                      {i.name} (<Money paise={payable(i)} />)
                      {i.discount?.status === "APPROVED" && (
                        <Text span size="xs" c="dimmed">
                          {" "}
                          after a discount of <Money paise={i.discount.amountPaise} /> on <Money paise={i.amountPaise} />
                        </Text>
                      )}
                      {awaiting(i) && (
                        <Text span size="xs" c="orange.8">
                          {" "}
                          Discount awaiting approval
                        </Text>
                      )}
                    </>
                  }
                />
              ))}
            </Stack>
          </Checkbox.Group>
          {fee && (
            <Checkbox
              label={
                <>
                  {fee.name} (<Money paise={fee.payablePaise} />)
                  {feeAwaiting && (
                    <Text span size="xs" c="orange.8">
                      {" "}
                      Discount awaiting approval
                    </Text>
                  )}
                </>
              }
              checked={feeOn}
              disabled={pending || feeAwaiting}
              onChange={(e) => {
                setFeeLeft(!e.currentTarget.checked);
                setErrors({});
                setChanged(false);
                touched();
              }}
            />
          )}
          <Text size="xs" c="dimmed">
            Items left unticked stay on Orders due until they are paid or the doctor cancels them.
          </Text>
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
            error={errors.mode}
            onChange={(value) => {
              setMode(value);
              setErrors({});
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
              error={errors.reference ?? serverReference}
              disabled={pending}
              data-autofocus
              onChange={(e) => {
                setReference(e.currentTarget.value);
                setErrors((x) => ({ ...x, reference: undefined }));
                touched();
              }}
            />
          )}
          {errors.expectedAmountPaise && (
            <Alert color="red" role="alert">
              {errors.expectedAmountPaise}
            </Alert>
          )}
          {changed && err?.code === PROBLEM.AMOUNT_CHANGED && (
            <Alert color="orange" title="The amounts have changed" role="alert">
              <Text size="sm">Nothing was taken. The list above shows the amounts now ({formatRupees(total)} for the ticked items). Tell the patient, then collect again.</Text>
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
          {err && !uncertain && err.code !== PROBLEM.AMOUNT_CHANGED && err.code !== PROBLEM.VALIDATION_FAILED && (
            <Alert color="red" role="alert">
              <Stack gap="xs">
                <Text size="sm">{orderPaymentRefusalText(err)}</Text>
                {isAttemptKey(receiptId) && (
                  <Anchor component={Link} to={`/billing/cashier/receipts/${receiptId}`}>
                    Open the receipt
                  </Anchor>
                )}
              </Stack>
            </Alert>
          )}
          {err?.code === PROBLEM.VALIDATION_FAILED && !serverReference && (
            <Alert color="red" role="alert">
              {orderPaymentRefusalText(err)}
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" loading={pending} disabled={ticked.length === 0 && !feeOn} data-autofocus={needsReference ? undefined : true}>
              Collect {formatRupees(total)}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
