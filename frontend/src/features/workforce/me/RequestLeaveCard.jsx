// Request leave: a button that opens the leave form for myself. After sending, says it is waiting and for whom it was raised in general words.
import { useState } from "react";
import { Alert, Button, Card, Group, Stack, Text, Title } from "@mantine/core";
import { LeaveForm } from "../leave/LeaveForm.jsx";

export function RequestLeaveCard() {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  return (
    <Card withBorder aria-label="Request leave">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={3} size="h4">
            Request leave
          </Title>
          {!open && (
            <Button
              onClick={() => {
                setOpen(true);
                setSent(false);
              }}
            >
              Request leave
            </Button>
          )}
        </Group>
        {sent && (
          <Alert color="green" role="status">
            Your leave request was sent. It is waiting for approval: see My leave below. You can withdraw it until it is decided.
          </Alert>
        )}
        {!open && !sent && (
          <Text size="sm" c="dimmed">
            Ask for leave and, if you have shifts in those days, name who covers each.
          </Text>
        )}
        {open && (
          <LeaveForm
            onCancel={() => setOpen(false)}
            onSent={() => {
              setOpen(false);
              setSent(true);
            }}
          />
        )}
      </Stack>
    </Card>
  );
}
