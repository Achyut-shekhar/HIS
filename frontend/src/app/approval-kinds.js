// The approval kinds the app knows, and how each is shown. The app composes
// them: features/platform/approvals never imports a hospital module, so each
// module's part (its permissions, its Review screen, the query keys a
// decision changes, the words for its line codes, what an approval's result
// shows) is wired in here.
import { lazy } from "react";
import { PROBLEM } from "@his/shared/problems";
import { ADMIN_PERMISSIONS, adminKeys, PRIVILEGED_OUTCOME_WORDS, REGISTRATION_OUTCOME_WORDS } from "../features/admin/index.js";
import { BILLING_PERMISSIONS, billingKeys, LIMIT_OUTCOME_WORDS, LINE_CODE_WORDS } from "../features/billing/index.js";
import { INPATIENT_PERMISSIONS, inpatientKeys } from "../features/inpatient/index.js";
import { MASTER_OUTCOME_WORDS } from "../shared/masters/words.js";
import { MERGE_OUTCOME_WORDS, patientKeys, PATIENT_PERMISSIONS } from "../features/patients/index.js";
import { MIS_PERMISSIONS, misKeys } from "../features/mis/index.js";
import { LAB_PERMISSIONS, labKeys } from "../features/lab/index.js";
import { PHARMACY_PERMISSIONS, pharmacyKeys } from "../features/pharmacy/index.js";
import { STORES_PERMISSIONS, storesKeys } from "../features/stores/index.js";
import { WORKFORCE_PERMISSIONS, workforceKeys } from "../features/workforce/index.js";
import { RADIOLOGY_PERMISSIONS, radiologyKeys } from "../features/radiology/index.js";
import { REOPEN_PERMISSIONS } from "../features/records/approvals/index.js";
import { RELEASE_PERMISSIONS, RECORDS_ROOT } from "../features/records/releases/index.js";
import { RETENTION_PERMISSIONS } from "../features/records/retention/index.js";

