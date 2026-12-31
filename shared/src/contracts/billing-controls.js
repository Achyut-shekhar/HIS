// Request schemas and answer shapes for Billing's controls (Phase 2 slice 28, workflows Billing and insurance steps 2, 4 and 5): approval limits by
// role, inpatient concessions, the monthly discounts report, Not billed and the billing settings; shared by the API and the web app. Every request
// object is strict: an unknown key (a status, a decider, a limit in force, a patient's part, a price) is a 422. Statuses, limits in force, the
// patient's part and who decided are computed by the server. Amounts are integer paise named ...Paise; dates are YYYY-MM-DD hospital dates; a month is
// YYYY-MM; instants are ISO strings with an offset. No patient data in a URL or a log: ids are random UUIDs; the only URLs with dates carry dates alone
// (the Not billed route takes dates only; the reports carry no patient names). Creating POSTs (IK) take an Idempotency-Key. Pure rules (limit choice,
// the amount checked per kind, concession refusals, the patient's part, the interim set day, month ranges) are in ../billing-control-rules.js.
//
// ROUTES. All under /api/v1/billing. Permission in brackets. A bill, admission or concession outside the caller's reach, or an unknown id, is a 404.
//   GET  /billing/approval-limits                          the limit of each role and scope, with any change waiting: ApprovalLimitsAnswer   [billing.approval_limit.read]
//   POST /billing/approval-limit-changes          (IK)     propose a change to one role's limit for one scope: proposeLimitChangeRequest
//                                                           -> 201 { approvalRequest: ApprovalSummary }, Location /api/v1/approvals/:id (kind billing.approval_limit_change; the medical
//                                                           superintendent decides, never the proposer; asks recent re-authentication)
//                                                           409 approval_limit_change_pending { approvalRequestId }, 409 approval_limit_unchanged, 404 (unknown role) [billing.approval_limit.change.propose]
//   GET  /billing/settings                                 the billing settings: { settings: BillingSettings }                                [billing.approval_limit.read]
//   PUT  /billing/settings                                 change the billing settings (billing head; asks recent re-authentication): updateSettingsRequest
//                                                           -> { settings: BillingSettings }; 409 conflict (stale version)                    [billing.approval_limit.change.propose]
//   GET  /billing/admissions/:admissionId/concessions      the admission's concessions and what the patient owes now: ConcessionsAnswer         [billing.concession.read]
//   POST /billing/admissions/:admissionId/concessions (IK) propose a concession: proposeConcessionRequest -> 201 { concession: Concession, approvalRequest: ApprovalSummary }, Location
//                                                           /api/v1/approvals/:id (kind billing.ip_concession; limit scope CONCESSION; asks recent re-authentication)
//                                                           409 concession_not_allowed { reason: CONCESSION_REFUSALS, maxPaise: number | null }, 409 concession_pending { approvalRequestId }  [billing.concession.propose]
//   POST /billing/concessions/:id/withdraw                 withdraw your own pending proposal: withdrawProposalRequest ({ version }) -> { concession: Concession }
//                                                           409 conflict (stale or decided), 403 (not the proposer)                           [billing.concession.propose]
//   GET  /billing/discounts/report?month=YYYY-MM           the monthly discounts report (or ?from=&to=, the custom range, at most 366 days): discountReportQuery
//                                                           -> DiscountReportAnswer; opening it writes a security event billing_report_opened [billing.discount.read]
//   GET  /billing/discounts/report.csv?month=YYYY-MM       the same rows as CSV (text/csv attachment; also ?from=&to=); writes a security event billing_report_opened
//                                                           columns CSV_COLUMNS (date, kind, number, department, amount_rs, reason, proposedBy, approvedBy; amount_rs is plain rupees, 1250.50); no patient names; formula-escaped [billing.discount.read]
//   GET  /billing/not-billed?from=YYYY-MM-DD&to=YYYY-MM-DD the Not billed lists for a date range (at most 93 days), hospital-wide (decision 0032 #9): NotBilledAnswer
//                                                           opening it writes a security event billing_report_opened                         [billing.not_billed.read]
//   POST /billing/ip-accounts/search                       (existing, discharge.js) gains interimToday: true: only admissions with an interim bill made today (hospital date)
//   GET  /billing/admissions/:id/bill                      (existing, discharge.js) BillAccount gains the fields of BillAccountControls below
// Also changed by this slice without a route: approval kinds billing.discount, billing.ip_concession and billing.claim_close refuse approve AND reject above the decider's limit with
//   403 above_approval_limit { limitPaise, amountPaise }; their ApprovalSummary carries blockedBy: "above_your_limit" for a viewer whose limit is too low (ABOVE_YOUR_LIMIT in the rules).
//   Close claim (insurance.js) goes through approval for any deduction, rejection or amount outstanding; the limit scope WRITE_OFF checks the write-off plus every deduction on the case.
//
// Shared shapes (answers are not strict: the server may add fields; every named field is required unless nullable). Person: { staffId, fullName }.
//   ApprovalLimitsAnswer: { limits: [LimitRow], pendingChanges: [PendingLimitChange], youCan: { propose: boolean, changeSettings: boolean } }
//     LimitRow: { roleCode, roleName, scope: LIMIT_SCOPES, maxPaise: number | null (null = no limit), since: date (valid_from) }
//       A role with no row for a scope cannot approve it: it is not listed. Only the current row of each role and scope is listed.
//     PendingLimitChange: { approvalRequestId, roleCode, roleName, scope, currentExists: boolean (false: the role has no row yet), currentMaxPaise: number | null (null with currentExists: no limit),
//       proposedMaxPaise: number | null, reason, proposedBy: Person, proposedAt: instant }
//   BillingSettings: { interimEveryDays: number (INTERIM_DAYS_MIN..INTERIM_DAYS_MAX, default 7), version: number, changedAt: instant | null, changedBy: Person | null }
//   Concession: { id, admissionId, amountPaise, reasonCode: DISCOUNT_REASON_CODES, reasonName, note: string | null, status: CONCESSION_STATUSES, version, proposedBy: Person, proposedAt: instant,
//     decidedBy: Person | null, decidedAt: instant | null, approvalRequestId: string | null, blockedBy: "above_your_limit" | null (for the caller, while PENDING) }
//   ConcessionsAnswer: { admissionId, concessions: [Concession] (newest first, every status), position: ConcessionPosition,
//     youCan: { propose: boolean, withdrawIds: [concession id] } }
//   ConcessionPosition (concessionPosition()): { known: boolean (false: insured and no final approval), netChargesPaise (after the package, before concessions), approvedConcessionsPaise,
//     duePaise: number | null, payerPaysPaise: number | null, patientPaysPaise: number | null, maxConcessionPaise: number (patient's part now; 0 when not known), insured: boolean,
//     refusal: CONCESSION_REFUSALS | null (the reason a new concession would be refused now, for any positive amount) }
//   BillAccountControls (added to BillAccount): { concessions: [Concession] (APPROVED and PENDING), concessionsApprovedPaise: number (part of totals.discountsPaise),
//     pendingPayerChange: { approvalRequestId, toPriceList: { id, name }, toPayerType: PAYER_TYPES, proposedBy: Person, proposedAt: instant } | null,
//     payer.priceListId and payer.payerType: the current payer's price list id and type (the payer dialog hides it), interimBills[].madeBySystem: boolean and madeOnDay: number | null }
//     BillHead gains madeBySystem: boolean and systemDayNumber: number | null (the bill says systemInterimText(day)). Bill lines of kind CHARGE with category "PACKAGE" are listed as before;
//     a concession is a BillLine { kind: "CONCESSION", category: "OTHER", description: "Concession: <reason name>", amountPaise: negative } on the live bills and the account.
//   DiscountReportAnswer: { from: date, to: date, month: "YYYY-MM" | null, rows: [DiscountRow] (by approval date, newest first; approved only), totals: DiscountTotals, aboveLimitCount: number (must be 0) }
//     DiscountRow: { id, date: date (approval day), kind: DISCOUNT_KINDS, number: string (bill, visit or claim number), department: { code, name } | null, amountPaise, reasonCode: string, reasonName,
//       proposedBy: { username }, approvedBy: { username, roleCode ("" for a deduction nobody approved) }, limitPaise: number | null (null with hasLimit true = no limit),
//       hasLimit: boolean (false: the approver had no limit row, or nobody approved), aboveLimit: boolean }
//     DiscountTotals: { count, amountPaise, byReason: [{ reasonCode, reasonName, count, amountPaise }], byKind: [{ kind, count, amountPaise }],
//       byApproverRole: [{ roleCode, roleName, count, amountPaise, aboveLimitCount }], byDepartment: [{ departmentCode | null, departmentName | null, count, amountPaise }] }
//     Rows carry no patient names; reasonCode is a discount reason or a deduction reason.
//   NotBilledAnswer: { from: date, to: date, counts: { DONE_NO_CHARGE, DONE_AFTER_REVERSAL, EXCEPTION_WAITING: number },
//     tabs: { DONE_NO_CHARGE: [NotBilledRow], DONE_AFTER_REVERSAL: [NotBilledRow], EXCEPTION_WAITING: [NotBilledRow] } (each oldest first, at most NOT_BILLED_ROWS_MAX; truncated says if more),
//     truncated: { DONE_NO_CHARGE: boolean, DONE_AFTER_REVERSAL: boolean, EXCEPTION_WAITING: boolean },
//     lastCheck: { runDate: date, status: JOB_RUN_STATUSES (SUCCEEDED | NEEDS_REVIEW | FAILED), ranAt: instant, counts: { DONE_NO_CHARGE, DONE_AFTER_REVERSAL, EXCEPTION_WAITING } } | null (the nightly job's last run) }
//     NotBilledRow: { id, tab: NOT_BILLED_TABS, sourceType: NOT_BILLED_SOURCES | string, doneOn: date, description, department: { code, name } | null,
//       link: { kind: "VISIT" | "ADMISSION" | "EXCEPTION", id } (the screen links to the visit, bill or exception queue by id), ageDays: number | null (exceptions only) }
//     A row names no patient (the link opens the visit or bill, which logs its own access).
// Jobs (worker, module jobs; results appear on the Background jobs screen): billing.not_billed_check at 02:00 hospital time (result { counts }, NEEDS_REVIEW when any count is above 0) and
//   billing.interim_bills at 06:00 (result { made: number, skipped: number }); both are DATE-keyed runs.
import { z } from "zod";
import { MAX_SEARCH_DAYS, DISCOUNT_REASON_CODES, withdrawProposalRequest } from "./billing.js";
import { daysBetween, isDateOnly } from "../dates.js";
import {
  CONCESSION_NOTE_MAX,
  INTERIM_DAYS_MAX,
  INTERIM_DAYS_MIN,
  LIMIT_CHANGE_REASON_MAX,
  LIMIT_CHANGE_REASON_MIN,
  LIMIT_SCOPES,
  MAX_LIMIT_PAISE,
  NOT_BILLED_MAX_DAYS,
  isMonthText,
} from "../billing-control-rules.js";
import { hold, requiredText, rowVersion, textOrNull, uuid } from "./common.js";

