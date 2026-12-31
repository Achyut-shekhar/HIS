// Discharge 1: advise discharge with the expected departure, change it, or withdraw the advice with a reason. The advice time and the clock
// are the server's. Withdrawn advice stays on record, struck through.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import {
  ADVICE_NOTE_MAX,
  ADVICE_REASON_MIN,
  ADVICE_STATUS_LABELS,
  adviseDischargeRequest,
  changeExpectedDepartureRequest,
  expectedDepartureProblem,
  EXPECTED_DEPARTURE_PROBLEM_TEXT,
  withdrawAdviceRequest,
} from "@his/shared/contracts/discharge";
import { fieldErrors } from "../../../shared/errors.js";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { hospitalLocalNow, localToInstant } from "../times.js";
import { useAdviseDischarge, useChangeExpectedDeparture, useWithdrawAdvice } from "./discharge.queries.js";
import { dischargeRefusalText } from "./words.js";

const firstIssue = (error) => Object.fromEntries(error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]).reverse());

function ExpectedField({ value, onChange, error, disabled }) {
  return (
    <TextInput
      type="datetime-local"
      label="Expected departure"
      description="Date and time the patient is expected to leave (not more than 7 days ahead)"
      value={value}
      error={error}
      disabled={disabled}
      onChange={(e) => onChange(e.currentTarget.value)}
      withAsterisk
    />
  );
}

function AdviseForm({ admissionId }) {
  const advise = useAdviseDischarge(admissionId);
  const attempt = useAttemptKey();
  const [expected, setExpected] = useState(hospitalLocalNow());
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  function submit() {
    advise.reset();
    const at = localToInstant(expected);
    const parsed = adviseDischargeRequest.safeParse({ expectedDepartureAt: at, note: note.trim() || null });
    if (!parsed.success) return setErrors(firstIssue(parsed.error));
    const problem = expectedDepartureProblem(parsed.data.expectedDepartureAt, new Date().toISOString());
    if (problem) return setErrors({ expectedDepartureAt: EXPECTED_DEPARTURE_PROBLEM_TEXT[problem] });
    setErrors({});
    advise.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => attempt.renew() });
  }
  const shown = { ...(advise.error?.code === "validation_failed" ? fieldErrors(advise.error) : {}), ...errors };
  return (
    <Stack gap="sm">
      <Text size="sm">Nobody has advised discharge for this patient yet.</Text>
      <ExpectedField value={expected} onChange={setExpected} error={shown.expectedDepartureAt} disabled={advise.isPending} />
      <Textarea label="Note (optional)" value={note} maxLength={ADVICE_NOTE_MAX} disabled={advise.isPending} error={shown.note} onChange={(e) => setNote(e.currentTarget.value)} autosize minRows={2} />
      {advise.error && (
        <Alert color="red" role="alert">
          {dischargeRefusalText(advise.error)}
        </Alert>
      )}
      <Group>
        <Button loading={advise.isPending} onClick={submit}>
          Advise discharge
        </Button>
      </Group>
    </Stack>
  );
}

function ChangeForm({ advice, onClose }) {
  const change = useChangeExpectedDeparture(advice.id);
  const [expected, setExpected] = useState(hospitalLocalNow(new Date(advice.expectedDepartureAt)));
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  function submit() {
    change.reset();
    const parsed = changeExpectedDepartureRequest.safeParse({ version: advice.version, expectedDepartureAt: localToInstant(expected), reason: reason.trim() || null });
    if (!parsed.success) return setErrors(firstIssue(parsed.error));
    const problem = expectedDepartureProblem(parsed.data.expectedDepartureAt, new Date().toISOString());
    if (problem) return setErrors({ expectedDepartureAt: EXPECTED_DEPARTURE_PROBLEM_TEXT[problem] });
    setErrors({});
    change.mutate({ body: parsed.data }, { onSuccess: onClose });
  }
  return (
    <Stack gap="sm" aria-label="Change the expected departure">
      <ExpectedField value={expected} onChange={setExpected} error={errors.expectedDepartureAt} disabled={change.isPending} />
      <Textarea label="Reason (optional)" value={reason} maxLength={ADVICE_NOTE_MAX} disabled={change.isPending} onChange={(e) => setReason(e.currentTarget.value)} autosize minRows={2} />
      {change.error && (
        <Alert color="red" role="alert">
          {dischargeRefusalText(change.error)}
        </Alert>
      )}
      <Group>
        <Button loading={change.isPending} onClick={submit}>
          Save the new time
        </Button>
        <Button variant="subtle" color="gray" onClick={onClose} disabled={change.isPending}>
          Cancel
        </Button>
      </Group>
    </Stack>
  );
}

