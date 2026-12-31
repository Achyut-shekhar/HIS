// Open my cashier session (POST /billing/cashier-sessions): the counter's
// name and the cash in the drawer to start with. A cashier has at most one
// open session; its business date is the hospital date it opens on. One
// Idempotency-Key per attempt, so a retry never opens a second one.
import { useState } from "react";
import { Alert, Button, Card, Group, Stack, Text, TextInput, Title } from "@mantine/core";
import { openCashierSessionRequest } from "@his/shared/contracts/billing";
import { MAX_REFERENCE_LENGTH } from "@his/shared/billing-limits";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { useOpenSession } from "../payments.queries.js";
import { sessionRefusalText } from "../words.js";
import { readRupees } from "./cashier-money.js";

/** onStale(): read my session again (one is already open). */
export function OpenSessionForm({ onStale }) {
  const open = useOpenSession();
  const [key] = useState(() => newAttemptKey());
  const [counterName, setCounterName] = useState("");
  const [float, setFloat] = useState("");
  const [errors, setErrors] = useState({});
  const pending = open.isPending;
  const reading = readRupees(float);

  function send(body) {
    open.mutate(
      { body, idempotencyKey: key },
      {
        onError: (err) => {
          if (err.code === PROBLEM.SESSION_OPEN) onStale();
        },
      },
    );
  }

  function submit() {
    if (pending) return;
    open.reset();
    const found = {};
    if (!reading.ok) found.openingFloatPaise = reading.message ?? "Type the cash in the drawer now, in rupees (0 if none)";
    const parsed = openCashierSessionRequest.safeParse({ counterName, openingFloatPaise: reading.ok ? reading.paise : 0 });
    if (!parsed.success) for (const i of parsed.error.issues) found[i.path[0] ?? "counterName"] ??= i.message;
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    send(parsed.data);
  }

  const err = open.error;
  const serverFields = err?.code === PROBLEM.VALIDATION_FAILED ? Object.fromEntries(err.errors.map((e) => [e.field, e.message])) : {};
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <Card withBorder maw={560}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Title order={3} size="h4">
            Open your session
          </Title>
          <Text size="sm" c="dimmed">
            Fees are collected only inside your own open session. Count the cash in the drawer before you start.
          </Text>
          <TextInput
            label="Counter name"
            description="For example OPD counter 1"
            name="counterName"
            withAsterisk
            autoComplete="off"
            maxLength={MAX_REFERENCE_LENGTH}
            value={counterName}
            error={errors.counterName ?? serverFields.counterName}
            disabled={pending}
            data-autofocus
            onChange={(e) => {
              const { value } = e.currentTarget;
              setCounterName(value);
              setErrors((x) => ({ ...x, counterName: undefined }));
            }}
          />
          <TextInput
            label="Opening cash (rupees)"
            description={reading.ok ? `Reads as ${reading.text}` : "The cash in the drawer now, e.g. 500, or 0"}
            name="openingFloatPaise"
            withAsterisk
            inputMode="decimal"
            autoComplete="off"
            value={float}
            error={errors.openingFloatPaise ?? serverFields.openingFloatPaise}
            disabled={pending}
            onChange={(e) => {
              const { value } = e.currentTarget;
              setFloat(value);
              setErrors((x) => ({ ...x, openingFloatPaise: undefined }));
            }}
          />
          {uncertain && (
            <Alert color="orange" title="Not sure the session was opened" role="alert">
              <Stack gap="xs">
                <Text size="sm">The answer did not arrive. Retry will not open a second session.</Text>
                {describeError(err).reference && <Text size="xs">Reference for IT: {describeError(err).reference}</Text>}
                <Group>
                  <Button size="xs" onClick={() => open.variables && send(open.variables.body)}>
                    Retry
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}
          {err && !uncertain && err.code !== PROBLEM.VALIDATION_FAILED && (
            <Alert color="red" role="alert">
              {sessionRefusalText(err)}
            </Alert>
          )}
          <Group>
            <Button type="submit" loading={pending}>
              Open session
            </Button>
          </Group>
        </Stack>
      </form>
    </Card>
  );
}
