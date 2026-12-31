// Stores routes for purchase orders, goods receipt against an order and Below reorder level (slice 29, purchase builder). Each is a route object with a
// lazy page and a RequirePermission guard; URLs carry only ids (random UUIDs) and fixed words, never patient data or anything typed.
// - /stores/purchase-orders (pharmacy.purchase.read), /stores/purchase-orders/new (pharmacy.purchase.create), /stores/purchase-orders/:orderId and
//   /stores/purchase-orders/:orderId/print (pharmacy.purchase.read).
// - /stores/receipts-without-order (pharmacy.purchase.read): the read-only list of receipts without an order.
// - /stores/below-reorder (pharmacy.stock.read): the lists, and the Reorder levels tab.
// - /pharmacy/goods-receipts/against-order[/:orderId] (pharmacy.receipt.create): Goods receipt, Against an order.
import { useLocation } from "react-router";
import { RequirePermission } from "../platform/auth/index.js";
import { STORES_PERMISSIONS } from "./permissions.js";

/** Renders `Page` afresh for every navigation (keyed by the location), so a form opened again starts over with a new attempt. */
function remountPerVisit(Page) {
  return function PerVisit() {
    const { key } = useLocation();
    return <Page key={key} />;
  };
}

export const storesPurchaseRoutes = [
  {
    element: <RequirePermission code={STORES_PERMISSIONS.purchaseRead} hospitalWide />,
    children: [
      { path: "/stores/purchase-orders", lazy: async () => ({ Component: (await import("./purchase-orders/PurchaseOrdersPage.jsx")).PurchaseOrdersPage }) },
      { path: "/stores/receipts-without-order", lazy: async () => ({ Component: (await import("./purchase-orders/DirectReceiptsPage.jsx")).DirectReceiptsPage }) },
      { path: "/stores/purchase-orders/:orderId", lazy: async () => ({ Component: (await import("./purchase-orders/OrderPage.jsx")).OrderPage }) },
      { path: "/stores/purchase-orders/:orderId/print", lazy: async () => ({ Component: (await import("./purchase-orders/PrintOrderPage.jsx")).PrintOrderPage }) },
      {
        element: <RequirePermission code={STORES_PERMISSIONS.purchaseCreate} hospitalWide />,
        children: [
          { path: "/stores/purchase-orders/new", lazy: async () => ({ Component: remountPerVisit((await import("./purchase-orders/RaiseOrderPage.jsx")).RaiseOrderPage) }) },
        ],
      },
    ],
  },
  {
    element: <RequirePermission code={STORES_PERMISSIONS.stockRead} hospitalWide />,
    children: [{ path: "/stores/below-reorder", lazy: async () => ({ Component: (await import("./reorder/BelowReorderPage.jsx")).BelowReorderPage }) }],
  },
  {
    element: <RequirePermission code={STORES_PERMISSIONS.receiptCreate} hospitalWide />,
    children: [
      {
        path: "/pharmacy/goods-receipts/against-order",
        lazy: async () => ({ Component: remountPerVisit((await import("../pharmacy/receipts/GoodsReceiptAgainstOrderPage.jsx")).GoodsReceiptAgainstOrderPage) }),
      },
      {
        path: "/pharmacy/goods-receipts/against-order/:orderId",
        lazy: async () => ({ Component: remountPerVisit((await import("../pharmacy/receipts/GoodsReceiptAgainstOrderPage.jsx")).GoodsReceiptAgainstOrderPage) }),
      },
    ],
  },
];
