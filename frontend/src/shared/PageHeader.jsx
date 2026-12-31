// The top of every screen: where it sits (breadcrumbs from Home), what it is
// (the title) and its main action, on the right.
//
// Breadcrumb links carry only fixed path words and ids (random UUIDs): never
// a name, a note or an amount. A link to anything else throws, so a test
// catches it before a user's typing could reach an address.
import { Anchor, Box, Breadcrumbs, Group, Stack, Text, Title } from "@mantine/core";
import { IconChevronRight } from "@tabler/icons-react";
import { Link } from "react-router";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PATH_WORDS = new Set([
  "patients",
  "new",
  "edit",
  "billing",
  "services",
  "changes",
  "catalogue",
  "approvals",
  "mine",
  "change-password",
  "admin",
  "staff",
  "departments",
  "logins",
  "account",
  "security",
  "two-step",
  "opd",
  "visits",
  "queue",
  "queues",
  "cashier",
  "receipts",
  "deposits",
  "charge-exceptions",
  "vitals",
  "consultation",
  "follow-ups",
  "check-in",
  "to-rebook",
  "reminders",
  "appointments",
  "schedules",
  "referrals",
  "inpatient",
  "admission-requests",
  "pharmacy",
  "prescriptions",
  "dispenses",
  "ward-dispensing",
  "lab",
  "collection",
  "receive",
  "worklist",
  "tests",
  "report",
  "critical",
  "radiology",
  "to-book",
  "calendar",
  "machines",
  "today",
  "reporting",
  "studies",
  "formulary",
  "vendors",
  "dose-rules",
  "propose",
  "test-setup",
  "study-setup",
  "set-up",
  "ranges",
  "version",
  "ed",
  "board",
  "arrival",
  "cases",
  "mlc",
  "merges",
  "admissions",
  "inpatients",
  "beds",
  "transfers",
  "ward",
  "cleaning",
  "operations",
  "choose-bed",
  "census",
  "chart",
  "rounds",
  "diet",
  "kitchen",
  "inpatient-bills",
  "packages",
  "bills",
  "discharges",
  "quality",
  "reviews",
  "records",
  "charts",
  "to-complete",
  "dues",
  "jobs",
  "ot",
  "schedule",
  "bookings",
  "pre-anaesthetic",
  "today",
  "cases",
  "insurance",
  "stores",
  "purchase-orders",
  "indents",
  "issue",
  "issues",
  "counts",
  "adjustments",
  "workforce",
  "training",
  "due",
  "exits",
  "leave",
  "me",
  "assets",
  "facilities",
  "requests",
  "work",
  "sign-off",
  "limits",
  "critical",
  "breakdowns",
  "upkeep",
  "downtime",
  "incidents",
  "complaints",
  "feedback",
  "scores",
  "comments",
  "complaint-times",
  "mis",
  "digests",
  "monthly",
  "kpis",
  "scorecards",
  "my-scorecard",
]);

/** Whether a breadcrumb may link to `to`: "/" or fixed path words and UUIDs, with no query or fragment. */
export function isCrumbPath(to) {
  if (typeof to !== "string" || !to.startsWith("/")) return false;
  if (to === "/") return true;
  return to
    .slice(1)
    .split("/")
    .every((segment) => PATH_WORDS.has(segment) || UUID.test(segment));
}

/**
 * title: the heading (text, or a node with `current` given).
 * parents: [{ label, to }] between Home and this screen.
 * current: the last breadcrumb (default: the title); null shows no breadcrumbs.
 * action: the screen's main action, on the right. children: a line under the title.
 */
export function PageHeader({ title, parents = [], current, action = null, children = null }) {
  for (const p of parents) {
    if (!isCrumbPath(p.to)) throw new TypeError("PageHeader: a breadcrumb links only to fixed path words and ids");
  }
  const last = current === undefined ? title : current;
  return (
    <Stack gap={6} mb="xs">
      {last !== null && (
        <Box component="nav" aria-label="Breadcrumb">
          <Breadcrumbs separator={<IconChevronRight size={14} aria-hidden="true" />} separatorMargin={6}>
            <Anchor component={Link} to="/" size="sm">
              Home
            </Anchor>
            {parents.map((p) => (
              <Anchor key={p.to} component={Link} to={p.to} size="sm">
                {p.label}
              </Anchor>
            ))}
            <Text size="sm" c="dimmed" aria-current="page">
              {last}
            </Text>
          </Breadcrumbs>
        </Box>
      )}
      <Group justify="space-between" align="flex-end" gap="sm" wrap="wrap">
        <Title order={2}>{title}</Title>
        {action && <Group gap="xs">{action}</Group>}
      </Group>
      {children}
    </Stack>
  );
}
