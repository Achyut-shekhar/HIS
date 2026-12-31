// The Stores permissions the screens check (the server checks the same on every request). Indent, count and the receive and acknowledge steps are
// granted per unit (a grant covers its unit; hospital-wide covers every unit): screens use can(code) for "any grant" and can(code, { hospitalWide: true })
// where the route needs the hospital-wide one. The pharmacy permissions of earlier slices stay in the pharmacy feature.
export const STORES_PERMISSIONS = Object.freeze({
  reorderSet: "pharmacy.reorder.set",
  rateContractRead: "pharmacy.rate_contract.read",
  rateContractPropose: "pharmacy.rate_contract.propose",
  rateContractApprove: "pharmacy.rate_contract.approve",
  purchaseRead: "pharmacy.purchase.read",
  purchaseCreate: "pharmacy.purchase.create",
  purchaseApprove: "pharmacy.purchase.approve",
  indentCreate: "pharmacy.indent.create",
  indentRead: "pharmacy.indent.read",
  issue: "pharmacy.issue",
  countDo: "pharmacy.count.do",
  adjustmentApprove: "pharmacy.adjustment.approve",
  nonFormularyRequest: "pharmacy.non_formulary.request",
  nonFormularyApprove: "pharmacy.non_formulary.approve",
  approvalLimitRead: "pharmacy.approval_limit.read",
  approvalLimitPropose: "pharmacy.approval_limit.change.propose",
  approvalLimitApprove: "pharmacy.approval_limit.change.approve",
  formularyReviewRead: "pharmacy.formulary_review.read",
  // Existing codes the Stores screens also use.
  stockRead: "pharmacy.stock.read",
  receiptCreate: "pharmacy.receipt.create",
});
