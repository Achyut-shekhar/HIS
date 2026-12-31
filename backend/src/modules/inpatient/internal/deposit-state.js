// The deposit status of an admission: the hook the admission page, the allotment check and billing's deposit features read through. The
// one implementation is billing's (internal/admission-deposits.js, exported from its index): deposits are deposit receipts less deposit
// refunds paid, the minimum is the deposit rule of the admission's planning class. The allotment itself is checked in the database against
// the class of the bed (bed_stay_guard), so a dearer bed than the planning class can still be refused (deposit_short).
export { depositStateOf, planningRule } from "#modules/billing/index.js";
