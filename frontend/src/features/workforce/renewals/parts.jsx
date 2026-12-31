// Small pieces of the renewal screens: the threshold badge, the staff link and the "Show more" row. Plain text only.
import { Anchor, Badge, Group, Button, Text } from "@mantine/core";
import { Link } from "react-router";
import { daysLeftLabel } from "@his/shared/training-rules";
import { ADMIN_PERMISSIONS } from "../../admin/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { renewalThresholdWords } from "../words.js";

const COLOR = { D60: "yellow", D30: "orange", D7: "red", EXPIRED: "red" };

export function ThresholdBadge({ threshold }) {
  if (!threshold) return <Text size="sm" c="dimmed">-</Text>;
  return (
    <Badge color={COLOR[threshold] ?? "gray"} variant="light">
      {renewalThresholdWords(threshold)}
    </Badge>
  );
}

/** "Expires in 25 days", "Expires today" or "Expired 3 days ago". */
export const daysText = (days) => daysLeftLabel(days);

/** The person's name, linking to the staff page for HR (hr.staff.read hospital-wide); plain text for everyone else. */
export function StaffLink({ staff }) {
  const { can } = useAuth();
  if (!can(ADMIN_PERMISSIONS.staffRead, { hospitalWide: true })) return <>{staff.fullName}</>;
  return (
    <Anchor component={Link} to={`/admin/staff/${staff.id}`} size="sm">
      {staff.fullName}
    </Anchor>
  );
}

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
