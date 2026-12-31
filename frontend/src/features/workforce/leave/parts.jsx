// Small pieces the leave, swap and My shifts screens share (slice 30, leave builder): the words of a state, a shift's time, a read's loading and error line,
// the badges, and the guard for a route that any one of several permissions opens. Plain text only: no reason or name goes anywhere but on the screen.
import { Alert, Badge, Center, Loader, Text } from "@mantine/core";
import { Outlet } from "react-router";
import { formatDay, formatTime } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { leaveStatusWords, shiftWords, swapRefusalWords, swapStatusWords, workforceRefusalText } from "../words.js";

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
        {workforceRefusalText(query.error)}
      </Alert>
    );
  }
  return null;
}

/** "Morning (08:00 to 14:00)". */
export const shiftLabel = (shift) => shiftWords(shift);
/** "23 Dec 2026, Morning (08:00 to 14:00)". */
export const dayAndShift = (entry) => `${formatDay(entry.date)}, ${shiftWords(entry.shift)}`;
/** "08:00 to 14:00" of an entry's own instants (hospital time). */
export const timesOf = (entry) => `${formatTime(entry.startsAt)} to ${formatTime(entry.endsAt)}`;
/** "23 Dec 2026" or "23 Dec 2026 to 25 Dec 2026". */
export const rangeText = (from, to) => (from === to ? formatDay(from) : `${formatDay(from)} to ${formatDay(to)}`);

const LEAVE_COLOR = { WAITING: "yellow", APPROVED: "green", REJECTED: "red", WITHDRAWN: "gray", CANCELLED: "gray" };
const SWAP_COLOR = { PROPOSED: "yellow", AGREED: "yellow", DECLINED: "red", WITHDRAWN: "gray", APPROVED: "green", REJECTED: "red" };

export function LeaveStatusBadge({ status }) {
  return (
    <Badge color={LEAVE_COLOR[status] ?? "gray"} variant="light">
      {leaveStatusWords(status)}
    </Badge>
  );
}

export function SwapStatusBadge({ status }) {
  return (
    <Badge color={SWAP_COLOR[status] ?? "gray"} variant="light">
      {swapStatusWords(status)}
    </Badge>
  );
}

/** "Name (EMP-1001)", "Name" when the record has no number. */
export const personText = (staff) => (staff ? `${staff.fullName}${staff.employeeNo ? ` (${staff.employeeNo})` : ""}` : "");

/** Route guard: the child routes show when the user holds any one of `codes` (any grant, a unit's too); the server checks the scope on every request. */
export function RequireAnyPermission({ codes }) {
  const { can } = useAuth();
  if (!codes.some((code) => can(code))) {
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

export function Dim({ children }) {
  return (
    <Text size="sm" c="dimmed">
      {children}
    </Text>
  );
}

/** The words of a refusal of a swap: the server's reason when it names one, else the code's words. */
export function swapRefusalText(err) {
  const reason = err?.code === "swap_unavailable" ? err?.problem?.reason : null;
  return reason && swapRefusalWords(reason) !== "Unknown" ? swapRefusalWords(reason) : workforceRefusalText(err);
}
