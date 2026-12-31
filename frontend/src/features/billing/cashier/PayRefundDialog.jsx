// Pay an approved refund out of my own open session (POST
// /billing/refunds/:id/pay): Cash, Card or UPI and, for Card and UPI, the
// reference. The amount is the refund's own, never typed. Paid: the refund
// voucher opens. One Idempotency-Key per attempt, changed when the mode or
// reference changes; Retry after "Not sure this was paid" sends the same key.
import { useRef, useState } from "react";
import { Alert, Button, Group, Modal, Radio, Stack, Text, TextInput, Title } from "@mantine/core";
import { PAYMENT_MODES } from "@his/shared/contracts/billing";
import { MAX_REFERENCE_LENGTH } from "@his/shared/billing-limits";
import { REFUND_PAYEE_NAME_MAX, REFUND_PAYEE_RELATION_MAX } from "@his/shared/stay-end-rules";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { formatRupees, Money } from "../../../shared/Money.jsx";
import { usePayRefund } from "../adjustments.queries.js";
import { refundForWords } from "../refund-subject.js";
import { PAYMENT_MODE_WORDS, refundPayRefusalText, refundReasonWords, REFERENCE_HINT } from "../words.js";

const READ_AGAIN = new Set([PROBLEM.INVALID_STATE, PROBLEM.CONFLICT, PROBLEM.NOT_FOUND, PROBLEM.NO_OPEN_SESSION, PROBLEM.SESSION_STALE]);

/** refund: a row of Refunds to pay. onPaid({ refund }); onStale(): read the list (and session) again. */
export function PayRefundDialog({ refund, onClose, onPaid, onStale }) {
  const pay = usePayRefund();
  const keyRef = useRef(newAttemptKey());
  const [mode, setMode] = useState("CASH");
  const [reference, setReference] = useState("");
  const [payeeName, setPayeeName] = useState("");
  const [payeeRelation, setPayeeRelation] = useState("");
  const [errors, setErrors] = useState({});
  // A refund of the credit left over (bound to a final bill) with no payee yet: after a death the cashier names the relative it is paid to.
  const askPayee = Boolean(refund.finalBillId) && !refund.payee;
  const pending = pay.isPending;
  const needsReference = mode === "CARD" || mode === "UPI";

  function touched() {
    keyRef.current = newAttemptKey();
    pay.reset();
  }

  function send(body) {
    pay.mutate(
      { id: refund.id, body, idempotencyKey: keyRef.current },
      {
        onSuccess: onPaid,
        onError: (err) => {
          if (READ_AGAIN.has(err.code)) onStale();
        },
      },
    );
  }

  function submit() {
    if (pending) return;
    const ref = reference.trim();
    if (needsReference && ref === "") {
      setErrors({ reference: "Type the reference number" });
      return;
    }
    const name = payeeName.trim();
    const relation = payeeRelation.trim();
    if (askPayee && (name === "") !== (relation === "")) {
      setErrors({ payee: "Enter both the relative's name and the relation, or leave both empty" });
      return;
    }
    setErrors({});
    send({ version: refund.version, mode, reference: needsReference ? ref : null, ...(askPayee && name !== "" ? { payeeName: name, payeeRelation: relation } : {}) });
  }

  const err = pay.error;
  const serverReference = err?.code === PROBLEM.VALIDATION_FAILED ? err.errors?.find((e) => e.field === "reference")?.message : undefined;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <Modal
      opened
      onClose={() => !pending && onClose()}
      centered
      title={
        <Title order={4} component="span">
          Pay refund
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
            <Text fw={700}>{refund.patient?.fullName}</Text>
            <Text size="sm" c="dimmed">
              UHID{" "}
              <Text span ff="monospace" inherit>
                {formatUhid(refund.patient?.uhid)}
              </Text>
            </Text>
            <Text size="sm">
              {refundForWords(refund)}, {refundReasonWords(refund.reason?.code)}
            </Text>
          </div>
          <div>
            <Text size="sm" c="dimmed">
              Refund to pay
            </Text>
            <Money paise={refund.amountPaise} fz={32} fw={800} aria-label="Refund to pay" />
          </div>
          <Radio.Group
            label="Paid back by"
            name="mode"
            withAsterisk
            value={mode}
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
          {mode === "CASH" && (
            <Text size="xs" c="dimmed">
              Cash comes out of your drawer: it is taken off your expected cash when you close the session.
            </Text>
          )}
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
          {askPayee && (
            <Stack gap="xs">
              <Text size="xs" c="dimmed">
                If the patient has died, name the relative the refund is paid to.
              </Text>
              <Group grow align="flex-start">
                <TextInput
                  label="Paid to (name)"
                  name="payeeName"
                  autoComplete="off"
                  maxLength={REFUND_PAYEE_NAME_MAX}
                  value={payeeName}
                  error={errors.payee}
                  disabled={pending}
                  onChange={(e) => {
                    setPayeeName(e.currentTarget.value);
                    setErrors((x) => ({ ...x, payee: undefined }));
                    touched();
                  }}
                />
                <TextInput
                  label="Relation"
                  name="payeeRelation"
                  autoComplete="off"
                  maxLength={REFUND_PAYEE_RELATION_MAX}
                  value={payeeRelation}
                  disabled={pending}
                  onChange={(e) => {
                    setPayeeRelation(e.currentTarget.value);
                    setErrors((x) => ({ ...x, payee: undefined }));
                    touched();
                  }}
                />
              </Group>
            </Stack>
          )}
          {uncertain && (
            <Alert color="orange" title="Not sure this was paid" role="alert">
              <Stack gap="xs">
                <Text size="sm">The answer did not arrive. Retry will not pay the refund twice.</Text>
                {describeError(err).reference && <Text size="xs">Reference for IT: {describeError(err).reference}</Text>}
                <Group>
                  <Button size="xs" onClick={() => pay.variables && send(pay.variables.body)}>
                    Retry
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}
          {err && !uncertain && err.code !== PROBLEM.VALIDATION_FAILED && (
            <Alert color="red" role="alert">
              {refundPayRefusalText(err)}
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" loading={pending}>
              Pay {formatRupees(refund.amountPaise)}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
