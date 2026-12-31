// The left navbar's links: Home, then each module's group (a group shows only
// with at least one place the user may open; app/navigation.js decides). The
// place the user is in is a gold pill (shell.module.css) and is marked
// aria-current="page". The inbox shows how many requests wait (the inbox's
// total), in gold, and Critical values how many critical lab values and
// radiology findings are overdue, in red; on the gold pill a count is navy.
import { Badge, NavLink, Stack, Text } from "@mantine/core";
import { Link } from "react-router";
import { activePlaceId, PLACES } from "./navigation.js";
import classes from "./shell.module.css";

function PlaceLink({ place, active, waiting, overdue, expired = 0, placeCount = 0, onNavigate }) {
  const Icon = place.icon;
  const critical = place.id === "criticalValues" || place.id === "radiologyCriticalValues" || place.id === "criticalMaintenance";
  const count = place.id === "inbox" ? waiting : place.id === "expiredRegistrations" ? expired : critical ? (place.id === "criticalMaintenance" ? placeCount : overdue) : placeCount;
  const counted = count > 0;
  return (
    <NavLink
      component={Link}
      to={place.to}
      label={place.label}
      leftSection={<Icon size={18} stroke={1.75} aria-hidden="true" />}
      rightSection={
        counted ? (
          <Badge size="sm" circle={count < 10} color={critical ? "red" : active ? "navy" : "gold"} aria-hidden="true">
            {count}
          </Badge>
        ) : undefined
      }
      aria-label={counted ? `${place.label}, ${count} ${place.id === "criticalMaintenance" ? "escalated" : critical ? "overdue" : "waiting"}` : undefined}
      active={active}
      aria-current={active ? "page" : undefined}
      onClick={onNavigate}
      className={classes.link}
    />
  );
}

/** placeCounts: { [place id]: count } for places that show one (the facilities queues); groups: visibleNav(); waiting: the inbox total; overdue: overdue critical lab values; expired: expired registration reports waiting for the medical superintendent; onNavigate: closes the navbar on narrow screens. */
export function MainNav({ groups, pathname, waiting, overdue = 0, expired = 0, placeCounts = {}, onNavigate }) {
  const places = [PLACES.home, ...groups.flatMap((g) => g.items)];
  const activeId = activePlaceId(places, pathname);
  return (
    <Stack gap="md">
      <PlaceLink place={PLACES.home} active={activeId === "home"} onNavigate={onNavigate} />
      {groups.map((group) => (
        <div key={group.id} role="group" aria-labelledby={`nav-group-${group.id}`}>
          <Text id={`nav-group-${group.id}`} size="xs" fw={700} tt="uppercase" px="sm" mb={4} className={classes.groupLabel}>
            {group.label}
          </Text>
          <Stack gap={2}>
            {group.items.map((place) => (
              <PlaceLink key={place.id} place={place} active={activeId === place.id} waiting={waiting} overdue={overdue} expired={expired} placeCount={placeCounts[place.id] ?? 0} onNavigate={onNavigate} />
            ))}
          </Stack>
        </div>
      ))}
    </Stack>
  );
}
