// "Are you sure?" before an action (on a login, a registration, a visit): what
// it does in plain words, any extra field (the reason to disable), and the
// action's own button. Esc or Cancel (or cancelLabel) closes it with nothing done.
import { Alert, Button, Group, Modal, Stack, Text, Title } from "@mantine/core";

const DANGER = Object.freeze({ danger: "red", normal: "navy" });

/**
 * tone: "danger" (red confirm button) or "normal". error: words of a failed
 * attempt, shown in the dialog. cancelLabel: the closing button's words, when
 * "Cancel" would read like the action ("Keep the visit" beside "Cancel visit").
 */
export function ConfirmDialog({ opened, title, children, confirmLabel, cancelLabel = "Cancel", tone = "normal", pending = false, error = null, onConfirm, onCancel }) {
  return (
    <Modal
      opened={opened}
      onClose={onCancel}
      centered
      title={
        <Title order={4} component="span">
          {title}
        </Title>
      }
    >
      <Stack>
        {typeof children === "string" ? <Text size="sm">{children}</Text> : children}
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" onClick={onCancel} disabled={pending}>
            {cancelLabel}
          </Button>
          <Button color={DANGER[tone] ?? DANGER.normal} loading={pending} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