export { withdrawProposalRequest };
/** The most rows one Not billed tab returns. */
export const NOT_BILLED_ROWS_MAX = 500;

const ROLE_MESSAGE = "Choose a role";
/** A role code as roles store it: lower-case letters, digits and _ (the server checks the role exists). */
const roleCode = z
  .string({ error: ROLE_MESSAGE })
  .trim()
  .regex(/^[a-z][a-z0-9_]{1,39}$/, hold(ROLE_MESSAGE));
const LIMIT_MESSAGE = `Enter the limit as whole paise from 1, or leave it empty for no limit`;
const limitPaise = z
  .int(hold(LIMIT_MESSAGE))
  .min(1, hold(LIMIT_MESSAGE))
  .max(MAX_LIMIT_PAISE, hold("Enter a smaller limit"));

/** POST /billing/approval-limit-changes: `maxPaise` null = no limit. A role with no limit row cannot approve; removing a limit is not a request (that would be a limit of 0). */
export const proposeLimitChangeRequest = z
  .object({
    roleCode,
    scope: z.enum(LIMIT_SCOPES, { error: "Choose OPD discount, inpatient concession or claim write-off" }),
    maxPaise: limitPaise.nullable(),
    reason: requiredText(LIMIT_CHANGE_REASON_MAX, LIMIT_CHANGE_REASON_MIN, `Say why (at least ${LIMIT_CHANGE_REASON_MIN} characters)`),
  })
  .strict();

