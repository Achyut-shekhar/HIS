// The demo logins under the login form, on a demo copy only (decision 0043): the one demo password and every login a visitor
// can sign in as, each with its roles. "Use" fills the form; the visitor still presses Log in. On a hospital's own server the
// query answers null and nothing is drawn. A demo copy build also says, while the list loads, that its free server may be
// waking up (decision 0043, 10); a hospital's build shows nothing until there is a list.
import { useState } from "react";
import { ActionIcon, Badge, Button, Code, CopyButton, Divider, Group, Loader, ScrollArea, Stack, Table, Text, TextInput, Title, Tooltip } from "@mantine/core";
import { IconCheck, IconCopy, IconSearch } from "@tabler/icons-react";
import { isDemoCopyBuild, useDemoLogins } from "./demo-logins.queries.js";

const matches = (login, words) => {
  const text = `${login.username} ${login.name} ${login.roles.join(" ")}`.toLowerCase();
  return words.every((w) => text.includes(w));
};

function Frame({ children }) {
  return (
    <Stack gap="xs" mt="lg" aria-labelledby="demo-logins-title" component="section">
      <Divider />
      <Group justify="space-between" align="center">
        <Title order={3} size="h5" id="demo-logins-title">
          Demo logins
        </Title>
        <Badge color="navy" variant="light">
          Demonstration copy
        </Badge>
      </Group>
      {children}
    </Stack>
  );
}

/** While the list loads on a demo copy: its free server sleeps when idle, and the first request wakes it. */
function Waking({ stillWaking }) {
  return (
    <Frame>
      <Group gap="sm" wrap="nowrap" align="flex-start" role="status">
        <Loader size="sm" color="navy" mt={2} />
        <div>
          <Text size="sm" fw={600}>
            {stillWaking ? "Still waking the server up…" : "Loading the demo logins…"}
          </Text>
          <Text size="sm" c="dimmed">
            This demo runs on a free server that sleeps when nobody has used it for a while. Waking it up can take a minute or two. Log in
            once the list appears.
          </Text>
        </div>
      </Group>
    </Frame>
  );
}

function NotLoaded({ onRetry, retrying }) {
  return (
    <Frame>
      <Text size="sm">The demo logins could not be loaded. The free server may still be starting.</Text>
      <Group>
        <Button size="compact-sm" variant="light" color="navy" onClick={onRetry} loading={retrying}>
          Try again
        </Button>
      </Group>
    </Frame>
  );
}

/** onPick({ username, password }) fills the login form. */
export function DemoLoginsPanel({ onPick }) {
  const { data, isPending, isError, isFetching, failureCount, refetch } = useDemoLogins();
  const [filter, setFilter] = useState("");
  if (isDemoCopyBuild()) {
    if (isPending) return <Waking stillWaking={failureCount > 0} />;
    if (isError) return <NotLoaded onRetry={() => refetch()} retrying={isFetching} />;
  }
  if (!data || data.logins.length === 0) return null;

  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = data.logins.filter((l) => matches(l, words));
  return (
    <Frame>
      <Text size="sm" c="dimmed">
        Invented patients and staff only. Every login below uses this password:
      </Text>
      <Group gap="xs" wrap="nowrap">
        <Code fz="sm">{data.password}</Code>
        <CopyButton value={data.password}>
          {({ copied, copy }) => (
            <Tooltip label={copied ? "Copied" : "Copy the password"} withArrow>
              <ActionIcon variant="subtle" color="navy" onClick={copy} aria-label="Copy the password">
                {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
              </ActionIcon>
            </Tooltip>
          )}
        </CopyButton>
      </Group>
      <TextInput
        label="Find a login"
        placeholder="Name, username or role"
        leftSection={<IconSearch size={16} />}
        value={filter}
        onChange={(event) => {
          const { value } = event.currentTarget;
          setFilter(value);
        }}
      />
      <ScrollArea.Autosize mah={280} type="auto" offsetScrollbars>
        <Table striped highlightOnHover verticalSpacing={4} fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Login</Table.Th>
              <Table.Th>Role</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {shown.map((l) => (
              <Table.Tr key={l.username}>
                <Table.Td>
                  <Text size="sm" fw={600}>
                    {l.username}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {l.name}
                  </Text>
                </Table.Td>
                <Table.Td>{l.roles.join(", ")}</Table.Td>
                <Table.Td>
                  <Button size="compact-xs" variant="light" onClick={() => onPick({ username: l.username, password: data.password })} aria-label={`Use ${l.username}`}>
                    Use
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        {shown.length === 0 && (
          <Text size="sm" c="dimmed" py="xs">
            No demo login matches.
          </Text>
        )}
      </ScrollArea.Autosize>
      <Text size="xs" c="dimmed">
        The IT administrator and the president are not listed: they must set up two-step login on a phone first, so they are for the presenter only.
      </Text>
    </Frame>
  );
}
