// The one-time password of a new login or a password reset, shown once
// (D4): large, with a copy button, and "Give this to the person in private.
// It is not shown again." It comes from a mutation's result (gcTime 0); on
// Done the caller resets that mutation, and the password is gone from memory.
// Only Done closes it, so a stray click or Esc does not lose it.
import { Button, CopyButton, Group, Modal, Paper, Stack, Text, Title } from "@mantine/core";

/** password: the one-time password; username: whose it is; onDone: the dialog closes (reset the mutation there). */
export function OneTimePasswordDialog({ opened, username, password, onDone }) {
  return (
    <Modal
      opened={opened}
      onClose={() => {}}
      withCloseButton={false}
      closeOnEscape={false}
      closeOnClickOutside={false}
      centered
      title={
        <Title order={4} component="span">
          One-time password
        </Title>
      }
    >
      {opened && (
        <Stack>
          <Text size="sm">
            The one-time password for <strong>{username}</strong>:
          </Text>
          <Paper withBorder p="md" bg="gray.0">
            <Text ff="monospace" fz={24} fw={700} ta="center" style={{ wordBreak: "break-all" }} aria-label="One-time password">
              {password}
            </Text>
          </Paper>
          <Text size="sm" fw={600}>
            Give this to the person in private. It is not shown again.
          </Text>
          <Text size="sm" c="dimmed">
            They must set their own password when they first log in with it.
          </Text>
          <Group justify="space-between">
            <CopyButton value={password ?? ""}>
              {({ copied, copy }) => (
                <Button variant="default" onClick={copy}>
                  {copied ? "Copied" : "Copy"}
                </Button>
              )}
            </CopyButton>
            <Button onClick={onDone}>Done</Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
