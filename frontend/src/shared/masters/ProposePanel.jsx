// The foot of every masters form: an optional note for the approver, Check (validates without
// saving), and the button that sends the change for approval.
//
// - The Idempotency-Key is made when the panel mounts and kept for every send of that attempt (a retry
//   after "Not sure this was saved" never makes a second request); it is replaced after a saved change.
// - `change` is what the form built (null while it cannot be built yet). The body is { note, change }.
// - A refused Check or Send shows its words, and hands the fields at fault to `onFieldErrors`
//   ({ "ranges[0].low": words }), which the form shows beside its fields.
import { useRef, useState } from "react";
import { Alert, Button, Code, Group, Stack, Text, Textarea } from "@mantine/core";
import { Link } from "react-router";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../attempt-key.js";
import { describeError } from "../errors.js";
import { canonPath, masterRefusalText, pathErrors } from "./words.js";

const FIELD_CODES = new Set([PROBLEM.VALIDATION_FAILED, PROBLEM.RULE_VIOLATED]);

// Paths no form field shows: the server's own sentence for them is printed under the panel.
const UNPLACED = new Set(["", "change", "serviceId", "definitionId"]);
const unplacedMessages = (err) =>
  FIELD_CODES.has(err?.code)
    ? [...new Set((err.errors ?? []).filter((e) => UNPLACED.has(canonPath(e.path ?? e.field)) && e.message).map((e) => e.message))]
    : [];

export function ProposePanel({ change, check, propose, defaultNote = "", submitLabel = "Send for approval", onFieldErrors = () => {}, onSent, disabled = false }) {
  const [note, setNote] = useState(defaultNote);
  const [checked, setChecked] = useState(false);
  const [sent, setSent] = useState(null);
  const keyRef = useRef(null);
  if (keyRef.current === null) keyRef.current = newAttemptKey();
  const error = propose.error ?? check.error;
  const busy = propose.isPending || check.isPending;

  const body = () => {
    const text = note.trim().replace(/\s+/g, " ");
    return { note: text === "" ? null : text, change };
  };
  function runCheck() {
    if (!change || busy) return;
    setChecked(false);
    propose.reset();
    // mutateAsync, not mutate(..., { onSuccess }): a per-call callback is dropped when the parent re-keys or unmounts this panel after
    // the answer, and the outcome would never show. The promise still settles, and the parent's setters are the ones that matter.
    check.mutateAsync(body()).then(
      () => {
        onFieldErrors({});
        setChecked(true);
      },
      (err) => onFieldErrors(FIELD_CODES.has(err.code) ? pathErrors(err) : {}),
    );
  }
  function send() {
    if (!change || busy) return;
    setChecked(false);
    check.reset();
    propose.mutateAsync({ body: body(), idempotencyKey: keyRef.current }).then(
      (answer) => {
        onFieldErrors({});
        keyRef.current = newAttemptKey();
        setSent(answer);
        onSent?.(answer);
      },
      (err) => onFieldErrors(FIELD_CODES.has(err.code) ? pathErrors(err) : {}),
    );
  }

  if (sent) {
    return (
      <Alert color="green" role="status" title="Sent for approval">
        <Text size="sm">A second person decides before anything changes. You can follow it, or withdraw it, in My requests.</Text>
        <Group mt="xs">
          <Button component={Link} to="/approvals/mine" size="xs" variant="light">
            My requests
          </Button>
        </Group>
      </Alert>
    );
  }
  const uncertain = error && (RETRYABLE.includes(error.code) || error.status >= 500);
  const { reference } = error ? describeError(error) : { reference: null };
  return (
    <Stack gap="xs">
      <Textarea
        label="Note for the approver"
        description="Optional, 3 to 500 characters. Say why, for example Approve as they are."
        value={note}
        onChange={(e) => {
          const { value } = e.currentTarget;
          setNote(value);
          setChecked(false);
        }}
        maxLength={500}
        autosize
        minRows={2}
        disabled={busy || disabled}
      />
      {error && (
        <Alert color={uncertain ? "orange" : "red"} role="alert" title={uncertain ? "Not sure this was saved" : undefined}>
          <Text size="sm">{masterRefusalText(error)}</Text>
          {unplacedMessages(error).map((m) => (
            <Text size="sm" key={m}>
              {m}
            </Text>
          ))}
          {uncertain && <Text size="sm">Send again: it will not make a second request.</Text>}
          {reference && (
            <Text size="xs" mt={4}>
              Reference for IT: <Code>{reference}</Code>
            </Text>
          )}
        </Alert>
      )}
      {checked && (
        <Alert color="green" role="status">
          Checked: nothing is wrong with this change.
        </Alert>
      )}
      <Group>
        <Button variant="default" onClick={runCheck} loading={check.isPending} disabled={!change || busy || disabled}>
          Check
        </Button>
        <Button onClick={send} loading={propose.isPending} disabled={!change || check.isPending || disabled}>
          {uncertain ? "Send again" : submitLabel}
        </Button>
      </Group>
    </Stack>
  );
}
