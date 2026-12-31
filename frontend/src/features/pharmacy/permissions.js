// The pharmacy permissions the screens check (the server checks the same on
// every request), each as a hospital-wide grant (one OPD pharmacy store, no
// units). Named here as plain strings until @his/shared/permissions lists them
// (slice 8): the API's own codes.
//
// - receiptCreate: record a goods receipt (stock in).
// - stockRead: stock, near expiry, bounces and the recent goods receipts.
// - dispense: dispense from a prescription, hand over, cancel.
// - registerRead: the H1 and narcotic registers.
// - formularyRead: the drug search (slice 6).
export const PHARMACY_PERMISSIONS = Object.freeze({
  receiptCreate: "pharmacy.receipt.create",
  stockRead: "pharmacy.stock.read",
  dispense: "pharmacy.dispense",
  registerRead: "pharmacy.register.read",
  formularyRead: "pharmacy.formulary.read",
  masterRead: "pharmacy.master.read",
  masterPropose: "pharmacy.master.propose",
  masterApprove: "pharmacy.master.approve",
  // Slice 20 (the medication loop), each hospital-wide: verify or reject inpatient medicine orders (and the second check of a
  // high-alert one); dispense verified medicines to the ward and print their labels; check medicines returned from the wards.
  medicationVerify: "pharmacy.medication.verify",
  wardDispense: "pharmacy.ward.dispense",
  returnCheck: "pharmacy.return.check",
  // Slice 22: the Implant register is read with the OT schedule grant or the stock grant (the pharmacist), hospital-wide.
  implantRegister: "ot.schedule.read",
});
