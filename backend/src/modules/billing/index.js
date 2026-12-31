// The billing module: the service catalogue, price lists, prices with
// maker-checker, price resolution, and (slice 3) charges, cashier sessions and
// receipts. Other code reaches it only through this file.
//
// Billing receives the app's approvals engine from createModules and
// registers its kinds on it while it is built; it never builds an engine for
// the API itself.
import { createApprovals } from "#platform/approvals/index.js";
import { billingRouter } from "./billing.router.js";
import { catalogueChangeKind } from "./features/catalogue-changes/catalogue-change.kind.js";
import { concessionKind } from "./features/concessions/concession.kind.js";
import { limitChangeKind } from "./features/limits/limit-change.kind.js";
import { claimCloseKind } from "./features/insurance/claim-close.kind.js";
import { discountKind } from "./features/discounts/discount.kind.js";
import { dischargeCreditKind } from "./features/ip-bill/discharge-credit.kind.js";
import { notBilledJob } from "./features/not-billed/not-billed.job.js";
import { notBilledSignal } from "./features/not-billed/not-billed.signals.js";
import { dayClosePendingSignal } from "./features/day-close/day-close.signals.js";
import { collectionsMeasure } from "./features/receipts/receipts.measures.js";
import { interimBillsJob } from "./features/ip-bill/interim.job.js";
import { packageAttachKind } from "./features/package-attach/package-attach.kind.js";
import { packageChangeKind } from "./features/packages/package-change.kind.js";
import { payerChangeKind } from "./features/payer-change/payer-change.kind.js";
import { refundKind } from "./features/refunds/refund.kind.js";
import { tariffChangeKind } from "./features/tariff-changes/tariff-change.kind.js";

/**
 * The module as createApp mounts it, registering the billing.tariff_change
 * and billing.catalogue_change kinds on `approvals`, in that order, then billing.discount and billing.refund
 * (slice 10a; before approvals.module() freezes the registry). The first two take the one billing.tariff lock,
 * so their decisions never interleave; the discount and refund kinds each have a lock of their own.
 */
export function createBillingModule({ approvals, dischargeFacts = null } = {}) {
  if (!approvals || typeof approvals.registerKind !== "function" || typeof approvals.requestApproval !== "function" || typeof approvals.getSummary !== "function") {
    throw new TypeError("createBillingModule needs the app's approvals engine: createBillingModule({ approvals })");
  }
  approvals.registerKind(tariffChangeKind);
  approvals.registerKind(catalogueChangeKind);
  approvals.registerKind(discountKind);
  approvals.registerKind(refundKind);
  approvals.registerKind(dischargeCreditKind); // slice 24
  approvals.registerKind(payerChangeKind); // slice 27: billing.payer_change, billing.package_change, billing.package_attach
  approvals.registerKind(packageChangeKind);
  approvals.registerKind(packageAttachKind);
  approvals.registerKind(claimCloseKind); // slice 27: billing.claim_close
  approvals.registerKind(concessionKind); // slice 28: billing.ip_concession
  approvals.registerKind(limitChangeKind); // slice 28: billing.approval_limit_change
  // slice 28: the worker registers the two jobs (the nightly Not billed check, the interim bills on the set day)
  return {
    path: "/billing",
    router: (deps) => billingRouter({ ...deps, approvals, facts: dischargeFacts }),
    jobs: [notBilledJob(), interimBillsJob()],
    // slice 36: the red flags and the daily number billing owns (the mis module collects them)
    signals: [dayClosePendingSignal(), notBilledSignal()],
    measures: [collectionsMeasure()],
  };
}

