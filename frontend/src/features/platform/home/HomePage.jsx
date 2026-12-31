// Where every user starts: their tasks, as tiles in plain words, built from
// their permissions. The app decides which tiles a user sees
// (app/navigation.js, passed in as tasksFor), so this screen never shows a
// permission or role code.
//
// - Counts come only from what the app already reads: the inbox total, the
//   first page of the user's waiting requests, and the first page of the
//   locked logins. Each is asked for only when its tile shows.
// - A user with no tasks at all is told to ask IT.
import { useId } from "react";
import { Alert, Badge, Box, Card, Group, SimpleGrid, Stack, Text, ThemeIcon, Title } from "@mantine/core";
import { IconInfoCircle } from "@tabler/icons-react";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useLockedLogins } from "../../admin/index.js";
import { useInbox, useMyRequests } from "../approvals/index.js";
import { useAuth } from "../auth/index.js";
import "./home.css";

/** { badge, words } for a tile's count, or null while unknown (loading, or the read failed). */
function inboxCount(inbox) {
  const total = inbox.data?.total;
  if (typeof total !== "number") return null;
  return { badge: String(total), words: total === 0 ? "Nothing waiting" : `${total} waiting` };
}

function pendingCount(mine) {
  const first = mine.data?.pages?.[0];
  if (!first) return null;
  const n = first.data.length;
  const more = first.nextCursor ? "+" : "";
  return { badge: `${n}${more}`, words: n === 0 ? "None waiting" : `${n}${more} waiting for approval` };
}

function lockedCount(locked) {
  const first = locked.data?.pages?.[0];
  if (!first) return null;
  const n = first.data.length;
  const more = first.nextCursor ? "+" : "";
  return { badge: `${n}${more}`, words: n === 0 ? "None locked" : `${n}${more} locked` };
}

function TaskTile({ task, count }) {
  const labelId = useId();
  const descriptionId = useId();
  const Icon = task.icon;
  return (
    <Card component={Link} to={task.to} withBorder radius="md" padding="lg" className="his-task-tile" aria-labelledby={labelId} aria-describedby={descriptionId}>
      <Group wrap="nowrap" align="flex-start" gap="md">
        <ThemeIcon variant="light" size={44} radius="md" aria-hidden="true">
          <Icon size={24} stroke={1.75} />
        </ThemeIcon>
        <Stack gap={4}>
          <Group gap="xs" wrap="nowrap">
            <Text id={labelId} fw={700} size="lg">
              {task.label}
            </Text>
            {count && (
              <Badge size="lg" circle={count.badge.length < 3} aria-hidden="true">
                {count.badge}
              </Badge>
            )}
          </Group>
          <Text id={descriptionId} size="sm" c="dimmed">
            {count ? `${count.words}. ` : ""}
            {task.description}
          </Text>
        </Stack>
      </Group>
    </Card>
  );
}

export function HomePage({ tasksFor = () => [] }) {
  const { user, can } = useAuth();
  const tasks = tasksFor(can);
  const inbox = useInbox({ enabled: tasks.some((t) => t.count === "inbox") });
  const mine = useMyRequests("PENDING", { enabled: tasks.some((t) => t.count === "myPending") });
  const locked = useLockedLogins({ enabled: tasks.some((t) => t.count === "locked") });
  const counts = { inbox: inboxCount(inbox), myPending: pendingCount(mine), locked: lockedCount(locked) };

  return (
    <Stack maw={960} gap="lg">
      <PageHeader title={`Welcome, ${user.displayName}`} current={null} />
      {tasks.length > 0 && (
        <Box>
          <Title order={3} size="h4" mb="sm">
            Your tasks
          </Title>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" role="list" aria-label="Your tasks">
            {tasks.map((task) => (
              <div role="listitem" key={task.id}>
                <TaskTile task={task} count={task.count ? counts[task.count] : null} />
              </div>
            ))}
          </SimpleGrid>
        </Box>
      )}
      {tasks.length === 0 && (
        <Alert color="gray" variant="light" title="No tasks yet" icon={<IconInfoCircle size={20} aria-hidden="true" />}>
          Your login has no screens to work in yet. Ask IT to give you the access your job needs.
        </Alert>
      )}
    </Stack>
  );
}
