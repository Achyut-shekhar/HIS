// The bell in the header (slice 34): the number of open alerts that have reached me, polled every 30 seconds (passively); it opens My alerts. The app shows it only
// to a login with a staff record (the server answers 403 no_staff_record to one without) and not on the forced password and two-step screens.
import { ActionIcon, Indicator } from "@mantine/core";
import { IconBell } from "@tabler/icons-react";
import { Link } from "react-router";
import { ALERT_PATHS } from "./alert-paths.js";
import { useAlertCount } from "./alerts.queries.js";

export function AlertsBell() {
  const count = useAlertCount();
  const open = count.data?.open ?? 0;
  return (
    <Indicator label={open > 99 ? "99+" : open} size={18} disabled={open === 0} offset={4}>
      <ActionIcon
        component={Link}
        to={ALERT_PATHS.mine}
        variant="subtle"
        color="gray"
        size="lg"
        aria-label={open === 0 ? "Alerts: none open" : `Alerts: ${open} open`}
      >
        <IconBell size={20} aria-hidden="true" />
      </ActionIcon>
    </Indicator>
  );
}
