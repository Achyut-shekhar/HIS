// The signed-in frame, in Graphic Era's look (theme.js; shell.module.css).
// Header: the hospital's logo, a rule and the GEIMS HIS wordmark (together a
// link to Home; the logo and rule from 48em), the patient search box, and the
// user menu. Left navbar, in navy: Home, then each module's places, grouped
// (app/navigation.js shows each place only for the grant its route checks;
// the server checks the same). On narrow screens the navbar folds behind a
// menu button.
//
// Keys on every screen, even from inside a text field (no ignored tags):
// Alt+S focuses the header's patient search (on the search screen, where the
// header box is not shown, it starts that screen over), Alt+N opens a new
// registration. Browser keys that staff use (Alt+F, Alt+D, Alt+E, F3, F5, F6,
// Ctrl+N, Ctrl+T) are left alone. No new hotkeys.
//
// A user who must change their password, or set up two-step login, sees only
// the header (wordmark and user menu) around that screen: no navbar, search
// or keys.
//
// The re-authentication dialog (ReauthProvider) belongs to the frame: any
// sensitive action on any screen in it can ask for the password again.
import { useRef } from "react";
import { Anchor, AppShell, Box, Burger, Group } from "@mantine/core";
import { useDisclosure, useHotkeys } from "@mantine/hooks";
import { Link, Outlet, useLocation, useNavigate } from "react-router";
import { ReauthProvider, useAuth } from "../features/platform/auth/index.js";
import { useInbox } from "../features/platform/approvals/index.js";
import { AlertsBell } from "../features/alerts/index.js";
import { useFacilitiesMenuCounts } from "../features/facilities/index.js";
import { QUALITY_PERMISSIONS, useComplaintMenuCounts, useIncidentMenuCounts } from "../features/quality/index.js";
import { useCriticalOverdueCount } from "../features/lab/index.js";
import { PatientQuickSearch } from "../features/patients/index.js";
import { useExpiredCount } from "../features/workforce/index.js";
import { Wordmark } from "../shared/Wordmark.jsx";
import logo from "../assets/geims-logo.png";
import { APPROVAL_KINDS } from "./approval-kinds.js";
import { MainNav } from "./MainNav.jsx";
import { visibleNav } from "./navigation.js";
import { UserMenu } from "./UserMenu.jsx";
import classes from "./shell.module.css";

const NAVBAR_ID = "main-navbar";

export function AppLayout() {
  const { user, can, mustEnrol } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [navOpened, { toggle: toggleNav, close: closeNav }] = useDisclosure(false);
  const searchRef = useRef(null);

  const forced = user.mustChangePassword || mustEnrol;
  const groups = forced ? [] : visibleNav(can, APPROVAL_KINDS);
  const shown = new Set(groups.flatMap((g) => g.items.map((p) => p.id)));
  const canFind = shown.has("findPatient");
  const canRegister = shown.has("registerPatient");
  const inbox = useInbox({ enabled: shown.has("inbox") });
  const waiting = inbox.data?.total ?? 0;
  const criticalOverdue = useCriticalOverdueCount({ enabled: shown.has("criticalValues") || shown.has("radiologyCriticalValues") });
  const overdue = criticalOverdue.data ?? 0;
  const expiredCount = useExpiredCount({ enabled: shown.has("expiredRegistrations") });
  const expired = expiredCount.data ?? 0;
  const incidentCounts = useIncidentMenuCounts({ enabled: Boolean(user.staffId) && !forced });
  const complaintCounts = useComplaintMenuCounts({ enabled: !forced && (can(QUALITY_PERMISSIONS.complaintRead, { hospitalWide: true }) || can(QUALITY_PERMISSIONS.complaintHandle, { hospitalWide: true })) });
  const menuCounts = { ...incidentCounts, ...complaintCounts };
  const placeCounts = { ...useFacilitiesMenuCounts(shown), ...menuCounts };
  // The search screen has its own box; the header's would be a second one.
  const withSearch = canFind && pathname !== "/patients";

  // Physical keys: the letter under the finger, whatever the keyboard layout.
  useHotkeys(
    [
      [
        "alt+S",
        () => {
          if (!canFind) return;
          if (searchRef.current) {
            searchRef.current.focus();
            searchRef.current.select();
          } else {
            navigate("/patients");
          }
        },
        { usePhysicalKeys: true },
      ],
      ["alt+N", () => canRegister && navigate("/patients/new"), { usePhysicalKeys: true }],
    ],
    [],
  );

  return (
    <ReauthProvider>
      <AppShell header={{ height: 64 }} navbar={forced ? undefined : { width: 264, breakpoint: "sm", collapsed: { mobile: !navOpened } }} padding="lg">
        <AppShell.Header className={classes.header}>
          <Group h="100%" px="md" gap="md" wrap="nowrap" justify="space-between">
            <Group gap="sm" wrap="nowrap">
              {!forced && (
                <Burger
                  opened={navOpened}
                  onClick={toggleNav}
                  hiddenFrom="sm"
                  size="sm"
                  aria-label={navOpened ? "Close the menu" : "Open the menu"}
                  aria-expanded={navOpened}
                  aria-controls={NAVBAR_ID}
                />
              )}
              <Anchor component={Link} to="/" underline="never" c="inherit" aria-label="GEIMS HIS, home" className={classes.brand}>
                <img src={logo} alt="" width={300} height={136} className={classes.logo} />
                <span className={classes.rule} aria-hidden="true" />
                <Wordmark size="lg" />
              </Anchor>
            </Group>
            <Box flex={1} maw={440} miw={0}>
              {withSearch && <PatientQuickSearch ref={searchRef} />}
            </Box>
            {user.staffId && !forced && <AlertsBell />}
            <UserMenu forced={forced} counts={menuCounts} />
          </Group>
        </AppShell.Header>
        {!forced && (
          <AppShell.Navbar id={NAVBAR_ID} aria-label="Main" p="sm" className={classes.navbar}>
            <AppShell.Section grow className={classes.scroll}>
              <MainNav groups={groups} pathname={pathname} waiting={waiting} overdue={overdue} expired={expired} placeCounts={placeCounts} onNavigate={closeNav} />
            </AppShell.Section>
          </AppShell.Navbar>
        )}
        <AppShell.Main className={classes.main}>
          <Outlet />
        </AppShell.Main>
      </AppShell>
    </ReauthProvider>
  );
}