export const APPROVAL_KINDS = Object.freeze({
  "billing.tariff_change": Object.freeze({
    title: "Tariff change",
    approvePermission: BILLING_PERMISSIONS.tariffApprove,
    proposePermission: BILLING_PERMISSIONS.tariffPropose,
    proposerHome: "/billing",
    affectedKeys: Object.freeze([billingKeys.all]),
    lineCodeWords: LINE_CODE_WORDS,
    Review: lazy(() => import("../features/billing/approvals/TariffChangeReview.jsx").then((m) => ({ default: m.TariffChangeReview }))),
  }),
  "billing.catalogue_change": Object.freeze({
    title: "Catalogue change",
    approvePermission: BILLING_PERMISSIONS.catalogueApprove,
    proposePermission: BILLING_PERMISSIONS.cataloguePropose,
    proposerHome: "/billing",
    affectedKeys: Object.freeze([billingKeys.all]),
    lineCodeWords: LINE_CODE_WORDS,
    Review: lazy(() => import("../features/billing/approvals/CatalogueChangeReview.jsx").then((m) => ({ default: m.CatalogueChangeReview }))),
  }),
  "billing.discount": Object.freeze({
    title: "Discount",
    approvePermission: BILLING_PERMISSIONS.discountApprove,
    proposePermission: BILLING_PERMISSIONS.discountPropose,
    proposerHome: "/billing/discounts",
    affectedKeys: Object.freeze([billingKeys.all]),
    Review: lazy(() => import("../features/billing/approvals/DiscountReview.jsx").then((m) => ({ default: m.DiscountReview }))),
    // Slice 28: above the decider's approval limit a decision (approve or reject) is refused in words.
    outcomeWords: LIMIT_OUTCOME_WORDS,
  }),
  "billing.refund": Object.freeze({
    title: "Refund",
    approvePermission: BILLING_PERMISSIONS.refundApprove,
    proposePermission: BILLING_PERMISSIONS.refundPropose,
    proposerHome: "/billing/refunds",
    // A refund of the deposit left over at discharge also changes the bill account and the Discharges board.
    affectedKeys: Object.freeze([billingKeys.all, inpatientKeys.all]),
    Review: lazy(() => import("../features/billing/approvals/RefundReview.jsx").then((m) => ({ default: m.RefundReview }))),
  }),
  // Slice 24: a discharge credit on the final bill of an inpatient (payer will pay, or dues accepted). The billing desk proposes; a second
  // person approves (the server also asks for a fresh password, and not the proposer). Approving lets the gate pass be issued.
  "billing.discharge_credit": Object.freeze({
    title: "Discharge credit",
    approvePermission: BILLING_PERMISSIONS.dischargeCreditApprove,
    proposePermission: BILLING_PERMISSIONS.dischargeCreditPropose,
    proposerHome: "/billing/inpatient-bills",
    // Approving changes the bill account, the Discharges board and the gate pass readiness.
    affectedKeys: Object.freeze([billingKeys.all, inpatientKeys.all]),
    Review: lazy(() => import("../features/billing/approvals/DischargeCreditReview.jsx").then((m) => ({ default: m.DischargeCreditReview }))),
  }),
  // Slice 27: the payer of an admission, package changes and attaching a package. The billing executive proposes, the billing head approves
  // (the server also asks for a fresh password, and not the proposer).
  "billing.payer_change": Object.freeze({
    title: "Change of payer",
    approvePermission: BILLING_PERMISSIONS.payerChangeApprove,
    proposePermission: BILLING_PERMISSIONS.payerChangePropose,
    proposerHome: "/billing/inpatient-bills",
    // Approving changes the admission's payer, its deposit rule and estimate, the bill account and the insurance cases.
    affectedKeys: Object.freeze([billingKeys.all, inpatientKeys.all]),
    Review: lazy(() => import("../features/billing/approvals/PayerChangeReview.jsx").then((m) => ({ default: m.PayerChangeReview }))),
  }),
  "billing.package_change": Object.freeze({
    title: "Package change",
    approvePermission: BILLING_PERMISSIONS.packageChangeApprove,
    proposePermission: BILLING_PERMISSIONS.packageChangePropose,
    proposerHome: "/billing/packages",
    affectedKeys: Object.freeze([billingKeys.all]),
    Review: lazy(() => import("../features/billing/approvals/PackageChangeReview.jsx").then((m) => ({ default: m.PackageChangeReview }))),
  }),
  "billing.package_attach": Object.freeze({
    title: "Package on an admission",
    approvePermission: BILLING_PERMISSIONS.packageAttachApprove,
    proposePermission: BILLING_PERMISSIONS.packageAttachPropose,
    proposerHome: "/billing/inpatient-bills",
    // Approving changes the bill account (a final bill stops being current) and the Discharges board.
    affectedKeys: Object.freeze([billingKeys.all, inpatientKeys.all]),
    Review: lazy(() => import("../features/billing/approvals/PackageAttachReview.jsx").then((m) => ({ default: m.PackageAttachReview }))),
  }),
  // Slice 27: closing a claim with a write-off. The billing executive proposes (Insurance cases, Propose closing with a write-off); the billing head approves
  // (the server also asks for a fresh password, and not the proposer). Approving closes the claim and writes the outstanding amount off.
  "billing.claim_close": Object.freeze({
    title: "Claim write-off",
    approvePermission: BILLING_PERMISSIONS.claimCloseApprove,
    proposePermission: BILLING_PERMISSIONS.claimClosePropose,
    proposerHome: "/billing/insurance",
    affectedKeys: Object.freeze([billingKeys.all, inpatientKeys.all]),
    Review: lazy(() => import("../features/billing/approvals/ClaimCloseReview.jsx").then((m) => ({ default: m.ClaimCloseReview }))),
    outcomeWords: LIMIT_OUTCOME_WORDS,
  }),
  // Slice 28: an inpatient concession (a discount on the bill, patient's part only). The billing executive proposes (Propose concession on the inpatient bill);
  // the billing head approves within the limit for CONCESSION, the medical superintendent above it (the server asks for a fresh password, and not the proposer).
  "billing.ip_concession": Object.freeze({
    title: "Inpatient concession",
    approvePermission: BILLING_PERMISSIONS.concessionApprove,
    proposePermission: BILLING_PERMISSIONS.concessionPropose,
    proposerHome: "/billing/inpatient-bills",
    // Approving lowers the bill's amount due: the bill account, the Dues page, the insurance case and the Discharges board.
    affectedKeys: Object.freeze([billingKeys.all, inpatientKeys.all]),
    Review: lazy(() => import("../features/billing/approvals/ConcessionReview.jsx").then((m) => ({ default: m.ConcessionReview }))),
    outcomeWords: LIMIT_OUTCOME_WORDS,
  }),
  // Slice 28: a change to the approval limit of a role. The billing head proposes (Approval limits); the medical superintendent approves.
  "billing.approval_limit_change": Object.freeze({
    title: "Approval limit change",
    approvePermission: BILLING_PERMISSIONS.approvalLimitChangeApprove,
    proposePermission: BILLING_PERMISSIONS.approvalLimitChangePropose,
    proposerHome: "/billing/approval-limits",
    affectedKeys: Object.freeze([billingKeys.all]),
    Review: lazy(() => import("../features/billing/approvals/ApprovalLimitChangeReview.jsx").then((m) => ({ default: m.ApprovalLimitChangeReview }))),
  }),
  "platform.privileged_access": Object.freeze({
    title: "Privileged access",
    // A second IT administrator approves (the server also wants two-step login, a fresh password and not the target).
    approvePermission: ADMIN_PERMISSIONS.rolesManage,
    // Grants are asked by platform.roles.manage, resets by platform.users.manage; IT administrators hold both.
    proposePermission: ADMIN_PERMISSIONS.rolesManage,
    proposerHome: "/admin/logins",
    affectedKeys: Object.freeze([adminKeys.all]),
    Review: lazy(() => import("../features/admin/approvals/PrivilegedAccessReview.jsx").then((m) => ({ default: m.PrivilegedAccessReview }))),
    // A clinical role refused at approval: the person has no current verified registration of its profession.
    outcomeWords: PRIVILEGED_OUTCOME_WORDS,
    // An approved password reset answers with the one-time password, shown once to the approver.
    showsResult: (result) => typeof result?.oneTimePassword === "string" && result.oneTimePassword !== "",
    Result: lazy(() => import("../features/admin/approvals/PrivilegedResetOtp.jsx").then((m) => ({ default: m.PrivilegedResetOtp }))),
  }),
  "hr.professional_registration": Object.freeze({
    title: "Professional registration",
    // A second person in HR verifies what HR entered (the server also wants a fresh password, and not the registered person).
    approvePermission: ADMIN_PERMISSIONS.registrationVerify,
    proposePermission: ADMIN_PERMISSIONS.staffManage,
    proposerHome: "/admin/staff",
    // Verifying changes the staff member's registrations, and which of their login's grants are in effect.
    affectedKeys: Object.freeze([adminKeys.all]),
    Review: lazy(() => import("../features/admin/approvals/ProfessionalRegistrationReview.jsx").then((m) => ({ default: m.ProfessionalRegistrationReview }))),
    outcomeWords: REGISTRATION_OUTCOME_WORDS,
  }),
  // Slice 13: the masters. The owning department proposes; another person approves (the server also asks for a fresh password).
  "pharmacy.formulary_change": Object.freeze({
    title: "Formulary change",
    approvePermission: PHARMACY_PERMISSIONS.masterApprove,
    proposePermission: PHARMACY_PERMISSIONS.masterPropose,
    proposerHome: "/pharmacy/formulary",
    affectedKeys: Object.freeze([pharmacyKeys.all]),
    Review: lazy(() => import("../features/pharmacy/masters/FormularyChangeReview.jsx").then((m) => ({ default: m.FormularyChangeReview }))),
    outcomeWords: MASTER_OUTCOME_WORDS,
  }),
  // Slice 20: the second check of a high-alert medicine. A pharmacist verifies the order first; a different pharmacist approves
  // here (the server also asks for a fresh password, and refuses the same person). Approving verifies the order; rejecting rejects it.
  "pharmacy.high_alert_check": Object.freeze({
    title: "High-alert medicine second check",
    approvePermission: PHARMACY_PERMISSIONS.medicationVerify,
    proposePermission: PHARMACY_PERMISSIONS.medicationVerify,
    proposerHome: "/pharmacy/medicine-orders",
    // Deciding changes the order list, what can be dispensed to the ward, and what the Medicines tab shows.
    affectedKeys: Object.freeze([pharmacyKeys.all, inpatientKeys.all]),
    Review: lazy(() => import("../features/pharmacy/medication/HighAlertCheckReview.jsx").then((m) => ({ default: m.HighAlertCheckReview }))),
    outcomeWords: Object.freeze({
      [PROBLEM.ORDER_STATE_CHANGED]: () => ({ message: "The order was stopped or changed after the first check, so it cannot be approved now. Reject this request.", offerReject: true }),
    }),
  }),
  // Slice 29 (masters builder): rate contracts, non-formulary use and purchase approval limits.
  // A rate contract (or its end): the purchase officer proposes; the materials manager or the medical superintendent approves.
  "pharmacy.rate_contract": Object.freeze({
    title: "Rate contract",
    approvePermission: STORES_PERMISSIONS.rateContractApprove,
    proposePermission: STORES_PERMISSIONS.rateContractPropose,
    proposerHome: "/stores/rate-contracts",
    affectedKeys: Object.freeze([storesKeys.all]),
    Review: lazy(() => import("../features/stores/approvals/RateContractReview.jsx").then((m) => ({ default: m.RateContractReview }))),
  }),
  // A purchase order (purchase builder): the purchase officer raises it (raising is asking for approval); the materials manager approves up to the purchase limit,
  // the medical superintendent above it (the server also checks the limit at the decision).
  "pharmacy.purchase_order": Object.freeze({
    title: "Purchase order",
    approvePermission: STORES_PERMISSIONS.purchaseApprove,
    proposePermission: STORES_PERMISSIONS.purchaseCreate,
    proposerHome: "/stores/purchase-orders",
    // Approving lets the main store receive against the order: the orders, what is on order for Below reorder level, and the receipts.
    affectedKeys: Object.freeze([storesKeys.all]),
    Review: lazy(() => import("../features/stores/purchase-orders/PurchaseOrderReview.jsx").then((m) => ({ default: m.PurchaseOrderReview }))),
    outcomeWords: Object.freeze({
      ...LIMIT_OUTCOME_WORDS,
      [PROBLEM.RATE_CONTRACT_CHANGED]: () => ({ message: "A rate contract on this order changed after it was raised, so it cannot be approved now. Reject this request; the purchase officer raises the order again.", offerReject: true }),
    }),
  }),
  // Use of a medicine outside the formulary for one patient: the patient's doctor requests; the medical superintendent approves (with a fresh password).
  "pharmacy.non_formulary_use": Object.freeze({
    title: "Non-formulary medicine",
    approvePermission: STORES_PERMISSIONS.nonFormularyApprove,
    proposePermission: STORES_PERMISSIONS.nonFormularyRequest,
    proposerHome: "/opd/queue",
    // Approving lets the medicine be prescribed or ordered: the stores lists, and the pharmacy and inpatient screens that search the formulary.
    affectedKeys: Object.freeze([storesKeys.all, pharmacyKeys.all, inpatientKeys.all]),
    Review: lazy(() => import("../features/stores/approvals/NonFormularyUseReview.jsx").then((m) => ({ default: m.NonFormularyUseReview }))),
  }),
  // A change to the purchase or stock adjustment approval limit of a role: the materials manager proposes; the medical superintendent approves.
  "pharmacy.approval_limit_change": Object.freeze({
    title: "Purchase approval limit change",
    approvePermission: STORES_PERMISSIONS.approvalLimitApprove,
    proposePermission: STORES_PERMISSIONS.approvalLimitPropose,
    proposerHome: "/stores/purchase-limits",
    affectedKeys: Object.freeze([storesKeys.all]),
    Review: lazy(() => import("../features/stores/approvals/PurchaseLimitChangeReview.jsx").then((m) => ({ default: m.PurchaseLimitChangeReview }))),
  }),
  // Slice 29 (stock builder): a stock adjustment (a count, an expired write-off or a transit loss). The counter proposes by submitting the count; the materials
  // manager approves within the adjustment limit, the medical superintendent above it (the server also refuses the same person and, above the limit, the others).
  "pharmacy.stock_adjustment": Object.freeze({
    title: "Stock adjustment",
    approvePermission: STORES_PERMISSIONS.adjustmentApprove,
    proposePermission: STORES_PERMISSIONS.countDo,
    proposerHome: "/stores/counts",
    // Approving changes the stock of a store: the stores lists and the stock and near-expiry screens.
    affectedKeys: Object.freeze([storesKeys.all, pharmacyKeys.all]),
    Review: lazy(() => import("../features/stores/approvals/StockAdjustmentReview.jsx").then((m) => ({ default: m.StockAdjustmentReview }))),
    outcomeWords: Object.freeze({
      ...LIMIT_OUTCOME_WORDS,
      [PROBLEM.STOCK_CHANGED]: () => ({ message: "Stock moved since the count, so approving would take a batch below zero. Reject this request; the batch can be counted again.", offerReject: true }),
    }),
  }),
  "lab.test_setup_change": Object.freeze({
    title: "Lab test setup",
    approvePermission: LAB_PERMISSIONS.masterApprove,
    proposePermission: LAB_PERMISSIONS.masterPropose,
    proposerHome: "/lab/test-setup",
    affectedKeys: Object.freeze([labKeys.all]),
    Review: lazy(() => import("../features/lab/masters/TestSetupChangeReview.jsx").then((m) => ({ default: m.TestSetupChangeReview }))),
    outcomeWords: MASTER_OUTCOME_WORDS,
  }),
  "radiology.study_setup_change": Object.freeze({
    title: "Imaging study setup",
    approvePermission: RADIOLOGY_PERMISSIONS.masterApprove,
    proposePermission: RADIOLOGY_PERMISSIONS.masterPropose,
    proposerHome: "/radiology/study-setup",
    affectedKeys: Object.freeze([radiologyKeys.all]),
    Review: lazy(() => import("../features/radiology/masters/StudySetupChangeReview.jsx").then((m) => ({ default: m.StudySetupChangeReview }))),
    outcomeWords: MASTER_OUTCOME_WORDS,
  }),
  // Slice 16: a deposit waiver. The admission desk asks; the billing head approves (the server also asks for a fresh password, and not the asker).
  "inpatient.deposit_waiver": Object.freeze({
    title: "Deposit waiver",
    approvePermission: INPATIENT_PERMISSIONS.depositWaiverApprove,
    proposePermission: INPATIENT_PERMISSIONS.depositWaiverPropose,
    proposerHome: "/inpatient/admissions",
    // Approving changes the admission's deposit status and what the deposits list shows.
    affectedKeys: Object.freeze([inpatientKeys.all, billingKeys.all]),
    Review: lazy(() => import("../features/inpatient/approvals/DepositWaiverReview.jsx").then((m) => ({ default: m.DepositWaiverReview }))),
  }),
  // Slice 25: a death recorded in error. The doctor proposes (Propose correction on the chart); a second person approves, with a fresh password.
  "inpatient.death_void": Object.freeze({
    title: "Death recorded in error",
    approvePermission: INPATIENT_PERMISSIONS.deathVoidApprove,
    proposePermission: INPATIENT_PERMISSIONS.deathVoidPropose,
    proposerHome: "/inpatient/admissions",
    // Approving voids the end record and clears the Deceased mark: the chart, the boards and the patient read again.
    affectedKeys: Object.freeze([inpatientKeys.all, patientKeys.all]),
    Review: lazy(() => import("../features/inpatient/stay-ends/DeathVoidReview.jsx").then((m) => ({ default: m.DeathVoidReview }))),
  }),
  // Slice 17: bed setup (the admission desk asks, the medical superintendent approves) and room classes and deposits (the billing
  // executive asks, the billing head approves). The server also asks for a fresh password on approve.
  "inpatient.bed_setup": Object.freeze({
    title: "Bed setup",
    approvePermission: INPATIENT_PERMISSIONS.bedSetupApprove,
    proposePermission: INPATIENT_PERMISSIONS.bedSetupPropose,
    proposerHome: "/inpatient/bed-setup",
    // Approving adds or changes wards and beds: the board, the wards and the setup lists are read again.
    affectedKeys: Object.freeze([inpatientKeys.all]),
    Review: lazy(() => import("../features/inpatient/approvals/BedSetupReview.jsx").then((m) => ({ default: m.BedSetupReview }))),
  }),
  "inpatient.money_setup": Object.freeze({
    title: "Room classes and deposits",
    approvePermission: INPATIENT_PERMISSIONS.moneySetupApprove,
    proposePermission: INPATIENT_PERMISSIONS.moneySetupPropose,
    proposerHome: "/inpatient/room-classes",
    // Approving changes deposit rules, which admissions and the deposits list follow at once.
    affectedKeys: Object.freeze([inpatientKeys.all, billingKeys.all]),
    Review: lazy(() => import("../features/inpatient/approvals/MoneySetupReview.jsx").then((m) => ({ default: m.MoneySetupReview }))),
  }),
  // Slice 15: patient merge. A medical records officer proposes; another person approves (the server also asks for a fresh password).
  "patients.merge": Object.freeze({
    title: "Patient merge",
    approvePermission: PATIENT_PERMISSIONS.mergeApprove,
    proposePermission: PATIENT_PERMISSIONS.mergePropose,
    proposerHome: "/patients",
    affectedKeys: Object.freeze([patientKeys.all]),
    Review: lazy(() => import("../features/patients/merge/approvals/MergeReview.jsx").then((m) => ({ default: m.MergeReview }))),
    outcomeWords: MERGE_OUTCOME_WORDS,
  }),
  "patients.unmerge": Object.freeze({
    title: "Reversal of a patient merge",
    approvePermission: PATIENT_PERMISSIONS.mergeApprove,
    proposePermission: PATIENT_PERMISSIONS.mergePropose,
    proposerHome: "/patients/merges",
    affectedKeys: Object.freeze([patientKeys.all]),
    Review: lazy(() => import("../features/patients/merge/approvals/UnmergeReview.jsx").then((m) => ({ default: m.UnmergeReview }))),
    outcomeWords: MERGE_OUTCOME_WORDS,
  }),
  // Slice 26: the medical records department. Reopening a closed record is proposed by the records officer and decided by the medical
  // superintendent; a release of copies is decided by a second officer (the medical superintendent when the stay is medico-legal, or the basis is a police
  // requisition or a court order); a retention change is decided by the medical superintendent. The server also asks for a fresh password on each.
  "records.chart_reopen": Object.freeze({
    title: "Reopen a medical record",
    approvePermission: REOPEN_PERMISSIONS.approve,
    proposePermission: REOPEN_PERMISSIONS.propose,
    proposerHome: "/records/charts",
    // Approving reopens the record: the Charts lists and the inpatient chart (which shows the lock) are read again.
    affectedKeys: Object.freeze([RECORDS_ROOT, inpatientKeys.all]),
    Review: lazy(() => import("../features/records/approvals/ChartReopenReview.jsx").then((m) => ({ default: m.ChartReopenReview }))),
  }),
  "records.release": Object.freeze({
    title: "Release of copies",
    approvePermission: RELEASE_PERMISSIONS.approve,
    proposePermission: RELEASE_PERMISSIONS.request,
    proposerHome: "/records/releases",
    affectedKeys: Object.freeze([RECORDS_ROOT]),
    Review: lazy(() => import("../features/records/releases/ReleaseReview.jsx").then((m) => ({ default: m.ReleaseReview }))),
    outcomeWords: Object.freeze({
      [PROBLEM.RELEASE_NEEDS_MS]: () => ({ message: "Only the medical superintendent can decide this request (a medico-legal stay, a police requisition or a court order).", offerReject: false }),
      [PROBLEM.RELEASE_STATE_CHANGED]: () => ({ message: "The request was cancelled or decided on another screen. Reload it.", offerReject: false }),
    }),
  }),
  "records.retention_change": Object.freeze({
    title: "Change a retention rule",
    approvePermission: RETENTION_PERMISSIONS.approve,
    proposePermission: RETENTION_PERMISSIONS.propose,
    proposerHome: "/records/retention",
    affectedKeys: Object.freeze([RECORDS_ROOT]),
    Review: lazy(() => import("../features/records/retention/RetentionChangeReview.jsx").then((m) => ({ default: m.RetentionChangeReview }))),
    outcomeWords: Object.freeze({
      [PROBLEM.RETENTION_RULE_EXISTS]: () => ({ message: "A rule for this class already starts on that date. Reject this request.", offerReject: true }),
    }),
  }),
  // Slice 30: leave and shift swaps. The maker is the person (or HR for someone); the server narrows who decides (the nursing superintendent, the head of the
  // department or the HR manager for leave; the roster's keeper for a swap) and asks for a fresh password. proposePermission is only what "My requests" needs.
  "hr.leave": Object.freeze({
    title: "Leave",
    approvePermission: WORKFORCE_PERMISSIONS.leaveApprove,
    proposePermission: WORKFORCE_PERMISSIONS.leaveRecord,
    proposerHome: "/workforce/me",
    // Approving puts shifts on leave and covers on rosters: rosters, attendance, the nursing screens' Staff this shift card and the leave lists.
    affectedKeys: Object.freeze([workforceKeys.all]),
    Review: lazy(() => import("../features/workforce/leave/LeaveReview.jsx").then((m) => ({ default: m.LeaveReview }))),
    outcomeWords: Object.freeze({
      [PROBLEM.COVER_UNAVAILABLE]: () => ({ message: "A named cover is no longer free for a shift. Reject this leave; the person asks again with another cover.", offerReject: true }),
    }),
  }),
  "hr.shift_swap": Object.freeze({
    title: "Shift swap",
    approvePermission: WORKFORCE_PERMISSIONS.swapApprove,
    proposePermission: WORKFORCE_PERMISSIONS.leaveRecord,
    proposerHome: "/workforce/me",
    affectedKeys: Object.freeze([workforceKeys.all]),
    Review: lazy(() => import("../features/workforce/leave/SwapReview.jsx").then((m) => ({ default: m.SwapReview }))),
    outcomeWords: Object.freeze({
      [PROBLEM.SWAP_UNAVAILABLE]: () => ({ message: "A shift or a person changed since the swap was agreed. Reject it; the shifts stay as they are.", offerReject: true }),
    }),
  }),
  // Slice 37: a KPI definition. The quality team proposes (Propose a definition on the KPI's page); the medical superintendent signs, with a fresh password, and never the proposer.
  "mis.kpi_definition": Object.freeze({
    title: "KPI definition",
    approvePermission: MIS_PERMISSIONS.kpiSign,
    proposePermission: MIS_PERMISSIONS.kpiPropose,
    proposerHome: "/mis/kpis",
    // Signing adds the next version: the dictionary and the KPI's history are read again.
    affectedKeys: Object.freeze([misKeys.all]),
    Review: lazy(() => import("../features/mis/KpiDefinitionReview.jsx").then((m) => ({ default: m.KpiDefinitionReview }))),
  }),
});
