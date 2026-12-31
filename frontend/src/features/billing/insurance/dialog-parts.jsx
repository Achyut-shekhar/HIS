// Parts shared by the insurance dialogs: the modal shell, the buttons, the refusal of a write ("Not sure this was saved" with Retry when the answer did
// not arrive; the same Idempotency-Key is sent again, so it is never done twice), and a small helper that turns zod issues into field messages.
import { Alert, Button, Group, Modal, Stack, Text, Title } from "@mantine/core";
import { RETRYABLE } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { insuranceWords } from "./words.js";

export const issuesOf = (error) => Object.fromEntries(error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]).reverse());

export function Shell({ title, onClose, pending, size, children }) {
  return (
    <Modal
      opened
      centered
      size={size}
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

export function Buttons({ onClose, pending, label }) {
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

/** The refusal of a write, or "Not sure this was saved" with Retry. */
export function Outcome({ mutation, onRetry }) {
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
  return (
    <Alert color="red" role="alert">
      <Text size="sm">{insuranceWords(err)}</Text>
    </Alert>
  );
}
