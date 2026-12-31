// The billing permissions the screens check (the server checks the same on
// every request). Prices and the catalogue belong to the hospital, so each is
// checked as a hospital-wide grant; so are collecting fees and reading
// charges (no cashier units exist).
export const BILLING_PERMISSIONS = Object.freeze({
  read: "billing.tariff.read",
  tariffPropose: "billing.tariff.propose",
  tariffApprove: "billing.tariff.approve",
  cataloguePropose: "billing.catalogue.propose",
  catalogueApprove: "billing.catalogue.approve",
  paymentCollect: "billing.payment.collect",
  chargeRead: "billing.charge.read",
  // Slice 10a.
  discountPropose: "billing.discount.propose",
  discountApprove: "billing.discount.approve",
  discountRead: "billing.discount.read",
  refundPropose: "billing.refund.propose",
  refundApprove: "billing.refund.approve",
  refundRead: "billing.refund.read",
  // Slice 10b.
  dayClose: "billing.day_close",
  exceptionPrice: "billing.exception.price",
  // Slice 16: advance deposits of admitted patients.
  depositCollect: "billing.deposit.collect",
  depositRead: "billing.deposit.read",
  // Slice 24: the inpatient bill, settlement and discharge credit.
  ipBillRead: "billing.ip_bill.read",
  ipBillMake: "billing.ip_bill.make",
  settlementCollect: "billing.settlement.collect",
  dischargeCreditPropose: "billing.discharge_credit.propose",
  dischargeCreditApprove: "billing.discharge_credit.approve",
  // Slice 25: the Dues page.
  duesRead: "billing.dues.read",
  // Slice 27: the payer at admission and packages.
  payerRead: "billing.payer.read",
  payerChangePropose: "billing.payer.change.propose",
  payerChangeApprove: "billing.payer.change.approve",
  packageRead: "billing.package.read",
  packageChangePropose: "billing.package.change.propose",
  packageChangeApprove: "billing.package.change.approve",
  packageAttachPropose: "billing.package.attach.propose",
  packageAttachApprove: "billing.package.attach.approve",
  // Slice 27: insurance cases (cashless claims), claim upload days, and closing a claim.
  insuranceRead: "billing.insurance.read",
  insuranceWrite: "billing.insurance.write",
  insuranceRules: "billing.insurance.rules",
  claimClosePropose: "billing.claim.close.propose",
  claimCloseApprove: "billing.claim.close.approve",
  // Slice 28: inpatient concessions and the approval limits of each role.
  concessionRead: "billing.concession.read",
  concessionPropose: "billing.concession.propose",
  concessionApprove: "billing.concession.approve",
  approvalLimitRead: "billing.approval_limit.read",
  approvalLimitChangePropose: "billing.approval_limit.change.propose",
  approvalLimitChangeApprove: "billing.approval_limit.change.approve",
  // Slice 28: the Not billed lists.
  notBilledRead: "billing.not_billed.read",
});
