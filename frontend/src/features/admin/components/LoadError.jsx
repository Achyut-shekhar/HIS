// A read that failed: what happened, the reference IT needs for a server
// fault, and Try again.
import { Alert, Button, Group, Stack, Text } from "@mantine/core";
import { describeError } from "../../../shared/errors.js";

export function LoadError({ error, onRetry }) {
  const { message, reference } = describeError(error);
  return (
    <Alert color="red" role="alert">
      <Stack gap="xs">
        <Text size="sm">{message}</Text>
        {reference && <Text size="xs">Reference for IT: {reference}</Text>}
        <Group>
          <Button size="xs" onClick={onRetry}>
            Try again
          </Button>
        </Group>
      </Stack>
    </Alert>
  );
}
