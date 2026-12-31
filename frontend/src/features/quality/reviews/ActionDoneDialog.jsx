// Done on an action: its owner writes a note (at least 3 characters). The server checks the signed-in staff member is the owner.
// The action row carries its row version (ActionRow.version), which is sent back.
import { useState } from "react";
import { Alert, Button, Group, Modal, Stack, Text, Textarea, Title } from "@mantine/core";
import { actionDoneRequest } from "@his/shared/contracts/reviews";
import { formatDay } from "../../../shared/when.js";
import { useActionDone } from "./reviews.queries.js";
import { reviewRefusalText } from "./words.js";

/** action: an ActionRow. onClose(): close the dialog. onDone(): the action is Done. */
export function ActionDoneDialog({ action, onClose, onDone }) {
  const done = useActionDone(action.id);
  const [note, setNote] = useState("");
  const [error, setError] = useState(null);
  function submit() {
    if (done.isPending) return;
    const parsed = actionDoneRequest.safeParse({ version: action.version, note });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    done.mutate({ body: parsed.data }, { onSuccess: () => (onDone ?? onClose)() });
  }
  return (
    <Modal
      opened
      centered
      onClose={() => !done.isPending && onClose()}
      title={
        <Title order={4} component="span">
          Action done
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
          <Text size="sm">
            {action.text} (due {formatDay(action.dueDate)})
          </Text>
          <Textarea
            label="Note"
            description="What was done"
            name="note"
            withAsterisk
            autosize
            minRows={2}
            data-autofocus
            value={note}
            error={error}
            disabled={done.isPending}
            onChange={(e) => {
              setNote(e.currentTarget.value);
              setError(null);
              done.reset();
            }}
          />
          {done.error && (
            <Alert color="red" role="alert">
              {reviewRefusalText(done.error)}
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={done.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={done.isPending}>
              Mark done
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
