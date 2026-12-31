// Receipts without an order (/stores/receipts-without-order): the read-only list of goods received with no purchase order, for the materials manager and
// the purchase officer (pharmacy.purchase.read). Receiving itself stays with the people who hold pharmacy.receipt.create.
import { Stack, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { DirectReceiptsCard } from "../../pharmacy/receipts/GoodsReceiptAgainstOrderPage.jsx";

export function DirectReceiptsPage() {
  return (
    <Stack maw={1100}>
      <PageHeader title="Receipts without an order">
        <Text size="sm" c="dimmed">
          Goods received directly, with no purchase order, newest first.
        </Text>
      </PageHeader>
      <DirectReceiptsCard />
    </Stack>
  );
}
