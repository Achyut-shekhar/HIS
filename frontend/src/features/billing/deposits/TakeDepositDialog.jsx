// Take a deposit (POST /billing/deposits) against a live admission, in the cashier's own open session: the amount
// (typed in rupees, sent as paise), the mode (Cash, Card or UPI) and, for Card and UPI, the reference number. The
// minimum, the balance and everything else are the server's: nothing but the typed amount is sent.
// One Idempotency-Key per attempt (a changed body is a new attempt): Retry after "Not sure this was taken" never
// takes a second deposit. Taken: the deposit receipt opens.
import { useRef, useState } from "react";
import { Alert, Button, Group, Modal, Radio, Stack, Text, TextInput, Title } from "@mantine/core";
import { takeDepositRequest } from "@his/shared/contracts/billing-deposits";
import { PAYMENT_MODES } from "@his/shared/contracts/billing";
import { MAX_REFERENCE_LENGTH } from "@his/shared/billing-limits";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { readRupees } from "../cashier/cashier-money.js";
import { SignedMoney } from "../ip-bill/signed-money.jsx";
import { useTakeDeposit } from "../deposits.queries.js";
import { depositRefusalText, depositStatusLine, PAYMENT_MODE_WORDS, REFERENCE_HINT } from "../words.js";

/**
 * admission: { admissionId, admissionNo, patient: { fullName, uhid }, depositStatus?, shortByPaise?, balancePaise? } (a list row or the
 * admission's deposit answer, shaped by the caller). onTaken({ receipt, balance }); onStale(): read the screen again.
 */
export function TakeDepositDialog({ admission, onClose, onTaken, onStale }) {
  const take = useTakeDeposit();
  const keyRef = useRef(newAttemptKey());
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("CASH");
  const [reference, setReference] = useState("");
  const [errors, setErrors] = useState({});
  const pending = take.isPending;
  const needsReference = mode === "CARD" || mode === "UPI";
  const reading = readRupees(amount);

  function touched() {
    keyRef.current = newAttemptKey();
    take.reset();
  }

  function send(body) {
    take.mutate(
      { body, idempotencyKey: keyRef.current },
      {
        onSuccess: onTaken,
        onError: (err) => {
          if ([PROBLEM.NO_OPEN_SESSION, PROBLEM.SESSION_STALE, PROBLEM.DEPOSIT_NOT_ALLOWED, PROBLEM.NOT_FOUND].includes(err.code)) onStale?.();
        },
      },
    );
  }

  function submit() {
    if (pending) return;
    const found = {};
    if (!reading.ok) found.amountPaise = reading.message ?? "Type the amount in rupees, e.g. 5000";
    const parsed = takeDepositRequest.safeParse({
      admissionId: admission.admissionId,
      amountPaise: reading.ok ? reading.paise : 0,
      mode,
      reference: needsReference ? reference.trim() : null,
    });
    if (!parsed.success) for (const i of parsed.error.issues) found[i.path[0] ?? "mode"] ??= i.message;
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    send(parsed.data);
  }

  const err = take.error;
  const serverFields = err?.code === PROBLEM.VALIDATION_FAILED ? Object.fromEntries(err.errors.map((e) => [e.field, e.message])) : {};
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const refused = err && !uncertain && err.code !== PROBLEM.VALIDATION_FAILED ? depositRefusalText(err) : null;
  return (
    <Modal
      opened
      onClose={() => !pending && onClose()}
      centered
      title={
        <Title order={4} component="span">
          Take deposit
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
            <Text fw={700}>{admission.patient?.fullName}</Text>
            <Text size="sm" c="dimmed">
              IP number{" "}
              <Text span ff="monospace" inherit>
                {admission.admissionNo}
              </Text>
              , UHID{" "}
              <Text span ff="monospace" inherit>
                {formatUhid(admission.patient?.uhid)}
              </Text>
            </Text>
            {admission.depositStatus && <Text size="sm">Deposit: {depositStatusLine(admission.depositStatus, admission.shortByPaise)}</Text>}
            {Number.isSafeInteger(admission.balancePaise) && (
              <Text size="sm">
                Balance now <SignedMoney paise={admission.balancePaise} />
              </Text>
            )}
          </div>
          <TextInput
            label="Amount (rupees)"
            description={reading.ok ? `Reads as ${reading.text}` : "The deposit being taken now, e.g. 5000"}
            name="amountPaise"
            withAsterisk
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            error={errors.amountPaise ?? serverFields.amountPaise}
            disabled={pending}
            data-autofocus
            onChange={(e) => {
              setAmount(e.currentTarget.value);
              setErrors((x) => ({ ...x, amountPaise: undefined }));
              touched();
            }}
          />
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
              error={errors.reference ?? serverFields.reference}
              disabled={pending}
              onChange={(e) => {
                setReference(e.currentTarget.value);
                setErrors((x) => ({ ...x, reference: undefined }));
                touched();
              }}
            />
          )}
          {uncertain && (
            <Alert color="orange" title="Not sure this was taken" role="alert">
              <Stack gap="xs">
                <Text size="sm">The answer did not arrive. Retry will not take the deposit twice.</Text>
                {describeError(err).reference && <Text size="xs">Reference for IT: {describeError(err).reference}</Text>}
                <Group>
                  <Button size="xs" onClick={() => take.variables && send(take.variables.body)}>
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
              {reading.ok ? `Take deposit of ${reading.text}` : "Take deposit"}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
