// The billing screens, lazy-loaded. Each needs a hospital-wide grant of its
// permission (prices and the catalogue belong to the hospital, not to a unit;
// the server checks the same on every request). The forms sit inside the read
// guard too, as the API needs read for both. URLs carry only ids (random
// UUIDs) and fixed words, never anything typed.
// The cashier's screens (Cashier, a receipt) need only billing.payment.collect
// and Charge exceptions only billing.charge.read: a cashier need not read the
// catalogue to collect a fee.
// The OPD bill (/opd/visits/:visitId/bill) opens for the cashier or any user who
// may read charges; Unpaid orders (/billing/orders-due) needs billing.charge.read.
// (The CSV import screens come with the import in slice 2b.)
import { Alert, Center } from "@mantine/core";
import { Outlet, useLocation } from "react-router";
import { RequirePermission, useAuth } from "../platform/auth/index.js";
import { BILLING_PERMISSIONS } from "./permissions.js";

export { BILLING_PERMISSIONS };

/** Renders `Page` afresh for every navigation (keyed by the location), so a form opened again starts over with a new attempt. */
function remountPerVisit(Page) {
  return function PerVisit() {
    const { key } = useLocation();
    return <Page key={key} />;
  };
}

/** Opens for a hospital-wide grant of any one of `codes` (the OPD bill: the cashier and the billing roles). */
function RequireAnyPermission({ codes }) {
  const { can } = useAuth();
  if (!codes.some((code) => can(code, { hospitalWide: true }))) {
    return (
      <Center mt="xl">
        <Alert color="gray" role="status" maw={480}>
          You do not have access to this screen. Ask IT if you need it.
        </Alert>
      </Center>
    );
  }
  return <Outlet />;
}

