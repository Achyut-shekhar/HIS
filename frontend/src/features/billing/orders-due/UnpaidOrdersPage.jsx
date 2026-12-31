// Unpaid orders (/billing/orders-due) for the billing roles: the same Orders
// due list as the cashier's, read-only (no Collect). Each row opens the
// visit's OPD bill.
import { Stack, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { OrdersDue } from "../cashier/OrdersDue.jsx";

export function UnpaidOrdersPage() {
  return (
    <Stack maw={1200}>
      <PageHeader title="Unpaid orders">
        <Text size="sm" c="dimmed">
          Tests and procedures ordered but not yet paid, so none is lost. Only the cashier collects.
        </Text>
      </PageHeader>
      <OrdersDue title="Unpaid orders" />
    </Stack>
  );
}