function WithdrawForm({ advice, onClose }) {
  const withdraw = useWithdrawAdvice(advice.id);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  function submit() {
    withdraw.reset();
    const parsed = withdrawAdviceRequest.safeParse({ version: advice.version, reason: reason.trim() });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    withdraw.mutate({ body: parsed.data }, { onSuccess: onClose });
  }
  return (
    <Stack gap="sm" aria-label="Withdraw the advice">
      <Textarea
        label="Why is the patient not fit to leave?"
        description={`At least ${ADVICE_REASON_MIN} characters`}
        value={reason}
        error={error}
        disabled={withdraw.isPending}
        onChange={(e) => setReason(e.currentTarget.value)}
        autosize
        minRows={2}
        withAsterisk
      />
      {withdraw.error && (
        <Alert color="red" role="alert">
          {dischargeRefusalText(withdraw.error)}
        </Alert>
      )}
      <Group>
        <Button color="red" loading={withdraw.isPending} onClick={submit}>
          Withdraw advice
        </Button>
        <Button variant="subtle" color="gray" onClick={onClose} disabled={withdraw.isPending}>
          Cancel
        </Button>
      </Group>
    </Stack>
  );
}

export function AdvicePanel({ discharge }) {
  const [mode, setMode] = useState(null); // null | "change" | "withdraw"
  const { advice, adviceHistory, clock, youCan, status } = discharge;
  return (
    <Card withBorder aria-label="Discharge advice">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Discharge advice
        </Title>
        {advice ? (
          <>
            <Group gap="xs">
              <Badge color="teal">Fit for discharge</Badge>
              <Text size="sm">
                Advised {formatInstant(advice.adviceAt)} by {advice.advisedBy.fullName}. Expected departure {formatInstant(advice.expectedDepartureAt)}.
              </Text>
            </Group>
            {clock && <Text size="sm">Advice to {discharge.end ? "departure" : "now"}: {clock.text}</Text>}
            {advice.note && <Text size="sm">Note: {advice.note}</Text>}
            {advice.changes.length > 0 && (
              <Text size="xs" c="dimmed">
                Expected time changed {advice.changes.length} time{advice.changes.length === 1 ? "" : "s"}; the first advice time is kept.
              </Text>
            )}
            {mode === null && (youCan.change || youCan.withdraw) && (
              <Group>
                {youCan.change && (
                  <Button variant="default" onClick={() => setMode("change")}>
                    Change expected departure
                  </Button>
                )}
                {youCan.withdraw && (
                  <Button variant="default" color="red" onClick={() => setMode("withdraw")}>
                    Withdraw advice
                  </Button>
                )}
              </Group>
            )}
            {mode === "change" && <ChangeForm advice={advice} onClose={() => setMode(null)} />}
            {mode === "withdraw" && <WithdrawForm advice={advice} onClose={() => setMode(null)} />}
          </>
        ) : youCan.advise ? (
          <AdviseForm admissionId={discharge.admissionId} />
        ) : (
          <Text size="sm">{status === "IN_WARD" ? "Discharge has not been advised." : "Discharge advice was not recorded or the stay has ended."}</Text>
        )}
        {adviceHistory.length > 0 && (
          <Stack gap={2} aria-label="Earlier advice">
            <Text size="sm" fw={600}>
              Earlier advice
            </Text>
            {adviceHistory.map((a) => (
              <Text key={a.id} size="sm" style={a.status === "WITHDRAWN" ? { textDecoration: "line-through" } : undefined}>
                {ADVICE_STATUS_LABELS[a.status]}: advised {formatInstant(a.adviceAt)} by {a.advisedBy.fullName}
                {a.withdrawal ? `; withdrawn ${formatInstant(a.withdrawal.at)} by ${a.withdrawal.by.fullName}: ${a.withdrawal.reason}` : ""}
              </Text>
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