export const billingRoutes = [
  {
    element: <RequireAnyPermission codes={[BILLING_PERMISSIONS.paymentCollect, BILLING_PERMISSIONS.chargeRead]} />,
    children: [{ path: "/opd/visits/:visitId/bill", lazy: async () => ({ Component: (await import("./bill/BillPage.jsx")).BillPage }) }],
  },
  {
    element: <RequirePermission code={BILLING_PERMISSIONS.paymentCollect} hospitalWide />,
    children: [
      { path: "/billing/cashier", lazy: async () => ({ Component: (await import("./cashier/CashierPage.jsx")).CashierPage }) },
      { path: "/billing/cashier/receipts/:receiptId", lazy: async () => ({ Component: (await import("./receipts/ReceiptPage.jsx")).ReceiptPage }) },
      { path: "/billing/cashier/refunds/:refundId", lazy: async () => ({ Component: (await import("./refunds/RefundVoucherPage.jsx")).RefundVoucherPage }) },
    ],
  },
  {
    // Slice 16: deposits of admitted patients (the list and one admission's deposits), and the deposit receipt.
    element: <RequirePermission code={BILLING_PERMISSIONS.depositRead} hospitalWide />,
    children: [
      { path: "/billing/deposits", lazy: async () => ({ Component: (await import("./deposits/DepositsPage.jsx")).DepositsPage }) },
      { path: "/billing/deposits/:admissionId", lazy: async () => ({ Component: (await import("./deposits/DepositPage.jsx")).DepositPage }) },
    ],
  },
  {
    element: <RequireAnyPermission codes={[BILLING_PERMISSIONS.depositCollect, BILLING_PERMISSIONS.depositRead]} />,
    children: [{ path: "/billing/deposits/receipts/:receiptId", lazy: async () => ({ Component: (await import("./receipts/ReceiptPage.jsx")).ReceiptPage }) }],
  },
  {
    // Slice 24: the inpatient bill (search, one admission's account, one frozen bill).
    element: <RequirePermission code={BILLING_PERMISSIONS.ipBillRead} hospitalWide />,
    children: [
      { path: "/billing/inpatient-bills", lazy: async () => ({ Component: (await import("./ip-bill/IpBillsPage.jsx")).IpBillsPage }) },
      { path: "/billing/inpatient-bills/:admissionId", lazy: async () => ({ Component: (await import("./ip-bill/IpBillPage.jsx")).IpBillPage }) },
      { path: "/billing/inpatient-bills/:admissionId/bills/:billId", lazy: async () => ({ Component: (await import("./ip-bill/IpBillSnapshotPage.jsx")).IpBillSnapshotPage }) },
    ],
  },
  {
    // Slice 27: packages (the master, one package with its versions and prices).
    element: <RequirePermission code={BILLING_PERMISSIONS.packageRead} hospitalWide />,
    children: [
      { path: "/billing/packages", lazy: async () => ({ Component: (await import("./packages/PackagesPage.jsx")).PackagesPage }) },
      { path: "/billing/packages/:packageId", lazy: async () => ({ Component: (await import("./packages/PackagePage.jsx")).PackagePage }) },
    ],
  },
  {
    // Slice 25: the Dues page (patients whose stay ended with a final bill not made or an amount due).
    element: <RequirePermission code={BILLING_PERMISSIONS.duesRead} hospitalWide />,
    children: [{ path: "/billing/dues", lazy: async () => ({ Component: (await import("./dues/DuesPage.jsx")).DuesPage }) }],
  },
  {
    // Slice 27: the insurance desk (cases, one case, outstanding claims, deductions by reason, claim upload days).
    element: <RequirePermission code={BILLING_PERMISSIONS.insuranceRead} hospitalWide />,
    children: [
      { path: "/billing/insurance", lazy: async () => ({ Component: (await import("./insurance/InsuranceCasesPage.jsx")).InsuranceCasesPage }) },
      { path: "/billing/insurance/outstanding", lazy: async () => ({ Component: (await import("./insurance/OutstandingPage.jsx")).OutstandingPage }) },
      { path: "/billing/insurance/deductions", lazy: async () => ({ Component: (await import("./insurance/DeductionsPage.jsx")).DeductionsPage }) },
      { path: "/billing/insurance/upload-days", lazy: async () => ({ Component: (await import("./insurance/PayerRulesPage.jsx")).PayerRulesPage }) },
      { path: "/billing/insurance/:caseId", lazy: async () => ({ Component: (await import("./insurance/InsuranceCasePage.jsx")).InsuranceCasePage }) },
    ],
  },
  {
    element: <RequirePermission code={BILLING_PERMISSIONS.chargeRead} hospitalWide />,
    children: [
      {
        path: "/billing/charge-exceptions",
        lazy: async () => ({ Component: (await import("./charge-exceptions/ChargeExceptionsPage.jsx")).ChargeExceptionsPage }),
      },
      { path: "/billing/orders-due", lazy: async () => ({ Component: (await import("./orders-due/UnpaidOrdersPage.jsx")).UnpaidOrdersPage }) },
    ],
  },
  {
    element: <RequirePermission code={BILLING_PERMISSIONS.discountRead} hospitalWide />,
    children: [{ path: "/billing/discounts", lazy: async () => ({ Component: (await import("./discounts/DiscountsPage.jsx")).DiscountsPage }) }],
  },
  {
    // Slice 28: Approval limits by role and the billing settings (the interim bill's set day).
    element: <RequirePermission code={BILLING_PERMISSIONS.approvalLimitRead} hospitalWide />,
    children: [{ path: "/billing/approval-limits", lazy: async () => ({ Component: (await import("./limits/ApprovalLimitsPage.jsx")).ApprovalLimitsPage }) }],
  },
  {
    // Slice 28: Not billed (three lists, dates only in the address).
    element: <RequirePermission code={BILLING_PERMISSIONS.notBilledRead} hospitalWide />,
    children: [{ path: "/billing/not-billed", lazy: async () => ({ Component: (await import("./not-billed/NotBilledPage.jsx")).NotBilledPage }) }],
  },
  {
    element: <RequirePermission code={BILLING_PERMISSIONS.dayClose} hospitalWide />,
    children: [{ path: "/billing/day-close", lazy: async () => ({ Component: (await import("./day-close/DayClosePage.jsx")).DayClosePage }) }],
  },
  {
    element: <RequirePermission code={BILLING_PERMISSIONS.refundRead} hospitalWide />,
    children: [{ path: "/billing/refunds", lazy: async () => ({ Component: (await import("./refunds/RefundsPage.jsx")).RefundsPage }) }],
  },
  {
    element: <RequirePermission code={BILLING_PERMISSIONS.read} hospitalWide />,
    children: [
      { path: "/billing", lazy: async () => ({ Component: (await import("./catalogue/CataloguePage.jsx")).CataloguePage }) },
      { path: "/billing/services/:serviceId", lazy: async () => ({ Component: (await import("./services/ServicePage.jsx")).ServicePage }) },
      {
        element: <RequirePermission code={BILLING_PERMISSIONS.tariffPropose} hospitalWide />,
        children: [
          {
            path: "/billing/changes/new",
            lazy: async () => ({ Component: remountPerVisit((await import("./changes/ProposeChangePage.jsx")).ProposeChangePage) }),
          },
        ],
      },
      {
        element: <RequirePermission code={BILLING_PERMISSIONS.cataloguePropose} hospitalWide />,
        children: [
          {
            path: "/billing/catalogue/changes/new",
            lazy: async () => ({ Component: remountPerVisit((await import("./catalogue-changes/CatalogueChangePage.jsx")).CatalogueChangePage) }),
          },
        ],
      },
    ],
  },
];
