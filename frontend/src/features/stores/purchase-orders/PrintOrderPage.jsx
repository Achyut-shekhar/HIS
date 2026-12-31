// Print a purchase order (/stores/purchase-orders/:orderId/print): the vendor, the lines with their rates and totals, and the delivery date, from the
// order the screen already read (GET /pharmacy/purchase-orders/:id; there is no print route). Only an approved, part-received or received order prints
// (the server's youCan.print). The browser's own print dialog does the printing; nothing is saved or put in the address.
import { Alert, Button, Center, Group, Loader, Stack, Text } from "@mantine/core";
import { Link, useParams } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { formatRupees } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, SLIP_ORG, usePrint } from "../../../shared/print.jsx";
import { formatDay } from "../../../shared/when.js";
import { usePurchaseOrder } from "./purchase-orders.queries.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cell = { border: "1px solid #444", padding: "4px 6px", textAlign: "left", fontSize: "12px" };
const num = { ...cell, textAlign: "right" };

/** The printable order: plain HTML, black on white. */
export function OrderDocument({ order }) {
  return (
    <div style={{ fontFamily: "Arial, sans-serif", color: "#000", background: "#fff", padding: "8px", maxWidth: "190mm" }}>
      <h2 style={{ margin: 0 }}>{SLIP_ORG}</h2>
      <h3 style={{ margin: "4px 0 8px" }}>Purchase order {order.number}</h3>
      <p style={{ margin: "2px 0", fontSize: "13px" }}>Vendor: {order.vendor.name}</p>
      <p style={{ margin: "2px 0", fontSize: "13px" }}>Order date: {formatDay(order.orderDate)}</p>
      <p style={{ margin: "2px 0", fontSize: "13px" }}>Expected delivery: {formatDay(order.expectedDate)} to the main store</p>
      {order.note && <p style={{ margin: "2px 0", fontSize: "13px" }}>Note: {order.note}</p>}
      <table style={{ borderCollapse: "collapse", width: "100%", marginTop: "8px" }}>
        <thead>
          <tr>
            <th style={cell}>Item</th>
            <th style={num}>Packs</th>
            <th style={num}>Units a pack</th>
            <th style={num}>Rate a pack</th>
            <th style={num}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((l) => (
            <tr key={l.id}>
              <td style={cell}>
                {l.item.name} ({l.item.code})
              </td>
              <td style={num}>{l.packs}</td>
              <td style={num}>{l.packSize}</td>
              <td style={num}>{formatRupees(l.ratePackPaise)}</td>
              <td style={num}>{formatRupees(l.lineTotalPaise)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th style={num} colSpan={4}>
              Total
            </th>
            <th style={num}>{formatRupees(order.totalPaise)}</th>
          </tr>
        </tfoot>
      </table>
      <p style={{ marginTop: "12px", fontSize: "12px" }}>Approved by: {order.decidedBy?.fullName ?? ""}</p>
    </div>
  );
}

export function PrintOrderPage() {
  const { orderId } = useParams();
  const valid = UUID.test(orderId ?? "");
  const query = usePurchaseOrder(orderId, { enabled: valid });
  const { printing, print } = usePrint();
  const order = query.data?.order;
  if (!valid) {
    return (
      <Alert color="gray" role="status" maw={480}>
        This is not a purchase order address.
      </Alert>
    );
  }
  return (
    <Stack maw={900}>
      <PageHeader
        title="Print purchase order"
        parents={[
          { label: "Purchase orders", to: "/stores/purchase-orders" },
          { label: "Order", to: `/stores/purchase-orders/${orderId}` },
        ]}
      />
      {query.isPending && !query.isError && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {query.isError && !order && (
        <Alert color="red" role="alert">
          {describeError(query.error).message}
        </Alert>
      )}
      {order && !order.youCan.print && (
        <Alert color="gray" role="status">
          This order cannot be printed in its state. An order is printed once it is approved.
        </Alert>
      )}
      {order && order.youCan.print && (
        <>
          <Group>
            <Button onClick={() => print("order")}>Print</Button>
            <Button component={Link} to={`/stores/purchase-orders/${orderId}`} variant="default">
              Back to the order
            </Button>
          </Group>
          <Text size="sm" c="dimmed">
            Preview of what prints.
          </Text>
          <div aria-label="Purchase order to print">
            <OrderDocument order={order} />
          </div>
          {printing === "order" && (
            <PrintRoot>
              <OrderDocument order={order} />
            </PrintRoot>
          )}
        </>
      )}
    </Stack>
  );
}
