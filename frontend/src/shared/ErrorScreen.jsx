import { Alert, Button, Center, Code, Group, Paper, Stack, Text, Title } from "@mantine/core";
import { describeError } from "./errors.js";

/** Full-screen error with a retry and the reference IT needs. */
export function ErrorScreen({ error, onRetry, title = "This page could not be shown" }) {
  const { message, reference } = describeError(error) ?? {};
  return (
    <Center h="100vh" bg="gray.0">
      <Paper withBorder p="xl" radius="md" maw={480}>
        <Stack>
          <Title order={3}>{title}</Title>
          <Text>{message}</Text>
          {reference && (
            <Alert color="gray" variant="light">
              Reference for IT: <Code>{reference}</Code>
            </Alert>
          )}
          <Group>
            {onRetry && <Button onClick={onRetry}>Try again</Button>}
            <Button variant="default" onClick={() => window.location.assign("/")}>
              Reload
            </Button>
          </Group>
        </Stack>
      </Paper>
    </Center>
  );
}
