// Assets (/facilities/assets, facilities.asset.read): the register, searched by name, code, make or serial number and filtered by kind, unit, category, status
// and flag. The search is a POST (the typed text goes in the body); Register asset is offered to those who hold facilities.asset.manage (the server decides
// which kind they may add).
import { useState } from "react";
import { Anchor, Button, Card, Group, NativeSelect, Stack, Table, Text, TextInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { Link } from "react-router";
import { ASSET_FLAGS, ASSET_KINDS, ASSET_STATUSES } from "@his/shared/facilities-rules";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { FACILITIES_PERMISSIONS } from "../permissions.js";
import { assetCategoryWords, assetFlagWords, assetKindWords, assetStatusWords, criticalityWords } from "../words.js";
import { useAssets, useFacilityLookups } from "./assets.queries.js";
import { categoryOptions, FlagBadges, QueryState, StatusBadge, unitOptions } from "./parts.jsx";

const all = (label, items, words) => [{ value: "", label }, ...items.map((v) => ({ value: v, label: words(v) }))];

export function AssetsPage() {
  const { can } = useAuth();
  const [filters, setFilters] = useState({ q: "", kind: "", unitId: "", category: "", status: "", flag: "" });
  const [debouncedQ] = useDebouncedValue(filters.q, 300);
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setFilters((f) => ({ ...f, [name]: value }));
  };
  const lookups = useFacilityLookups();
  const list = useAssets({ ...filters, q: debouncedQ });
  const rows = (list.data?.pages ?? []).flatMap((p) => p.assets);
  return (
    <Stack maw={1200}>
      <PageHeader
        title="Assets"
        parents={[]}
        action={
          can(FACILITIES_PERMISSIONS.assetManage) && (
            <Button component={Link} to="/facilities/assets/new">
              Register asset
            </Button>
          )
        }
      >
        <Text size="sm" c="dimmed">
          Biomedical equipment and the building's plant, with what is due on each. Do not write patient names anywhere here.
        </Text>
      </PageHeader>
      <Card withBorder>
        <Group align="flex-end" gap="sm">
          <TextInput label="Search" description="Name, code, make or serial number" name="q" value={filters.q} onChange={set("q")} maxLength={80} />
          <NativeSelect label="Kind" data={all("All kinds", ASSET_KINDS, assetKindWords)} value={filters.kind} onChange={set("kind")} />
          <NativeSelect label="Unit" data={unitOptions(lookups.data?.units, "All units")} value={filters.unitId} onChange={set("unitId")} />
          <NativeSelect label="Category" data={[{ value: "", label: "All categories" }, ...categoryOptions(filters.kind || null)]} value={filters.category} onChange={set("category")} />
          <NativeSelect label="Status" data={all("All statuses", ASSET_STATUSES, assetStatusWords)} value={filters.status} onChange={set("status")} />
          <NativeSelect label="Flag" data={all("All flags", ASSET_FLAGS, assetFlagWords)} value={filters.flag} onChange={set("flag")} />
        </Group>
      </Card>
      <QueryState query={list} what="assets" />
      {list.isSuccess && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No asset matches these filters.
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Assets">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Code</Table.Th>
              <Table.Th>Name</Table.Th>
              <Table.Th>Category</Table.Th>
              <Table.Th>Location</Table.Th>
              <Table.Th>Criticality</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>PM due</Table.Th>
              <Table.Th>Calibration due</Table.Th>
              <Table.Th>Flags</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/facilities/assets/${a.id}`} size="sm">
                    {a.code}
                  </Anchor>
                </Table.Td>
                <Table.Td>
                  {a.name}
                  <Text size="xs" c="dimmed">
                    {[a.make, a.model].filter(Boolean).join(" ")}
                  </Text>
                </Table.Td>
                <Table.Td>{assetCategoryWords(a.category)}</Table.Td>
                <Table.Td>
                  {a.unit.name}
                  <Text size="xs" c="dimmed">
                    {a.place}
                  </Text>
                </Table.Td>
                <Table.Td>{criticalityWords(a.criticality)}</Table.Td>
                <Table.Td>
                  <StatusBadge status={a.status} />
                </Table.Td>
                <Table.Td>{a.pmDueOn ? formatDay(a.pmDueOn) : "-"}</Table.Td>
                <Table.Td>{a.calibrationDueOn ? formatDay(a.calibrationDueOn) : "-"}</Table.Td>
                <Table.Td>
                  <FlagBadges flags={a.flags} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {list.hasNextPage && (
        <Group>
          <Button variant="default" onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>
            Show more
          </Button>
        </Group>
      )}
    </Stack>
  );
}
