// Small pieces the governance screens share (slice 36): the loading and refusal line of a read, the owner and rule-version words, the red-flag list (the same
// layout in a digest and on Red flags now), the numbers and restatements of a digest. Plain text only: no patient identity is ever in a signal (RF7).
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { hospitalDate, isDateOnly } from "@his/shared/dates";
import { RED_FLAG_LINKS, SEVERITY_LABELS, redFlagLinkPath, tenthsPercentText, tenthsText } from "@his/shared/contracts/mis";
import { formatRupees } from "../../shared/rupees.js";
import { formatDay, formatInstant } from "../../shared/when.js";
import { useAuth } from "../platform/auth/index.js";
import { misRefusalText } from "./words.js";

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
        {misRefusalText(query.error)}
      </Alert>
    );
  }
  return null;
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

const SEVERITY_COLOR = { HIGH: "red", MEDIUM: "orange", LOW: "blue" };
export const SeverityBadge = ({ severity }) => (
  <Badge color={SEVERITY_COLOR[severity] ?? "gray"} variant="light">
    {SEVERITY_LABELS[severity] ?? severity}
  </Badge>
);

/** "20 Dec 2026" for the hospital day of an instant. */
export const dayOfInstant = (iso) => {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? "" : formatDay(hospitalDate(t));
};
/** A date or an instant as the app writes it. */
export const sinceText = (since) => (isDateOnly(since) ? formatDay(since) : formatInstant(since));

/** The owner in words: a person by name; a role by name with up to three current holders. */
export function ownerText(owner) {
  if (owner.kind === "STAFF") return owner.fullName;
  if (owner.holders.length === 0) return `${owner.roleName} (nobody holds the role now)`;
  return `${owner.roleName} (${owner.holders.map((h) => h.fullName).join(", ")})`;
}

/** A frozen number in words: a count, rupees for paise, a dash when it was not counted. */
export const valueText = (unit, value) => (value === null || value === undefined ? "-" : unit === "PAISE" ? formatRupees(value) : String(value));

/** "Admissions on 19 Dec 2026 was 14, now 15 (found 21 Dec 2026)". */
export const restatementText = (r) => `${r.label} on ${formatDay(r.date)} was ${valueText(r.unit, r.frozenValue)}, now ${valueText(r.unit, r.newValue)} (found ${formatDay(r.foundOn)})`;

/** The rule a flag fired under: "rule v2 from 20 Dec 2026". */
export const ruleText = (rule) => `rule v${rule.version} from ${dayOfInstant(rule.validFrom)}`;

function ItemLink({ item }) {
  const { can } = useAuth();
  const link = RED_FLAG_LINKS[item.linkKey];
  const path = redFlagLinkPath(item.linkKey, item.linkId);
  if (!link || !path || !can(link.permission)) return null;
  return (
    <Anchor component={Link} to={path} size="sm">
      {link.label}
    </Anchor>
  );
}

function FlagCard({ flag, plain }) {
  return (
    <Card withBorder padding="sm" aria-label={flag.label}>
      <Stack gap="xs">
        <Group gap="xs" wrap="wrap">
          <SeverityBadge severity={flag.severity} />
          <Title order={4}>{flag.label}</Title>
          <Text fw={600}>{flag.count}</Text>
        </Group>
        <Text size="sm">Owner: {ownerText(flag.owner)}</Text>
        <Text size="xs" c="dimmed">
          Fired under {ruleText(flag.rule)}
        </Text>
        {flag.items.length > 0 && (
          <Table withTableBorder aria-label={`${flag.label}: items`}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Reference</Table.Th>
                <Table.Th>What</Table.Th>
                <Table.Th>Owner</Table.Th>
                <Table.Th>Since</Table.Th>
                {!plain && <Table.Th />}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {flag.items.map((it, i) => (
                <Table.Tr key={`${it.ref}-${i}`}>
                  <Table.Td>{it.ref}</Table.Td>
                  <Table.Td>{it.label}</Table.Td>
                  <Table.Td>{it.ownerName ?? ""}</Table.Td>
                  <Table.Td>{sinceText(it.since)}</Table.Td>
                  {!plain && (
                    <Table.Td>
                      <ItemLink item={it} />
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
        {flag.count > flag.items.length && (
          <Text size="xs" c="dimmed">
            Showing the first {flag.items.length} of {flag.count}.
          </Text>
        )}
      </Stack>
    </Card>
  );
}

/** The fired red flags, grouped by severity (the server sends them High, Medium, Low). */
export function FlagList({ flags, plain = false }) {
  if (flags.length === 0) return <Text>No red flags today.</Text>;
  const groups = ["HIGH", "MEDIUM", "LOW"].map((s) => [s, flags.filter((f) => f.severity === s)]).filter(([, list]) => list.length > 0);
  return (
    <Stack gap="md">
      {groups.map(([severity, list]) => (
        <Stack key={severity} gap="xs" component="section" aria-label={`${SEVERITY_LABELS[severity]} red flags`}>
          <Title order={3}>{SEVERITY_LABELS[severity]}</Title>
          {list.map((f) => (
            <FlagCard key={f.code} flag={f} plain={plain} />
          ))}
        </Stack>
      ))}
    </Stack>
  );
}

/** Yesterday's numbers with the 7-day average and the derived figures. */
export function NumbersBlock({ numbers }) {
  return (
    <Stack gap="xs">
      <Title order={3}>Yesterday's numbers ({formatDay(numbers.date)})</Title>
      <Table withTableBorder aria-label="Yesterday's numbers">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Number</Table.Th>
            <Table.Th>Yesterday</Table.Th>
            <Table.Th>7-day average</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {numbers.measures.map((m) => (
            <Table.Tr key={m.code}>
              <Table.Td>{m.label}</Table.Td>
              <Table.Td>{valueText(m.unit, m.value)}</Table.Td>
              <Table.Td>{m.unit === "PAISE" ? valueText("PAISE", m.averageWhole) : tenthsText(m.averageTenths)}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Table withTableBorder aria-label="Derived figures">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Figure</Table.Th>
            <Table.Th>Yesterday</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {numbers.derived.map((d) => (
            <Table.Tr key={d.code}>
              <Table.Td>
                {d.label}
                {d.provisional ? " (provisional)" : ""}
              </Table.Td>
              {/* Slice 37 (MM17): a figure whose KPI was not signed when the digest was built carries signed: false and no number (an older digest keeps its number, provisional). */}
              <Table.Td>{d.signed === false && d.tenthsPercent === null ? "Not signed" : tenthsPercentText(d.tenthsPercent)}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}

export function RestatementsBlock({ restatements }) {
  return (
    <Stack gap="xs">
      <Title order={3}>Restatements</Title>
      {restatements.length === 0 ? (
        <Text size="sm">No numbers were restated.</Text>
      ) : (
        <>
          <Text size="sm" c="dimmed">
            An earlier day's number was counted again and came out different. The frozen number is unchanged; the new one is shown beside it.
          </Text>
          <Stack gap={2} component="ul" m={0} pl="md">
            {restatements.map((r, i) => (
              <li key={`${r.code}-${r.date}-${r.foundOn}-${i}`}>
                <Text size="sm">{restatementText(r)}</Text>
              </li>
            ))}
          </Stack>
        </>
      )}
    </Stack>
  );
}