/** PUT /billing/settings: the billing head sets the set day of interim bills (days of stay). */
export const updateSettingsRequest = z
  .object({
    interimEveryDays: z
      .int(hold("Enter a whole number of days"))
      .min(INTERIM_DAYS_MIN, hold(`Enter at least ${INTERIM_DAYS_MIN} days`))
      .max(INTERIM_DAYS_MAX, hold(`Enter at most ${INTERIM_DAYS_MAX} days`)),
    version: rowVersion,
  })
  .strict();

export const admissionIdParams = z.object({ admissionId: uuid("Not a valid admission id") }).strict();
export const concessionIdParams = z.object({ id: uuid("Not a valid concession id") }).strict();

const AMOUNT_MESSAGE = "Enter the concession as a whole number of paise from 1";
const reason = z
  .string({ error: "Choose a reason" })
  .trim()
  .regex(/^[A-Za-z][A-Za-z0-9_]{1,23}$/, hold("Choose a reason"))
  .overwrite((s) => s.toUpperCase());
/** POST /billing/admissions/:admissionId/concessions. The amount is the concession in paise (the screen turns a percentage into paise); the server checks it against what the patient owes. */
export const proposeConcessionRequest = z
  .object({
    amountPaise: z.int(hold(AMOUNT_MESSAGE)).min(1, hold(AMOUNT_MESSAGE)).max(MAX_LIMIT_PAISE, hold("Enter a smaller amount")),
    reasonCode: reason,
    note: textOrNull(CONCESSION_NOTE_MAX, 3).default(null),
  })
  .strict()
  .refine((v) => v.reasonCode !== "OTHER" || v.note !== null, { error: "Add a note when the reason is Other", path: ["note"] });

