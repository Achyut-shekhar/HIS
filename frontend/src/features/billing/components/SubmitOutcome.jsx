// What a refused or failed submit shows (the same outcomes as slice 1's
// registration):
// - network trouble or a busy server: "Not sure this was saved", with Retry
//   (the same Idempotency-Key and body, so at most one request is made);
// - the key already used for another body: "Your earlier attempt was already
//   saved", with Open it and Start a new change;
// - anything else that is not a line or field error: the message, and the
//   reference IT needs for a server fault.
// Line errors (422 *_lines_invalid) and field errors (422 validation_failed)
// are shown beside their lines and fields by the form itself.
import { Alert, Button, Code, Group, Stack, Text } from "@mantine/core";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

/** Codes the form shows beside its lines and fields. */
export const IN_FORM = new Set([PROBLEM.VALIDATION_FAILED, PROBLEM.TARIFF_LINES_INVALID, PROBLEM.CATALOGUE_LINES_INVALID]);

export function SubmitOutcome({ error, pending, onRetry, onOpen, onStartNew, startNewLabel, retryRef }) {
  if (!error || IN_FORM.has(error.code)) return null;
  if (RETRYABLE.includes(error.code)) {
    return (
      <Alert color="orange" title="Not sure this was saved" role="alert">
        <Stack gap="xs">
          <Text size="sm">{describeError(error).message}</Text>
          <Text size="sm">Retry will not send a second request.</Text>
          <Group>
            <Button ref={retryRef} onClick={onRetry} loading={pending}>
              Retry
            </Button>
          </Group>
        </Stack>
      </Alert>
    );
  }
  if (error.code === PROBLEM.IDEMPOTENCY_KEY_REUSED) {
    return (
      <Alert color="blue" title="Your earlier attempt was already saved" role="alert">
        <Group>
          {error.problem?.resourceId && (
            <Button autoFocus onClick={() => onOpen(error.problem.resourceId)}>
              Open it
            </Button>
          )}
          <Button variant="default" onClick={onStartNew}>
            {startNewLabel}
          </Button>
        </Group>
      </Alert>
    );
  }
  const { message, reference } = describeError(error);
  return (
    <Alert color="red" role="alert">
      {message}
      {reference && (
        <Text size="xs" mt={4}>
          Reference for IT: <Code>{reference}</Code>
        </Text>
      )}
    </Alert>
  );
}
