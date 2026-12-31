// The billing feature: the service catalogue, price lists, prices and their
// history, and proposing price and catalogue changes; the reviews an approver
// sees; the cashier (sessions, fees due, payments, receipts) and the charges
// that could not be priced. Other features and the app reach it only through
// this file. It uses OPD (the visit's keys and token slip); OPD never imports it.
export { BILLING_PERMISSIONS, billingRoutes } from "./routes.jsx";
export { billingKeys } from "./billing.keys.js";
export { LINE_CODE_WORDS } from "./line-code-words.js";
// Slice 28: the words for a decision refused above the decider's approval limit (wired into the limited approval kinds).
export { LIMIT_OUTCOME_WORDS } from "./limits/words.js";
// Slice 27: the payer pieces the inpatient feature's admission screens use (the Payer field of the admission form, Change payer).
export { PayerField, NO_PAYER_CHOSEN, payerFromChoice } from "./payer/PayerField.jsx";
export { ChangePayerButton } from "./payer/ChangePayerButton.jsx";
export { AdmissionInsuranceLine } from "./insurance/AdmissionInsuranceLine.jsx";
