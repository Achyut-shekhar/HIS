// Purchase orders (/stores/purchase-orders): the orders by state, Overdue ones too (approved or partly received past the expected date), newest first.
// Raise a purchase order (the purchase officer) goes to the form. An order above the viewer's own approval limit is marked. Needs pharmacy.purchase.read.
import { useState } from "react";
import { Alert, Anchor, Button, Card, Center, Group, Loader, Select, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { PURCHASE_ORDER_FILTERS } from "@his/shared/contracts/stores";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { STORES_PERMISSIONS } from "../permissions.js";
import { orderStatusWords } from "../words.js";
import { AboveLimitMark, OrderStatus } from "./OrderBits.jsx";
import { usePurchaseOrders, useStoreVendors } from "./purchase-orders.queries.js";

const FILTER_WORDS = (value) => (value === "OVERDUE" ? "Overdue" : orderStatusWords(value));

export function PurchaseOrdersPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState("");
  const [vendorId, setVendorId] = useState("");
  const vendors = useStoreVendors("");
  const query = usePurchaseOrders({ status, vendorId });
  const orders = query.data?.pages.flatMap((p) => p.orders) ?? [];
  const mayRaise = can(STORES_PERMISSIONS.purchaseCreate, { hospitalWide: true });
  return (
    <Stack maw={1100}>
      <PageHeader
        title="Purchase orders"
        action={
          mayRaise ? (
            <Button component={Link} to="/stores/purchase-orders/new">
              Raise a purchase order
            </Button>
          ) : null
        }
      >
        <Text size="sm" c="dimmed">
          Orders to vendors for the main store, with their state. Raising an order asks for approval.
        </Text>
      </PageHeader>
      <Group align="flex-end" gap="md">
        <Select
          label="Show"
          name="status"
          allowDeselect={false}
          w={220}
          data={[{ value: "", label: "All orders" }, ...PURCHASE_ORDER_FILTERS.map((s) => ({ value: s, label: FILTER_WORDS(s) }))]}
          value={status}
          onChange={(v) => setStatus(v ?? "")}
        />
        <Select
          label="Vendor"
          name="vendor"
          allowDeselect={false}
          w={260}
          data={[{ value: "", label: "Every vendor" }, ...(vendors.data?.vendors ?? []).map((v) => ({ value: v.id, label: v.name }))]}
          value={vendorId}
          onChange={(v) => setVendorId(v ?? "")}
        />
      </Group>
      {query.isError && !query.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(query.error).message}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isPending && !query.isError && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {query.isSuccess && orders.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No purchase order matches.
        </Text>
      )}
      {orders.length > 0 && (
        <Card withBorder aria-label="Purchase orders">
          <Table aria-label="Orders">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Order</Table.Th>
                <Table.Th>Vendor</Table.Th>
                <Table.Th>Ordered</Table.Th>
                <Table.Th>Expected</Table.Th>
                <Table.Th>State</Table.Th>
                <Table.Th ta="right">Lines</Table.Th>
                <Table.Th ta="right">Total</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {orders.map((o) => (
                <Table.Tr key={o.id} data-order={o.id}>
                  <Table.Td>
                    <Anchor component={Link} to={`/stores/purchase-orders/${o.id}`} size="sm">
                      {o.number}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>{o.vendor.name}</Table.Td>
                  <Table.Td>{formatDay(o.orderDate)}</Table.Td>
                  <Table.Td>{formatDay(o.expectedDate)}</Table.Td>
                  <Table.Td>
                    <Group gap={6}>
                      <OrderStatus order={o} />
                      <AboveLimitMark order={o} />
                    </Group>
                  </Table.Td>
                  <Table.Td ta="right">{o.lineCount}</Table.Td>
                  <Table.Td ta="right">
                    <Money paise={o.totalPaise} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {query.hasNextPage && (
            <Group mt="sm">
              <Button variant="default" size="xs" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
                Show more orders
              </Button>
            </Group>
          )}
        </Card>
      )}
    </Stack>
  );
}
