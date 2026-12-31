// Below reorder level (/stores/below-reorder): for the chosen store, the items at or below their reorder level on unexpired stock, and items that bounced
// often (3 or more out-of-stock bounces in 30 days). Marks: Essential, Bounced often. Tick items, then Create purchase order (main store; the purchase
// officer) or Raise indent to main store (a pharmacy or the OT store; the people who raise indents for that unit). The Reorder levels tab sets the levels.
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Checkbox, Group, Loader, Select, Stack, Table, Tabs, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { describeError } from "../../../shared/errors.js";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useStoreDirectory } from "../purchase-orders/purchase-orders.queries.js";
import { STORES_PERMISSIONS } from "../permissions.js";
import { storeKindWords } from "../words.js";
import { CreateOrderDialog } from "./CreateOrderDialog.jsx";
import { RaiseIndentDialog } from "./RaiseIndentDialog.jsx";
import { ReorderLevelsTab } from "./ReorderLevelsTab.jsx";
import { useBelowReorder } from "./reorder.queries.js";

export function BelowReorderPage() {
  const { can } = useAuth();
  const directory = useStoreDirectory();
  const stores = (directory.data?.stores ?? []).filter((s) => s.active && s.kind !== "TRANSIT");
  const [chosen, setChosen] = useState(null);
  const store = stores.find((s) => s.code === chosen) ?? stores.find((s) => s.kind === "MAIN") ?? stores[0] ?? null;
  const below = useBelowReorder(store?.code);
  const [ticked, setTicked] = useState({});
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState(null);
  const rows = below.data?.rows ?? [];
  const selected = rows.filter((r) => ticked[`${store?.code}:${r.itemId}`]);
  const isMain = store?.kind === "MAIN";
  const mayOrder = isMain && can(STORES_PERMISSIONS.purchaseCreate, { hospitalWide: true });
  const mayIndent = store !== null && !isMain && can(STORES_PERMISSIONS.indentCreate);
  const tick = (itemId, on) => setTicked((t) => ({ ...t, [`${store.code}:${itemId}`]: on }));
  return (
    <Stack maw={1100}>
      <PageHeader title="Below reorder level">
        <Text size="sm" c="dimmed">
          Items at or below their reorder level on stock that has not expired, and items that bounced often. Tick what to restock.
        </Text>
      </PageHeader>
      <Select
        label="Store"
        name="store"
        allowDeselect={false}
        w={260}
        data={stores.map((s) => ({ value: s.code, label: `${s.name} (${storeKindWords(s.kind)})` }))}
        value={store?.code ?? null}
        disabled={stores.length === 0}
        onChange={(v) => {
          setChosen(v);
          setNotice(null);
        }}
      />
      {directory.isError && !directory.data && (
        <Alert color="red" role="alert">
          {describeError(directory.error).message}
        </Alert>
      )}
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {directory.isPending && !directory.isError && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {store && (
        <Tabs defaultValue="below" keepMounted={false}>
          <Tabs.List>
            <Tabs.Tab value="below">Below reorder level</Tabs.Tab>
            <Tabs.Tab value="levels">Reorder levels</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="below" pt="md">
            <Stack>
              {below.isError && !below.data && (
                <Alert color="red" role="alert">
                  {describeError(below.error).message}
                </Alert>
              )}
              {below.isLoading && <Loader size="sm" />}
              {below.isSuccess && rows.length === 0 && (
                <Text size="sm" c="dimmed" role="status">
                  Nothing is below its reorder level in this store.
                </Text>
              )}
              {rows.length > 0 && (
                <Card withBorder aria-label="Items below reorder level">
                  <Stack gap="sm">
                    <Group justify="space-between">
                      <Text size="xs" c="dimmed">
                        As of {formatInstant(below.data.asOf)}
                      </Text>
                      <Group gap="xs">
                        {mayOrder && (
                          <Button size="xs" disabled={selected.length === 0} onClick={() => setDialog("order")}>
                            Create purchase order
                          </Button>
                        )}
                        {mayIndent && (
                          <Button size="xs" disabled={selected.length === 0 || !store.unit} onClick={() => setDialog("indent")}>
                            Raise indent to main store
                          </Button>
                        )}
                      </Group>
                    </Group>
                    <Table aria-label="Below reorder level">
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th />
                          <Table.Th>Item</Table.Th>
                          <Table.Th ta="right">Usable</Table.Th>
                          <Table.Th ta="right">Reorder level</Table.Th>
                          <Table.Th ta="right">Maximum</Table.Th>
                          <Table.Th ta="right">On order</Table.Th>
                          <Table.Th ta="right">In transit</Table.Th>
                          <Table.Th ta="right">Suggested units</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {rows.map((r) => (
                          <Table.Tr key={r.itemId} data-item={r.itemId}>
                            <Table.Td>
                              {(mayOrder || mayIndent) && (
                                <Checkbox
                                  aria-label={`Select ${r.itemName}`}
                                  checked={ticked[`${store.code}:${r.itemId}`] === true}
                                  onChange={(e) => tick(r.itemId, e.currentTarget.checked)}
                                />
                              )}
                            </Table.Td>
                            <Table.Td>
                              <Text size="sm">
                                {r.itemName} ({r.itemCode})
                              </Text>
                              <Group gap={4}>
                                {r.essential && (
                                  <Badge size="xs" variant="light">
                                    Essential
                                  </Badge>
                                )}
                                {r.bouncedOften && (
                                  <Badge size="xs" color="red" variant="light">
                                    Bounced often ({r.bounces30} in 30 days)
                                  </Badge>
                                )}
                              </Group>
                            </Table.Td>
                            <Table.Td ta="right">{r.usableUnits}</Table.Td>
                            <Table.Td ta="right">{r.reorderLevel ?? "-"}</Table.Td>
                            <Table.Td ta="right">{r.maxLevel ?? "-"}</Table.Td>
                            <Table.Td ta="right">{r.onOrderUnits}</Table.Td>
                            <Table.Td ta="right">{r.inTransitUnits}</Table.Td>
                            <Table.Td ta="right">{r.suggestedUnits}</Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </Stack>
                </Card>
              )}
            </Stack>
          </Tabs.Panel>
          <Tabs.Panel value="levels" pt="md">
            <ReorderLevelsTab storeCode={store.code} storeName={store.name} />
          </Tabs.Panel>
        </Tabs>
      )}
      {dialog === "order" && (
        <CreateOrderDialog rows={selected} canReadContracts={can(STORES_PERMISSIONS.rateContractRead, { hospitalWide: true })} onClose={() => setDialog(null)} />
      )}
      {dialog === "indent" && store?.unit && (
        <RaiseIndentDialog
          rows={selected}
          unit={store.unit}
          onClose={() => setDialog(null)}
          onRaised={() => {
            setDialog(null);
            setTicked({});
            setNotice("The indent is raised. The main store will issue against it.");
          }}
        />
      )}
    </Stack>
  );
}
