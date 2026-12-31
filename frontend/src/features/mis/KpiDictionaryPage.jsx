// KPI dictionary (/mis/kpis): every KPI with its status, the signed version, what the code counts, its target and a History page. A number appears in a pack only
// for a KPI whose definition is signed by the medical superintendent. The quality team proposes a definition on the KPI's own page; it waits for the signature.
import { Anchor, Badge, Group, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { KPI_CATEGORY_LABELS, formatKpiValue } from "@his/shared/kpi-rules";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { StatusBadge, signedText, targetText } from "./kpi-parts.jsx";
import { MIS_PATHS } from "./mis-paths.js";
import { useKpis } from "./mis.queries.js";
import { QueryState } from "./parts.jsx";

/** "from 80% to 100%" or "none set". */
export const rangeText = (kpi) => (kpi.targetRange ? `${formatKpiValue(kpi.unit, kpi.targetRange.min)} to ${formatKpiValue(kpi.unit, kpi.targetRange.max)}` : "No target is set for this KPI");

export function PendingBadge() {
  return (
    <Badge color="blue" variant="light">
      Waiting for signature
    </Badge>
  );
}

export function KpiDictionaryPage() {
  const query = useKpis();
  const kpis = query.data?.kpis ?? [];
  const categories = [...new Set(kpis.map((k) => k.category))];
  return (
    <Stack maw={1200}>
      <PageHeader title="KPI dictionary">
        <Text size="sm" c="dimmed">
          What each KPI means and how the code counts it. No KPI shows a number without a definition signed by the medical superintendent. A KPI whose counting changed after it was signed
          needs signing again.
        </Text>
      </PageHeader>
      <QueryState query={query} what="the KPI dictionary" />
      {categories.map((category) => (
        <Stack key={category} gap="xs" component="section" aria-label={KPI_CATEGORY_LABELS?.[category] ?? category}>
          <Title order={3}>{KPI_CATEGORY_LABELS?.[category] ?? category}</Title>
          <Table withTableBorder aria-label={`${KPI_CATEGORY_LABELS?.[category] ?? category} KPIs`}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>KPI</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th>What the code counts</Table.Th>
                <Table.Th>Target</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {kpis
                .filter((k) => k.category === category)
                .map((k) => (
                  <Table.Tr key={k.code}>
                    <Table.Td>{k.label}</Table.Td>
                    <Table.Td>
                      <Group gap={6} wrap="wrap">
                        <StatusBadge status={k.status} />
                        {k.current && <Text size="xs" c="dimmed">{signedText(k.current.version)}</Text>}
                        {k.pending && <PendingBadge />}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{k.source}</Text>
                    </Table.Td>
                    <Table.Td>{targetText(k.unit, k.current?.target ?? null)}</Table.Td>
                    <Table.Td>
                      <Anchor component={Link} to={MIS_PATHS.kpiOne(k.code)} size="sm" aria-label={`History of ${k.label}`}>
                        History
                      </Anchor>
                    </Table.Td>
                  </Table.Tr>
                ))}
            </Table.Tbody>
          </Table>
        </Stack>
      ))}
    </Stack>
  );
}
