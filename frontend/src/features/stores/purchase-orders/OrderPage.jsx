// One purchase order (/stores/purchase-orders/:orderId): its state, vendor, dates, lines with the rates and totals the server priced, and its receipts.
// Print (once it is approved), Cancel (before any receipt) and Short-close (a part-received order whose rest will not come) follow the server's youCan
// flags. Receive against it goes to the goods receipt. A waiting order links to its approval request.
import { useState } from "react";
import { Alert, Anchor, Button, Card, Center, Group, Loader, Stack, Text, Title } from "@mantine/core";
import { Link, useParams } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { STORES_PERMISSIONS } from "../permissions.js";
import { AboveLimitMark, OrderLines, OrderStatus } from "./OrderBits.jsx";
import { OrderActionDialog } from "./OrderActionDialog.jsx";
import { ReceiptsList } from "./ReceiptsList.jsx";
import { usePurchaseOrder } from "./purchase-orders.queries.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PURCHASE_ORDERS = Object.freeze({ label: "Purchase orders", to: "/stores/purchase-orders" });

export function OrderPage() {
  const { orderId } = useParams();
  const valid = UUID.test(orderId ?? "");
  const query = usePurchaseOrder(orderId, { enabled: valid });
  const { can } = useAuth();
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState(null);
  const order = query.data?.order;
  if (!valid) {
    return (
      <Alert color="gray" role="status" maw={480}>
        This is not a purchase order address.
      </Alert>
    );
  }
  return (
    <Stack maw={1100}>
      <PageHeader title={order ? `Purchase order ${order.number}` : "Purchase order"} parents={[PURCHASE_ORDERS]} current={order ? order.number : "Purchase order"} />
      {query.isPending && !query.isError && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {query.isError && !order && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(query.error).message}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {order && (
        <>
          <Card withBorder aria-label="Order">
            <Stack gap="xs">
              <Group justify="space-between" align="flex-start">
                <Group gap="sm">
                  <OrderStatus order={order} />
                  <AboveLimitMark order={order} />
                </Group>
                <Group gap="xs">
                  {order.youCan.print && (
                    <Button component={Link} to={`/stores/purchase-orders/${order.id}/print`} variant="default" size="xs">
                      Print
                    </Button>
                  )}
                  {order.youCan.receive && can(STORES_PERMISSIONS.receiptCreate, { hospitalWide: true }) && (
                    <Button component={Link} to={`/pharmacy/goods-receipts/against-order/${order.id}`} variant="default" size="xs">
                      Receive against this order
                    </Button>
                  )}
                  {order.youCan.shortClose && (
                    <Button variant="default" size="xs" onClick={() => setDialog("short-close")}>
                      Short-close
                    </Button>
                  )}
                  {order.youCan.cancel && (
                    <Button variant="default" color="red" size="xs" onClick={() => setDialog("cancel")}>
                      Cancel the order
                    </Button>
                  )}
                </Group>
              </Group>
              <Text size="sm">Vendor: {order.vendor.name}</Text>
              <Text size="sm">
                Ordered {formatDay(order.orderDate)} by {order.raisedBy.fullName}; expected {formatDay(order.expectedDate)}. Deliver to the main store.
              </Text>
              {order.note && (
                <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                  Note: {order.note}
                </Text>
              )}
              {order.decidedBy && (
                <Text size="sm">
                  {order.status === "REJECTED" ? "Rejected" : "Approved"} by {order.decidedBy.fullName}
                  {order.decidedAt ? ` on ${formatInstant(order.decidedAt)}` : ""}.
                </Text>
              )}
              {order.closedReason && <Text size="sm">Reason: {order.closedReason}</Text>}
              {order.status === "WAITING" && order.approvalRequestId && (
                <Text size="sm">
                  Waiting for approval.{" "}
                  <Anchor component={Link} to={`/approvals/${order.approvalRequestId}`} size="sm">
                    Open the request
                  </Anchor>
                </Text>
              )}
            </Stack>
          </Card>
          <Card withBorder aria-label="Lines of the order">
            <Stack gap="sm">
              <Title order={3} size="h4">
                Lines
              </Title>
              <OrderLines order={order} />
              <Text size="xs" c="dimmed">
                Rates are the vendor's contract rates on the order date, per pack. Total <Money paise={order.totalPaise} />.
              </Text>
            </Stack>
          </Card>
          {["APPROVED", "PARTLY_RECEIVED", "RECEIVED", "SHORT_CLOSED"].includes(order.status) && <ReceiptsList orderId={order.id} />}
        </>
      )}
      {dialog && order && (
        <OrderActionDialog
          action={dialog}
          order={order}
          onClose={() => setDialog(null)}
          onDone={(done) => {
            setDialog(null);
            setNotice(done === "cancel" ? "The order is cancelled." : "The order is short-closed.");
          }}
        />
      )}
    </Stack>
  );
}
