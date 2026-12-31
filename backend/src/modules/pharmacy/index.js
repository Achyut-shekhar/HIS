// The pharmacy module: the drug formulary and the dose rules (Phase 1 slice 6,
// docs/decisions/0009-e-prescription.md), and OPD dispensing (slice 8,
// docs/decisions/0011-opd-dispensing.md): goods receipts, the stock
// ledger, dispenses, the H1 and narcotic registers. It reaches billing only
// through billing/index.js and reads the prescription tables itself (opd depends
// on pharmacy, never the other way). Other code reaches it only through this file.
import { adjustmentKind } from "./features/counts/adjustment.kind.js";
import { inTransitUnits } from "./features/indents/indents.repo.js";
import { formularyChangeKind } from "./features/masters/formulary-change.kind.js";
import { highAlertCheckKind } from "./features/medication-orders/high-alert-check.kind.js";
import { limitChangeKind } from "./features/store-setup/limit-change.kind.js";
import { nonFormularyKind } from "./features/store-setup/non-formulary.kind.js";
import { purchaseOrderKind } from "./features/purchasing/order.kind.js";
import { onOrderUnits } from "./features/purchasing/purchasing.repo.js";
import { rateContractKind } from "./features/store-setup/rate-contract.kind.js";
import { registerInTransitReader, registerOnOrderReader } from "./features/store-setup/pipeline.js";
import { pharmacyRouter } from "./pharmacy.router.js";

/**
 * The module as createApp mounts it, registering the pharmacy.formulary_change approval kind (slice 13) on the app's
 * approvals engine (before approvals.module() freezes the registry).
 */
export function createPharmacyModule({ approvals } = {}) {
  if (!approvals || typeof approvals.registerKind !== "function" || typeof approvals.requestApproval !== "function") {
    throw new TypeError("createPharmacyModule needs the app's approvals engine: createPharmacyModule({ approvals })");
  }
  approvals.registerKind(formularyChangeKind);
  approvals.registerKind(highAlertCheckKind); // pharmacy.high_alert_check (slice 20): the second pharmacist's check of a high-alert medicine order
  approvals.registerKind(rateContractKind); // pharmacy.rate_contract (slice 29)
  approvals.registerKind(limitChangeKind); // pharmacy.approval_limit_change (slice 29)
  approvals.registerKind(nonFormularyKind); // pharmacy.non_formulary_use (slice 29)
  approvals.registerKind(purchaseOrderKind); // pharmacy.purchase_order (slice 29, part 2)
  approvals.registerKind(adjustmentKind); // pharmacy.stock_adjustment (slice 29, part 3)
  registerInTransitReader(inTransitUnits); // Below reorder level: units issued from the main store that no store has received yet
  registerOnOrderReader(onOrderUnits); // Below reorder level: the units still due on approved orders into the main store
  return { path: "/pharmacy", router: (deps) => pharmacyRouter({ ...deps, approvals }) };
}

// For opd's prescription checks: what a prescription is checked against.
export { currentDoseRuleSet, doseRulesFor, nonFormularyIdsAmong, prescribableItems } from "./features/formulary/formulary.service.js";
// Reference data seed (scripts/seed.js and the demo seed; tests call it too).
export { seedPharmacy, SEED_DRUGS, SEED_DOSE_RULE_SET_V1, SEED_VENDORS } from "./seed/formulary-seed.js";
// For opd (slice 8, D10): the doctor cannot cancel a prescription that has an active dispense.
export { activeDispenseOf } from "./features/dispensing/dispensing.service.js";
// For the demo seeds (his_dev, behind assertDemoDatabase): the demo stock, and the services the demo dispenses go through.
export { seedDemoStock } from "./seed/demo-stock.js";
// For the OT demo seed (slice 22): the consumable and implant items and their goods receipt into the OT store.
export { DEMO_OT_ITEMS, seedDemoOtStock } from "./seed/demo-ot-stock.js";
export { DEMO_CONTRACTS, DEMO_LEVELS, EXPIRED_BATCH, seedDemoStores } from "./seed/demo-stores.js"; // slice 29: the stores cases RL-A, PO-A to PO-D, RC-A, IND-A to IND-C, CNT-A, CNT-B, EXP-A, NF-A, NF-B, LIMP-A
// The formulary masters cases (slice 13): proposals and approvals as the pharmacist and the medical superintendent.
export { seedDemoFormularyMasters } from "./seed/demo-masters.js";
export { createGoodsReceipt } from "./features/stock/stock.service.js";
export { cancelDispense, createDispense, handOver, payDispense } from "./features/dispensing/dispensing.service.js";

