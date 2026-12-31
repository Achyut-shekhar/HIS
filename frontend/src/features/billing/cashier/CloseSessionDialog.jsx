// Close my cashier session (POST /billing/cashier-sessions/:id/close): the
// totals taken by mode, the cash expected in the drawer (the opening cash
// plus the cash taken, as the server works it out), the cash counted, and a
// reason when they differ. A closed session cannot be changed or reopened.
import { useState } from "react";
import { Alert, Button, Group, Modal, Stack, Table, Text, Textarea, TextInput, Title } from "@mantine/core";
import { closeCashierSessionRequest } from "@his/shared/contracts/billing";
import { PROBLEM } from "@his/shared/problems";
import { Money } from "../../../shared/Money.jsx";
import { useCloseSession } from "../payments.queries.js";
import { PAYMENT_MODE_WORDS, sessionRefusalText } from "../words.js";
import { cashRefundsPaid, differencePaise, differenceWords, modeTotals, readRupees } from "./cashier-money.js";

const REASON_MAX = 200; // as closeCashierSessionRequest

/** The cash the server expects in the drawer. */
export const expectedCash = (session) => session.expectedCashPaise;

/** session: my open session. onClosed(closed session); onStale(): read the session again. */
export function CloseSessionDialog({ session, onClose, onClosed, onStale }) {
  const close = useCloseSession();
  const [counted, setCounted] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  const pending = close.isPending;
  const reading = readRupees(counted);
  const expected = expectedCash(session);
  const diff = reading.ok && Number.isSafeInteger(expected) ? differencePaise(reading.paise, expected) : null;
  const differs = diff !== null && diff !== 0;

  function submit() {
    if (pending) return;
    close.reset();
    if (!reading.ok) {
      setErrors({ countedCashPaise: reading.message ?? "Count the cash in the drawer and type it in rupees" });
      return;
    }
    const parsed = closeCashierSessionRequest.safeParse({
      countedCashPaise: reading.paise,
      differenceReason: differs ? reason : null,
      version: session.version,
    });
    if (!parsed.success) {
      const found = {};
      for (const i of parsed.error.issues) found[i.path[0] ?? "countedCashPaise"] ??= i.message;
      setErrors(found);
      return;
    }
    if (differs && parsed.data.differenceReason === null) {
      setErrors({ differenceReason: "Say why the counted cash is different" });
      return;
    }
    setErrors({});
    close.mutate(
      { id: session.id, body: parsed.data },
      {
        onSuccess: onClosed,
        onError: (err) => {
          if ([PROBLEM.CONFLICT, PROBLEM.INVALID_STATE, PROBLEM.NOT_FOUND].includes(err.code)) onStale();
        },
      },
    );
  }

  const err = close.error;
  const serverFields = err?.code === PROBLEM.VALIDATION_FAILED ? Object.fromEntries(err.errors.map((e) => [e.field, e.message])) : {};
  const failure = err && err.code !== PROBLEM.VALIDATION_FAILED ? sessionRefusalText(err) : null;
  const totals = modeTotals(session);
  return (
    <Modal
      opened
      onClose={() => !pending && onClose()}
      centered
      size="lg"
      title={
        <Title order={4} component="span">
          Close session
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
          <Table aria-label="Taken in this session">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Paid by</Table.Th>
                <Table.Th ta="right">Receipts</Table.Th>
                <Table.Th ta="right">Amount</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {totals.map((t) => (
                <Table.Tr key={t.mode}>
                  <Table.Td>{PAYMENT_MODE_WORDS[t.mode]}</Table.Td>
                  <Table.Td ta="right">{t.count}</Table.Td>
                  <Table.Td ta="right">
                    <Money paise={t.amountPaise} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Group justify="space-between">
            <Text size="sm">Opening cash</Text>
            <Money paise={session.openingFloatPaise} />
          </Group>
          {cashRefundsPaid(session) > 0 && (
            <Group justify="space-between">
              <Text size="sm">Cash refunds paid out (taken off the expected cash)</Text>
              <Money paise={cashRefundsPaid(session)} aria-label="Cash refunds paid out" />
            </Group>
          )}
          <Group justify="space-between">
            <Text fw={700}>Expected cash in the drawer</Text>
            <Money paise={expected} fw={700} aria-label="Expected cash in the drawer" />
          </Group>
          <TextInput
            label="Counted cash (rupees)"
            description={reading.ok ? `Reads as ${reading.text}` : "Count the cash in the drawer, e.g. 2500 or 2500.50"}
            name="countedCashPaise"
            withAsterisk
            inputMode="decimal"
            autoComplete="off"
            value={counted}
            error={errors.countedCashPaise ?? serverFields.countedCashPaise}
            disabled={pending}
            data-autofocus
            onChange={(e) => {
              const { value } = e.currentTarget;
              setCounted(value);
              setErrors((x) => ({ ...x, countedCashPaise: undefined }));
            }}
          />
          {diff !== null && (
            <Text fw={600} c={differs ? "orange.8" : "green.9"} role="status">
              {differenceWords(diff)}
            </Text>
          )}
          {differs && (
            <Textarea
              label="Why is it different?"
              name="differenceReason"
              withAsterisk
              autosize
              minRows={2}
              maxLength={REASON_MAX}
              value={reason}
              error={errors.differenceReason ?? serverFields.differenceReason}
              disabled={pending}
              onChange={(e) => {
                const { value } = e.currentTarget;
                setReason(value);
                setErrors((x) => ({ ...x, differenceReason: undefined }));
              }}
            />
          )}
          {failure && (
            <Alert color="red" role="alert">
              {failure}
            </Alert>
          )}
          <Text size="sm" c="dimmed">
            A closed session cannot be changed or opened again. To collect more fees after closing, open a new session.
          </Text>
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={pending}>
              Keep it open
            </Button>
            <Button type="submit" color="red" loading={pending}>
              Close session
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
