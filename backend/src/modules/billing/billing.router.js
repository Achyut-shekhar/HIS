// The billing module's routes, under /api/v1/billing. Every route needs a live
// session (and the CSRF token on writes) first; each route then checks its own
// permissions, hospital-wide (prices and the catalogue belong to the
// hospital, not to a unit). Price reads use prisma directly: prices are not
// patient data. Receipts and charge exceptions name patients (slice 3): a
// receipt opened is logged (recordAccess); the exceptions are a work list. Discounts and refunds (slice 10a) name
// patients too: the refund voucher opened is logged, the reports are POSTs.
import express from "express";
import { cashierSessionsRoutes } from "./features/cashier-sessions/cashier-sessions.routes.js";
import { catalogueRoutes } from "./features/catalogue/catalogue.routes.js";
import { catalogueChangesRoutes } from "./features/catalogue-changes/catalogue-changes.routes.js";
import { chargesRoutes } from "./features/charges/charges.routes.js";
import { concessionsRoutes } from "./features/concessions/concessions.routes.js";
import { discountReportRoutes } from "./features/discount-report/discount-report.routes.js";
import { limitsRoutes } from "./features/limits/limits.routes.js";
import { dayCloseRoutes } from "./features/day-close/day-close.routes.js";
import { depositsRoutes } from "./features/deposits/deposits.routes.js";
import { duesRoutes } from "./features/dues/dues.routes.js";
import { discountsRoutes } from "./features/discounts/discounts.routes.js";
import { insuranceRoutes } from "./features/insurance/insurance.routes.js";
import { ipBillRoutes } from "./features/ip-bill/ip-bill.routes.js";
import { attachRoutes } from "./features/package-attach/attach.routes.js";
import { packagesRoutes } from "./features/packages/packages.routes.js";
import { notBilledRoutes } from "./features/not-billed/not-billed.routes.js";
import { payerChangeRoutes } from "./features/payer-change/payer-change.routes.js";
import { priceListsRoutes } from "./features/price-lists/price-lists.routes.js";
import { receiptsRoutes } from "./features/receipts/receipts.routes.js";
import { refundsRoutes } from "./features/refunds/refunds.routes.js";
import { settingsRoutes } from "./features/settings/settings.routes.js";
import { tariffChangesRoutes } from "./features/tariff-changes/tariff-changes.routes.js";
import { tariffsRoutes } from "./features/tariffs/tariffs.routes.js";

export function billingRouter({ auth, prisma, now, approvals, facts = null }) {
  const router = express.Router();
  router.use(auth.authenticate());
  const deps = { prisma, now, approvals, auth, facts };
  router.use(priceListsRoutes(deps));
  router.use(catalogueRoutes(deps));
  router.use(tariffsRoutes(deps));
  router.use(tariffChangesRoutes(deps));
  router.use(catalogueChangesRoutes(deps));
  router.use(chargesRoutes(deps));
  router.use(cashierSessionsRoutes(deps));
  router.use(receiptsRoutes(deps));
  router.use(depositsRoutes(deps));
  router.use(discountReportRoutes(deps)); // slice 28: the monthly discounts report (before the discount routes)
  router.use(discountsRoutes(deps));
  router.use(refundsRoutes(deps));
  router.use(ipBillRoutes(deps)); // slice 24: the inpatient bill, settlement, the deposit refund at discharge and the discharge credit
  router.use(duesRoutes(deps)); // slice 25: the Dues page
  router.use(payerChangeRoutes(deps)); // slice 27: the payers and the payer change
  router.use(packagesRoutes(deps)); // slice 27: the package master
  router.use(attachRoutes(deps)); // slice 27: a package on an admission
  router.use(insuranceRoutes(deps)); // slice 27: the insurance case, reports and payer rules
  router.use(limitsRoutes(deps)); // slice 28: approval limits by role
  router.use(concessionsRoutes(deps)); // slice 28: inpatient concessions
  router.use(settingsRoutes(deps)); // slice 28: the billing settings (the interim bill's set day)
  router.use(notBilledRoutes(deps)); // slice 28: Not billed
  router.use(dayCloseRoutes(deps));
  return router;
}
