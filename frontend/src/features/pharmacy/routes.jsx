// The pharmacy screens, lazy-loaded. Each needs a hospital-wide grant of its
// permission (the server checks the same on every request). URLs carry only
// ids (random UUIDs) and fixed words: never a name, a UHID or anything typed.
// - /pharmacy/dispenses: To hand over. /pharmacy/dispenses/:id: one dispense.
// - /pharmacy/prescriptions/:id/dispense: the Dispense form (from Prescriptions,
//   which the OPD feature owns).
// - /pharmacy/goods-receipts: Goods receipt (needs the receipt and stock grants).
// - /pharmacy/stock, /pharmacy/near-expiry, /pharmacy/expired, /pharmacy/bounces (register grant): stock grant (Stock and Near expiry have a store picker; Expired
//   lists expired batches and proposes Write off expired, which also needs the count grant of the store).
// - /pharmacy/formulary: Formulary (medicines, generics, dose rules); /pharmacy/formulary/dose-rules/propose: the dose rule
//   form (pharmacy.master.read; the form also pharmacy.master.propose). /pharmacy/vendors: Vendors (pharmacy.master.read).
// - /pharmacy/registers/h1 and /pharmacy/registers/narcotic: register grant.
// - /pharmacy/implants: the Implant register (ot.schedule.read or pharmacy.register.read, hospital-wide).
// - Slice 20: /pharmacy/medicine-orders (pharmacy.medication.verify); /pharmacy/ward-dispensing and /pharmacy/ward-dispensing/:admissionId
//   (pharmacy.ward.dispense); /pharmacy/returns (pharmacy.return.check). The ids are random UUIDs.
import { Alert, Center } from "@mantine/core";
import { Outlet, useLocation } from "react-router";
import { RequirePermission, useAuth } from "../platform/auth/index.js";
import { RequireAnyPermission } from "../inpatient/setup/RequireAnyPermission.jsx";
import { PHARMACY_PERMISSIONS } from "./permissions.js";

export { PHARMACY_PERMISSIONS };

function RequireExpiredAccess() {
  const { can } = useAuth();
  if (can(PHARMACY_PERMISSIONS.stockRead, { hospitalWide: true }) || can("pharmacy.count.do")) return <Outlet />;
  return (
    <Center mt="xl">
      <Alert color="gray" role="status" maw={480}>
        You do not have access to this screen. Ask IT if you need it.
      </Alert>
    </Center>
  );
}

/** Renders `Page` afresh for every navigation (keyed by the location), so a form opened again starts over with a new attempt. */
function remountPerVisit(Page) {
  return function PerVisit() {
    const { key } = useLocation();
    return <Page key={key} />;
  };
}

export const pharmacyRoutes = [
  {
    element: <RequirePermission code={PHARMACY_PERMISSIONS.masterRead} hospitalWide />,
    children: [
      { path: "/pharmacy/formulary", lazy: async () => ({ Component: (await import("./masters/FormularyPage.jsx")).FormularyPage }) },
      { path: "/pharmacy/vendors", lazy: async () => ({ Component: (await import("./masters/VendorsPage.jsx")).VendorsPage }) },
      {
        element: <RequirePermission code={PHARMACY_PERMISSIONS.masterPropose} hospitalWide />,
        children: [
          {
            path: "/pharmacy/formulary/dose-rules/propose",
            lazy: async () => ({ Component: remountPerVisit((await import("./masters/DoseRulesProposePage.jsx")).DoseRulesProposePage) }),
          },
        ],
      },
    ],
  },
  {
    element: <RequirePermission code={PHARMACY_PERMISSIONS.dispense} hospitalWide />,
    children: [
      { path: "/pharmacy/dispenses", lazy: async () => ({ Component: (await import("./dispense/ToHandOverPage.jsx")).ToHandOverPage }) },
      { path: "/pharmacy/dispenses/:dispenseId", lazy: async () => ({ Component: (await import("./dispense/DispenseViewPage.jsx")).DispenseViewPage }) },
      {
        path: "/pharmacy/prescriptions/:prescriptionId/dispense",
        lazy: async () => ({ Component: remountPerVisit((await import("./dispense/DispensePage.jsx")).DispensePage) }),
      },
    ],
  },
  {
    element: <RequirePermission code={PHARMACY_PERMISSIONS.medicationVerify} hospitalWide />,
    children: [{ path: "/pharmacy/medicine-orders", lazy: async () => ({ Component: (await import("./medication/MedicineOrdersPage.jsx")).MedicineOrdersPage }) }],
  },
  {
    element: <RequirePermission code={PHARMACY_PERMISSIONS.wardDispense} hospitalWide />,
    children: [
      { path: "/pharmacy/ward-dispensing", lazy: async () => ({ Component: (await import("./medication/WardDispensingPage.jsx")).WardDispensingPage }) },
      {
        path: "/pharmacy/ward-dispensing/:admissionId",
        lazy: async () => ({ Component: remountPerVisit((await import("./medication/WardDispensePatientPage.jsx")).WardDispensePatientPage) }),
      },
    ],
  },
  {
    element: <RequirePermission code={PHARMACY_PERMISSIONS.returnCheck} hospitalWide />,
    children: [{ path: "/pharmacy/returns", lazy: async () => ({ Component: (await import("./returns/ReturnsPage.jsx")).ReturnsPage }) }],
  },
  {
    element: <RequirePermission code={PHARMACY_PERMISSIONS.receiptCreate} hospitalWide />,
    children: [
      {
        element: <RequirePermission code={PHARMACY_PERMISSIONS.formularyRead} hospitalWide />,
        children: [
          {
            path: "/pharmacy/goods-receipts",
            lazy: async () => ({ Component: remountPerVisit((await import("./receipts/GoodsReceiptPage.jsx")).GoodsReceiptPage) }),
          },
        ],
      },
    ],
  },
  {
    element: <RequirePermission code={PHARMACY_PERMISSIONS.stockRead} hospitalWide />,
    children: [
      { path: "/pharmacy/stock", lazy: async () => ({ Component: (await import("./stock/StockPage.jsx")).StockPage }) },
      { path: "/pharmacy/near-expiry", lazy: async () => ({ Component: (await import("./stock/NearExpiryPage.jsx")).NearExpiryPage }) },
    ],
  },
  {
    // Expired: stock readers (hospital-wide), or a counter of a unit (count.do), who sees only that unit's store (ST-A6).
    element: <RequireExpiredAccess />,
    children: [{ path: "/pharmacy/expired", lazy: async () => ({ Component: (await import("./stock/ExpiredPage.jsx")).ExpiredPage }) }],
  },
  {
    element: <RequireAnyPermission codes={[PHARMACY_PERMISSIONS.implantRegister, PHARMACY_PERMISSIONS.registerRead]} />,
    children: [{ path: "/pharmacy/implants", lazy: async () => ({ Component: (await import("./registers/ImplantRegisterPage.jsx")).ImplantRegisterPage }) }],
  },
  {
    element: <RequirePermission code={PHARMACY_PERMISSIONS.registerRead} hospitalWide />,
    children: [
      { path: "/pharmacy/bounces", lazy: async () => ({ Component: (await import("./stock/BouncesPage.jsx")).BouncesPage }) },
      { path: "/pharmacy/registers/h1", lazy: async () => ({ Component: (await import("./registers/RegisterPage.jsx")).H1RegisterPage }) },
      { path: "/pharmacy/registers/narcotic", lazy: async () => ({ Component: (await import("./registers/RegisterPage.jsx")).NarcoticRegisterPage }) },
    ],
  },
];
