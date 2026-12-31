// The shell of the roster dialogs (Add shifts, Publish, Amend; slice 30): a modal form with the server's refusal in words, and for an answer that did not
// arrive "Not sure this was saved" with Retry (same body, same Idempotency-Key, so it is not done twice).
import { Alert, Button, Group, Modal, Stack, Text, Title } from "@mantine/core";
import { RETRYABLE } from "@his/shared/problems";

export function RosterDialog({ title, confirmLabel, mutation, refusalText, onSubmit, onRetry, onClose, children }) {
  const err = mutation.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <Modal
      opened
      centered
      size="lg"
      onClose={() => !mutation.isPending && onClose()}
      title={
        <Title order={4} component="span">
          {title}
        </Title>
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!mutation.isPending) onSubmit();
        }}
      >
        <Stack>
          {children}
          {err &&
            (uncertain ? (
              <Alert color="orange" title="Not sure this was saved" role="alert">
                <Stack gap="xs">
                  <Text size="sm">The answer did not arrive. Retry will not do it twice.</Text>
                  <Group>
                    <Button size="xs" onClick={onRetry}>
                      Retry
                    </Button>
                  </Group>
                </Stack>
              </Alert>
            ) : (
              <Alert color="red" role="alert">
                {refusalText(err)}
              </Alert>
            ))}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              {confirmLabel}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
