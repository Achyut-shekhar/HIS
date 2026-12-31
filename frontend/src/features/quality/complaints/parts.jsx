// Small pieces the complaint screens share (slice 35): the loading and refusal line of a read, the status and overdue badges, a paged list's Show more, and the
// guards for the pages that two permissions open. Plain text only: a complaint's words and a patient's name are shown on the screen, never put in an address.
import { Alert, Badge, Button, Center, Group, Loader, Text } from "@mantine/core";
import { Outlet } from "react-router";
import { useAuth } from "../../platform/auth/index.js";
import { QUALITY_PERMISSIONS as P } from "../permissions.js";
import { complaintRefusalText, complaintStatusWords } from "./words.js";

const HOSPITAL_WIDE = Object.freeze({ hospitalWide: true });

/** The loading line, or the refusal in plain words, of a read; nothing once it succeeded. */
export function QueryState({ query, what }) {
  if (query.isPending && query.fetchStatus !== "idle") {
    return (
      <Center py="md" role="status" aria-label={`Loading ${what}`}>
        <Loader size="sm" />
      </Center>
    );
  }
  if (query.isError) {
    return (
      <Alert color="red" role="alert">
        <Group justify="space-between">
          <Text size="sm">{complaintRefusalText(query.error)}</Text>
          {query.refetch && (
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          )}
        </Group>
      </Alert>
    );
  }
  return null;
}

const STATUS_COLOR = { OPEN: "blue", REPLIED: "yellow", CLOSED: "green", WITHDRAWN: "gray" };
export const StatusBadge = ({ status }) => (
  <Badge color={STATUS_COLOR[status] ?? "gray"} variant="light">
    {complaintStatusWords(status)}
  </Badge>
);

/** "Overdue" with the days, for a complaint past its reply due date. */
export const OverdueBadge = ({ days }) => (
  <Badge color="red" variant="filled" data-overdue="true">
    {days > 0 ? `Overdue by ${days} ${days === 1 ? "day" : "days"}` : "Overdue"}
  </Badge>
);

/** The rows of every page of an infinite query. */
export const rowsOf = (query) => (query.data?.pages ?? []).flatMap((p) => p.rows ?? []);

/** Show more under a paged list. */
export function ShowMore({ query }) {
  if (!query.hasNextPage) return null;
  return (
    <Group>
      <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
        Show more
      </Button>
    </Group>
  );
}

/** A route guard for a page that any of `codes` opens (hospital-wide, as the server checks them). */
export function RequireAnyPermission({ codes }) {
  const { can } = useAuth();
  if (!codes.some((code) => can(code, HOSPITAL_WIDE))) {
    return (
      <Center mt="xl">
        <Alert color="gray" role="status" maw={480}>
          You do not have access to this screen. Ask IT if you need it.
        </Alert>
      </Center>
    );
  }
  return <Outlet />;
}
export const COMPLAINT_READERS = Object.freeze([P.complaintRead, P.complaintHandle]);
export const FEEDBACK_READERS = Object.freeze([P.feedbackRead, P.complaintHandle]);

/** A head of department with no right to read every complaint: their pages say "My department's". */
export function useOnlyOwnDepartment() {
  const { can } = useAuth();
  return !can(P.complaintRead, HOSPITAL_WIDE) && can(P.complaintHandle, HOSPITAL_WIDE);
}
