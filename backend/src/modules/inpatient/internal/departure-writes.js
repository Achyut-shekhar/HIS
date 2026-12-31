// What the departure transaction (slice 24) needs from the medication, diet and transfer features: end the orders that follow the patient, the diet order and the
// bed stay in the one transaction, in the order the guards need. Re-exported here so the discharge feature does not reach into another feature's repository.
export { stopOrder } from "../features/medication/medication.repo.js";
export { lockedActive, supersede } from "../features/diet/diet.repo.js";
export { endStay, openStay } from "../features/transfers/transfers.repo.js";