// For the medication loop (slice 20): the interaction master (inpatient's order checks and the pharmacist's lists), and a medicine order as the
// doctor's and the pharmacist's screens show it (inpatient imports these; the reverse is never done).
export { currentInteractionSet, interactionPairs, interactionPairsOf } from "./features/interactions/interactions.service.js";
export {
  AUTO_CLOSE_REASON,
  countsAsActive,
  findingsOf as medicationOrderFindings,
  ordersByIds as medicationOrdersByIds,
  ordersOfAdmission as medicationOrdersOfAdmission,
  shownStatus as medicationOrderShownStatus,
  slotsOf as medicationOrderSlots,
  toOrderView as medicationOrderView,
} from "./features/medication-orders/order-view.js";

// For the medication loop (slice 20), dispensing to the ward and returns: what the doctor's and the nurse's screens show about the units of an order
// (supplyOfOrders), the line a scanned label names (wardLineByLabelCode, wardLineById: the charting part checks the label with them), the lines of orders,
// the nurse's return (createWardReturn, inside the inpatient module's transaction) and the returns as the ward sees them (no prices).
// chartedLineIds and givenMilliByLine are the two reads of charted doses that the charting part replaces (see features/ward-dispensing/doses-charted.js).
export { dispenseLinesOfOrders, supplyOfOrders, wardLineByLabelCode, wardLineById } from "./features/ward-dispensing/ward-dispensing.service.js";
export { chartedLineIds, givenMilliByLine } from "./features/ward-dispensing/doses-charted.js";
export { createWardReturn, wardReturnsOfAdmission, wardReturnViews } from "./features/medication-returns/medication-returns.service.js";

// For the demo seed of the medication loop (slice 20, his_dev behind assertDemoDatabase): the pharmacist's services, called as the pharmacists,
// and the approval kind of the second check (the seed decides it on an engine of its own, as the other demo seeds do).
export { rejectOrder as rejectMedicationOrder, verifyOrder as verifyMedicationOrder } from "./features/medication-orders/medication-orders.service.js";
export { highAlertCheckKind, HIGH_ALERT_KIND } from "./features/medication-orders/high-alert-check.kind.js";
export { createWardDispense, printLabel as printWardLabel, WARD_DISPENSE_SCOPE } from "./features/ward-dispensing/ward-dispensing.service.js";
export { checkReturn as checkMedicationReturn } from "./features/medication-returns/medication-returns.service.js";

// For the OT items (slice 22): inpatient's OT item use takes its units from the OT store through the same ledger engine (lock, then post).
export { storesBeingCounted } from "./internal/blind-count.js";
export { lockStock, postMovements } from "./internal/stock-ledger.js";

// For the purchase and adjustment kinds (slice 29, built beside): the approval limit hooks, the amount registry the database reads, and the pipeline readers of Below reorder level.
export { ABOVE_YOUR_LIMIT, limitHooks, recordLimitedAmount } from "./internal/limits.js";
export { registerInTransitReader, registerOnOrderReader } from "./features/store-setup/pipeline.js";

// For facilities (slice 32): the vendor master for a service contract's vendor picker ({ vendors: [{ id, name }] }).
export { storeVendors as searchStoreVendors } from "./features/store-setup/stores.service.js";