const MONTH_MESSAGE = "Choose the month as YYYY-MM";
const FROM_MESSAGE = "Enter the first day as YYYY-MM-DD";
const TO_MESSAGE = "Enter the last day as YYYY-MM-DD";
/** GET /billing/discounts/report and report.csv: a month, or a custom from and to (never both, never neither). */
export const discountReportQuery = z
  .object({
    month: z.string({ error: MONTH_MESSAGE }).refine(isMonthText, hold(MONTH_MESSAGE)).optional(),
    from: z.string({ error: FROM_MESSAGE }).refine(isDateOnly, hold(FROM_MESSAGE)).optional(),
    to: z.string({ error: TO_MESSAGE }).refine(isDateOnly, hold(TO_MESSAGE)).optional(),
  })
  .strict()
  .refine((q) => (q.month !== undefined) !== (q.from !== undefined || q.to !== undefined), { error: "Choose a month, or a first and last day", path: ["month"] })
  .refine((q) => q.month !== undefined || (q.from !== undefined && q.to !== undefined), { error: "Enter both the first and the last day", path: ["to"] })
  .refine((q) => q.from === undefined || q.to === undefined || q.from <= q.to, { error: "The first day is after the last day", path: ["from"] })
  .refine((q) => q.from === undefined || q.to === undefined || daysBetween(q.from, q.to) < MAX_SEARCH_DAYS, { error: `Choose at most ${MAX_SEARCH_DAYS} days`, path: ["to"] });

/** GET /billing/not-billed?from=&to=: dates only (no patient data in the URL), at most 93 days. */
export const notBilledQuery = z
  .object({
    from: z.string({ error: FROM_MESSAGE }).refine(isDateOnly, hold(FROM_MESSAGE)),
    to: z.string({ error: TO_MESSAGE }).refine(isDateOnly, hold(TO_MESSAGE)),
  })
  .strict()
  .refine((q) => q.from <= q.to, { error: "The first day is after the last day", path: ["from"] })
  .refine((q) => daysBetween(q.from, q.to) < NOT_BILLED_MAX_DAYS, { error: `Choose at most ${NOT_BILLED_MAX_DAYS} days`, path: ["to"] });

// ---- Response schemas (not strict: the server may add fields) for what the screens read.
const person = z.object({ staffId: z.string(), fullName: z.string() });
const instant = z.string();
const paiseNum = z.number().int().min(0);
const nullablePaise = paiseNum.nullable();

export const limitRow = z.object({ roleCode: z.string(), roleName: z.string(), scope: z.enum(LIMIT_SCOPES), maxPaise: nullablePaise, since: z.string() });
export const pendingLimitChange = z.object({
  approvalRequestId: z.string(),
  roleCode: z.string(),
  roleName: z.string(),
  scope: z.enum(LIMIT_SCOPES),
  currentExists: z.boolean(),
  currentMaxPaise: nullablePaise,
  proposedMaxPaise: nullablePaise,
  reason: z.string(),
  proposedBy: person,
  proposedAt: instant,
});
export const approvalLimitsAnswer = z.object({
  limits: z.array(limitRow),
  pendingChanges: z.array(pendingLimitChange),
  youCan: z.object({ propose: z.boolean(), changeSettings: z.boolean() }),
});
export const billingSettings = z.object({
  interimEveryDays: z.number().int().min(INTERIM_DAYS_MIN).max(INTERIM_DAYS_MAX),
  version: z.number().int(),
  changedAt: instant.nullable(),
  changedBy: person.nullable(),
});
export const settingsAnswer = z.object({ settings: billingSettings });

