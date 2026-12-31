// Small pieces the exit screens share (slice 31, exits builder): the status badge, the days-left words, the clearance progress and the refusal line.
// Plain text only: the exit's note and a reason go nowhere but on the screen of those who may read them.
import { Alert, Badge, Group, Text } from "@mantine/core";
import { clearanceProgress } from "@his/shared/exit-rules";
import { exitStatusWords, workforceRefusalText } from "../words.js";

const STATUS_COLOR = { OPEN: "yellow", COMPLETED: "gray", WITHDRAWN: "gray" };

export function ExitStatusBadge({ status }) {
  return (
    <Badge color={STATUS_COLOR[status] ?? "gray"} variant="light">
      {exitStatusWords(status)}
    </Badge>
  );
}

/** "Last day today", "1 day left", "12 days left"; "" once there is no count (left or withdrawn). */
export function daysLeftText(days) {
  if (days === null || days === undefined) return "";
  if (days <= 0) return "Last day today";
  return days === 1 ? "1 day left" : `${days} days left`;
}

/** "3 of 5 cleared". */
export const progressText = (cleared, total) => `${cleared} of ${total} cleared`;
export const progressOf = (items) => {
  const { cleared, total } = clearanceProgress(items);
  return progressText(cleared, total);
};

export function Refusal({ error }) {
  if (!error) return null;
  return (
    <Alert color="red" role="alert">
      {workforceRefusalText(error)}
    </Alert>
  );
}

export function Dim({ children }) {
  return (
    <Text size="sm" c="dimmed">
      {children}
    </Text>
  );
}

export function Row({ children }) {
  return <Group gap="xs">{children}</Group>;
}