export { BILLING_LIMITS } from "./billing.limits.js";
export { resolvePrice, resolvePrices } from "./features/pricing/pricing.service.js";
// For opd (slice 3): the visit's fee, priced and posted in the visit's own
// transaction, and taken at the counter in the payment's.
export { feesOfVisits, lateFeeOfVisit, postFee, priceFee } from "./features/charges/charges.service.js";
// For emergency (slice 14): what a case still owes, for its page and the snapshot a disposition keeps.
export { duesOfVisit } from "./features/charges/charges.service.js";
// For inpatient (slice 16): the admission's deposit status, read through one place (billing reads the admission tables; it never imports inpatient).
export { depositStateOf, planningRule } from "./internal/admission-deposits.js";
export { collectFee, latestReceiptOfVisit, receiptView } from "./features/receipts/receipts.service.js";
// For opd (slice 5): an order item's charge is posted with postFee (sourceType
// "OPD_ORDER_ITEM"); cancelling an unpaid item reverses it; the items are paid
// with one receipt; the OPD bill is the visit's statement.
export { chargesOfSources, reverseCharge, visitStatement } from "./features/charges/charges.service.js";
// For pharmacy (slice 8): a dispensed line is charged from its batches' MRP (no service, no tariff); the
// medicines are paid with collectCharges (sourceType MEDICINE_SOURCE) and a cancelled dispense is reverseCharge.
export { MEDICINE_SOURCE, postMedicineCharge } from "./features/charges/charges.service.js";
// For pharmacy (slice 20): a medicine dispensed to the ward is charged to the admission's account (never held for payment), a cancelled line is
// reversed, and returned units are credited at the line's batch price; the deposit balance nets the credits (admission_net_charges_paise).
export { creditMedicineReturn, creditsOfAdmission, IP_MEDICINE_SOURCE, postIpMedicineCharge } from "./features/charges/charges.service.js";
export { collectCharges } from "./features/receipts/receipts.service.js";
// For the demo orders seed only: the cashier's session at the counter.
export { currentSession, openSession } from "./features/cashier-sessions/cashier-sessions.service.js";
// For scripts/seed-demo.js only (his_dev, behind assertDemoDatabase).
export { seedDemoBilling, seedDemoBillingExtras, seedDemoInsurerProcedurePrices, seedDemoContrastService, seedDemoEmergencyConsultation, seedDemoLatePrice, seedDemoOtServices, seedDemoRoomServices, seedDemoSetupService, DEMO_SETUP_SERVICE } from "./seed/demo-billing.js";
// For the demo day-close seed only (slice 10b, his_dev behind assertDemoDatabase).
export { seedDemoCashierDay, seedDemoDayClose } from "./seed/demo-day-close.js";
// For the demo money seed only (slice 10a, his_dev behind assertDemoDatabase): proposing a discount or a refund,
// paying a refund, and a private approvals engine holding the two kinds.
export { DISCOUNT_SCOPE, proposeDiscount } from "./features/discounts/discounts.service.js";
export { DEPOSIT_SCOPE, takeDeposit } from "./features/deposits/deposits.service.js";
export { payRefund, proposeRefund, REFUND_PAY_SCOPE, REFUND_SCOPE } from "./features/refunds/refunds.service.js";
export function createDemoMoneyApprovals() {
  const approvals = createApprovals();
  approvals.registerKind(discountKind);
  approvals.registerKind(refundKind);
  return approvals;
}
// For inpatient (slice 22): an item used in an OT case is charged at its batch's MRP (never held for payment); a cancelled line is reverseCharge with OT_ITEM_SOURCE.
export { OT_ITEM_SOURCE, postOtItemCharge } from "./features/charges/charges.service.js";
// For planned discharge (slice 24): the billing facts the gate pass check and the Discharge tab read ({ currentFinalBill, balancePaise, creditApproved, refundRequested }),
// and the settlement receipt's balance rule. The inpatient readiness facts come in through createBillingModule({ approvals, dischargeFacts }).
export { billFactsOf } from "./features/ip-bill/ip-bill.service.js";
// For the planned-discharge demo seed (slice 24): the inpatient bill, settlement, refund request and discharge credit services, and the credit kind for the seed engine.
export { BILL_SCOPE as IP_BILL_SCOPE, makeBill as makeIpBill } from "./features/ip-bill/ip-bill.service.js";
export { CREDIT_SCOPE, REFUND_REQUEST_SCOPE, SETTLEMENT_SCOPE, collectSettlement, proposeCredit, requestRefund } from "./features/ip-bill/ip-settlement.service.js";
export { dischargeCreditKind };
// For the slice 27 demo seed: the payer change, package change and package attach services and their kinds.
export { PAYER_CHANGE_SCOPE, proposePayerChange } from "./features/payer-change/payer-change.service.js";
export { proposePackageChange, PACKAGE_CHANGE_SCOPE } from "./features/packages/packages.service.js";
export { PACKAGE_ATTACH_SCOPE, PACKAGE_REMOVE_SCOPE, proposeAttach, proposeRemove } from "./features/package-attach/attach.service.js";
export { payerChangeKind, packageChangeKind, packageAttachKind };
// For the slice 27 demo seed (src/modules/inpatient/seed/demo-billing-insurance.js): the insurance desk's steps and the claim close, Payer will pay from a case, the claim upload days,
// the packages and their prices through maker-checker, and a private approvals engine holding every kind a case of the seed decides.
export { CLOSE_SCOPE as INSURANCE_CLOSE_SCOPE, STEP_SCOPE as INSURANCE_STEP_SCOPE, closeClaim as closeInsuranceClaim, recordStep as recordInsuranceStep, saveEligibility as saveInsuranceEligibility } from "./features/insurance/cases.service.js";
export { setPayerRule } from "./features/insurance/reports.service.js";
export { proposeCreditFromCase } from "./features/ip-bill/ip-settlement.service.js";
export { claimCloseKind };
// For the slice 28 demo seed: proposing a concession, a limit change, and the kinds.
export { CONCESSION_SCOPE, proposeConcession } from "./features/concessions/concessions.service.js";
export { concessionsOf } from "./features/concessions/concessions.service.js";
export { makeSystemInterim } from "./features/ip-bill/ip-bill.service.js";
export { LIMIT_CHANGE_SCOPE, proposeLimitChange } from "./features/limits/limits.service.js";
export { concessionKind, limitChangeKind };
export { DEMO_PACKAGES, seedDemoPackages } from "./seed/demo-packages.js";
export function createDemoInsuranceApprovals() {
  const approvals = createDemoMoneyApprovals();
  for (const kind of [dischargeCreditKind, packageChangeKind, packageAttachKind, claimCloseKind, payerChangeKind, concessionKind, limitChangeKind]) approvals.registerKind(kind);
  return approvals;
}