export const concession = z.object({
  id: z.string(),
  admissionId: z.string(),
  amountPaise: z.number().int().min(1),
  reasonCode: z.enum(DISCOUNT_REASON_CODES),
  reasonName: z.string(),
  note: z.string().nullable(),
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "WITHDRAWN"]),
  version: z.number().int(),
  proposedBy: person,
  proposedAt: instant,
  decidedBy: person.nullable(),
  decidedAt: instant.nullable(),
  approvalRequestId: z.string().nullable(),
  blockedBy: z.literal("above_your_limit").nullable(),
});
export const concessionPosition = z.object({
  known: z.boolean(),
  insured: z.boolean(),
  netChargesPaise: paiseNum,
  approvedConcessionsPaise: paiseNum,
  duePaise: nullablePaise,
  payerPaysPaise: nullablePaise,
  patientPaysPaise: nullablePaise,
  maxConcessionPaise: paiseNum,
  refusal: z.string().nullable(),
});
export const concessionsAnswer = z.object({
  admissionId: z.string(),
  concessions: z.array(concession),
  position: concessionPosition,
  youCan: z.object({ propose: z.boolean(), withdrawIds: z.array(z.string()) }),
});
/** The fields the bill account gains (BillAccountControls in the header). */
export const billAccountControls = z.object({
  concessions: z.array(concession),
  concessionsApprovedPaise: paiseNum,
  pendingPayerChange: z
    .object({ approvalRequestId: z.string(), toPriceList: z.object({ id: z.string(), name: z.string() }), toPayerType: z.string(), proposedBy: person, proposedAt: instant })
    .nullable(),
  payer: z.object({ priceListId: z.string(), payerType: z.string() }),
});
export const billHeadControls = z.object({ madeBySystem: z.boolean(), systemDayNumber: z.number().int().min(1).nullable() });

const byReason = z.object({ reasonCode: z.string(), reasonName: z.string(), count: z.number().int(), amountPaise: paiseNum });
export const discountRow = z.object({
  id: z.string(),
  date: z.string(),
  kind: z.enum(["OPD_DISCOUNT", "IP_CONCESSION", "CLAIM_WRITE_OFF", "CLAIM_DEDUCTION"]),
  number: z.string(),
  department: z.object({ code: z.string(), name: z.string() }).nullable(),
  amountPaise: paiseNum,
  reasonCode: z.string(),
  reasonName: z.string(),
  proposedBy: z.object({ username: z.string() }),
  approvedBy: z.object({ username: z.string(), roleCode: z.string() }),
  limitPaise: nullablePaise,
  hasLimit: z.boolean().optional(),
  aboveLimit: z.boolean(),
});
export const discountReportAnswer = z.object({
  from: z.string(),
  to: z.string(),
  month: z.string().nullable(),
  rows: z.array(discountRow),
  totals: z.object({
    count: z.number().int(),
    amountPaise: paiseNum,
    byReason: z.array(byReason),
    byKind: z.array(z.object({ kind: z.string(), count: z.number().int(), amountPaise: paiseNum })),
    byApproverRole: z.array(z.object({ roleCode: z.string(), roleName: z.string(), count: z.number().int(), amountPaise: paiseNum, aboveLimitCount: z.number().int() })),
    byDepartment: z.array(z.object({ departmentCode: z.string().nullable(), departmentName: z.string().nullable(), count: z.number().int(), amountPaise: paiseNum })),
  }),
  aboveLimitCount: z.number().int().min(0),
});

const tabCounts = z.object({ DONE_NO_CHARGE: z.number().int(), DONE_AFTER_REVERSAL: z.number().int(), EXCEPTION_WAITING: z.number().int() });
export const notBilledRow = z.object({
  id: z.string(),
  tab: z.enum(["DONE_NO_CHARGE", "DONE_AFTER_REVERSAL", "EXCEPTION_WAITING"]),
  sourceType: z.string(),
  doneOn: z.string(),
  description: z.string(),
  department: z.object({ code: z.string(), name: z.string() }).nullable(),
  link: z.object({ kind: z.enum(["VISIT", "ADMISSION", "EXCEPTION"]), id: z.string() }),
  ageDays: z.number().int().nullable(),
});
export const notBilledAnswer = z.object({
  from: z.string(),
  to: z.string(),
  counts: tabCounts,
  tabs: z.object({ DONE_NO_CHARGE: z.array(notBilledRow), DONE_AFTER_REVERSAL: z.array(notBilledRow), EXCEPTION_WAITING: z.array(notBilledRow) }),
  truncated: z.object({ DONE_NO_CHARGE: z.boolean(), DONE_AFTER_REVERSAL: z.boolean(), EXCEPTION_WAITING: z.boolean() }),
  lastCheck: z.object({ runDate: z.string(), status: z.enum(["SUCCEEDED", "NEEDS_REVIEW", "FAILED"]), ranAt: instant, counts: tabCounts }).nullable(),
});
