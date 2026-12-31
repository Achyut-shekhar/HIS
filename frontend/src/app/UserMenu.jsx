// The header's user menu: who is logged in and their roles (by name, from
// /auth/me; a role held for one unit names the unit), then My requests and
// Security (for every login: USER_MENU_PLACES), Change password, Log out, and
// Log out on every computer. During a forced password change or the two-step
// login set-up only the log-out items are offered.
import { Avatar, Badge, Button, Menu, Text } from "@mantine/core";
import { IconChevronDown, IconDevices, IconKey, IconLogout } from "@tabler/icons-react";
import { useNavigate } from "react-router";
import { useAuth, useLogout } from "../features/platform/auth/index.js";
import { PERMISSION_MENU_PLACES, PLACES, STAFF_MENU_PLACES, USER_MENU_PLACES } from "./navigation.js";
import classes from "./shell.module.css";

/** Up to two initials of a display name, for the avatar. */
export function initials(name) {
  const words = String(name ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return words
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
}

/** A role as the menu names it: "Doctor", or "Doctor (Ward 3)" for a role held in one unit. */
export function roleLine(role) {
  return role.unit ? `${role.name} (${role.unit.name})` : role.name;
}

/** forced: the user must change their password or set up two-step login first (the menu then offers only logging out). */
export function UserMenu({ forced = false, counts = {} }) {
  const { user, roles, can } = useAuth();
  const logout = useLogout();
  const navigate = useNavigate();
  const lines = [...new Set(roles.map(roleLine))];
  return (
    <Menu position="bottom-end" width={280} withinPortal>
      <Menu.Target>
        <Button
          variant="subtle"
          color="gray"
          px="xs"
          leftSection={
            <Avatar size={32} radius="xl" classNames={{ placeholder: classes.avatar }} aria-hidden="true">
              {initials(user.displayName)}
            </Avatar>
          }
          rightSection={<IconChevronDown size={14} aria-hidden="true" />}
        >
          <Text component="span" size="sm" fw={600} truncate="end" maw={180}>
            {user.displayName}
          </Text>
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>Logged in as</Menu.Label>
        <Text size="sm" fw={600} px="sm">
          {user.displayName}
        </Text>
        <Text size="xs" c="dimmed" px="sm" pb="xs">
          Username: {user.username}
        </Text>
        <Menu.Label>Your roles</Menu.Label>
        <Text component="ul" size="xs" px="sm" pb="xs" m={0} style={{ listStylePosition: "inside" }} aria-label="Your roles">
          {lines.length === 0 && <li>None yet; ask IT</li>}
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </Text>
        <Menu.Divider />
        {!forced &&
          [...PERMISSION_MENU_PLACES.filter((id) => PLACES[id].mayOpen(can)), ...(user.staffId ? STAFF_MENU_PLACES : []), ...USER_MENU_PLACES].map((id) => {
            const { label, to, icon: Icon } = PLACES[id];
            return (
              <Menu.Item
                key={id}
                leftSection={<Icon size={16} aria-hidden="true" />}
                rightSection={counts[id] > 0 ? <Badge size="sm" circle={counts[id] < 10} color="gold" aria-hidden="true">{counts[id]}</Badge> : undefined}
                onClick={() => navigate(to)}
              >
                {label}
              </Menu.Item>
            );
          })}
        {!forced && (
          <Menu.Item leftSection={<IconKey size={16} aria-hidden="true" />} onClick={() => navigate("/change-password")}>
            Change password
          </Menu.Item>
        )}
        <Menu.Item leftSection={<IconLogout size={16} aria-hidden="true" />} disabled={logout.isPending} onClick={() => logout.mutate()}>
          Log out
        </Menu.Item>
        {/* c, not color: a Menu.Item color with a shade gets a darkened hover under dark text (the colour test checks both). */}
        <Menu.Item
          leftSection={<IconDevices size={16} aria-hidden="true" />}
          c="red.9"
          disabled={logout.isPending}
          onClick={() => logout.mutate({ everywhere: true })}
        >
          Log out on every computer
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
