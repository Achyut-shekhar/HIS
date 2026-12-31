// Monthly MIS (/mis/monthly): the packs by month, newest first. A pack is built on the 1st for the month before; the doctors see their own scorecard first, and
// three days later it is shared with the heads of department and the president (or the medical superintendent releases it sooner).
import { Anchor, Badge, Group, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { monthLabel } from "@his/shared/kpi-rules";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { formatInstant } from "../../shared/when.js";
import { MIS_PATHS } from "./mis-paths.js";
import { usePacks } from "./mis.queries.js";
import { QueryState, ShowMore } from "./parts.jsx";
import { AudienceBadge } from "./DigestView.jsx";

export const releaseWords = (p) => (p.released ? `Released on ${formatInstant(p.releasedAt)}` : p.audience === "SHADOW" ? "Not released (shadow)" : `Shared on ${formatInstant(p.releaseAt)}`);

export function MonthlyPacksPage() {
  const query = usePacks();
  const packs = query.data?.pages.flatMap((p) => p.packs) ?? [];
  return (
    <Stack maw={1000}>
      <PageHeader title="Monthly MIS">
        <Text size="sm" c="dimmed">
          The numbers of each month, built on the 1st. A KPI shows a number only when its definition is signed.
        </Text>
      </PageHeader>
      <QueryState query={query} what="the monthly packs" />
      {query.data && packs.length === 0 && <Text>No monthly pack has been built that you may see yet.</Text>}
      {packs.length > 0 && (
        <Table withTableBorder aria-label="Monthly packs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Month</Table.Th>
              <Table.Th>Audience</Table.Th>
              <Table.Th>Built</Table.Th>
              <Table.Th>Release</Table.Th>
              <Table.Th>KPIs without a number</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {packs.map((p) => (
              <Table.Tr key={p.id}>
                <Table.Td>
                  <Anchor component={Link} to={MIS_PATHS.monthlyOne(p.id)}>
                    {monthLabel(p.month)}
                  </Anchor>
                </Table.Td>
                <Table.Td>
                  <AudienceBadge audience={p.audience} />
                </Table.Td>
                <Table.Td>
                  <Group gap="xs">
                    {formatInstant(p.builtAt)}
                    {p.late && (
                      <Badge color="orange" variant="filled">
                        Built late
                      </Badge>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td>{releaseWords(p)}</Table.Td>
                <Table.Td>
                  {p.noNumberCount} of {p.kpiCount}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={query} />
    </Stack>
  );
}
