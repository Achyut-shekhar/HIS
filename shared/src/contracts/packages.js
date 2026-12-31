// Request schemas and answer shapes for packages and the payer at admission (Phase 2 slice 27, workflows Billing 1 and 4), shared by the API and
// the web app. Every request object is strict: an unknown key (a price on an attach, a covered amount, a status, a proposer, a version number of a new
// package, ...) is a 422. Prices come only from the package's price rows; an attach proposal never carries one. Money is integer paise named
// ...Paise; dates are YYYY-MM-DD hospital dates; instants are ISO strings with an offset. No patient data is ever in a URL: ids are random UUIDs.
// Creating POSTs (marked IK) take an Idempotency-Key. Pure rules (codes, inclusion kinds and order, limits, refusals, bill arithmetic, a reference
// coverage allocation) are in ../package-rules.js.
//
// ROUTES. All under /api/v1/billing; ids in the path are uuids. Permission in brackets. Every proposal is decided through /api/v1/approvals
// (/approvals/:id/approve, /reject, /withdraw) by a second person with the approve permission and recent re-authentication; never the proposer.
//   GET  /billing/payers                                            the active price lists to choose as payer: { payers: [Payer] }                      [billing.payer.read]
//   POST /billing/admissions/:admissionId/payer-change     (IK)    propose a payer change: payerChangeRequest -> 201 ProposalAnswer (kind billing.payer_change) [billing.payer.change.propose]
//        409 payer_change_not_allowed { reason: PAYER_CHANGE_REFUSALS }, 409 payer_change_pending { approvalRequestId }
//   GET  /billing/packages?status=                                 the package list: { packages: [PackageRow] }                                        [billing.package.read]
//   GET  /billing/packages/:id                                     one package with versions, inclusions and prices: { package: PackageView }          [billing.package.read]
//   POST /billing/package-changes                          (IK)    propose a package change: packageChangeRequest -> 201 ProposalAnswer (kind billing.package_change) [billing.package.change.propose]
//        409 package_code_exists, 409 package_pending { approvalRequestId }, 422 on an unknown service code or category
//   GET  /billing/admissions/:admissionId/package                  the admission's package with limits used: { package: AdmissionPackage | null, pending: PendingPackageProposal | null } [billing.package.read]
//   POST /billing/admissions/:admissionId/package          (IK)    propose attaching a package: attachPackageRequest -> 201 ProposalAnswer (kind billing.package_attach, operation ATTACH) [billing.package.attach.propose]
//   POST /billing/admissions/:admissionId/package/remove   (IK)    propose removing the package: removePackageRequest -> 201 ProposalAnswer (operation REMOVE) [billing.package.attach.propose]
//        409 package_not_priced, 409 package_not_allowed { reason: PACKAGE_ATTACH_REFUSALS }, 409 package_pending { approvalRequestId }
// Approving a payer change updates the admission's and its encounter's price list in one transaction, stale at decision when a charge exists
// (409 payer_change_not_allowed { reason: CHARGES_POSTED }); approving an attach freezes the price in force on the admission date and makes a live final bill not current.
//
// Shared shapes (answers are not strict: the server may add fields; every named field is required unless nullable).
//   ProposalAnswer: { approvalRequestId, status: "PENDING", approvalRequest: ApprovalSummary }
//   Payer: { id, code, name, payerType: PAYER_TYPES }
//   InclusionView: { id, kind: INCLUSION_KINDS, serviceCode: string | null, serviceName: string | null, category: SERVICE_CATEGORIES | null, limit: number | null }
//       (BED_DAYS: limit is the version's included bed days; the server writes this row from `bedDays`; SERVICE limit is a quantity, MEDICINES and CATEGORY an amount in paise)
//   VersionView: { id, versionNo, validFrom: date, bedDays, bedClass: BED_CLASSES, exclusionsNote: string | null, inclusions: [InclusionView] (INCLUSION_KINDS order) }
//   PriceView: { id, priceListId, priceListName, pricePaise, validFrom: date, validTo: date | null }
//   PackageRow: { id, code, name, status: PACKAGE_STATUSES, version (row version), latestVersionNo, inForceVersionNo: number | null (on today), priceListCount: number }
//   PackageView: PackageRow plus { description: string | null, versions: [VersionView] (newest first), prices: [PriceView] (by list, then validFrom),
//       pending: { approvalRequestId, operation: PACKAGE_CHANGE_OPS, proposedBy: Person, proposedAt: instant } | null, youCan: { propose: boolean } }
//   AdmissionPackage: { admissionPackageId, status: ADMISSION_PACKAGE_STATUSES (ACTIVE here), package: { id, code, name }, packageVersionId, versionNo, priceListId, priceListName,
//       pricePaise (frozen on attach), attachedAt: instant, bedDays, bedClass, limits: [LimitUsed], coveredPaise: number (covered so far, positive), reason }
//   LimitUsed: { inclusionId, kind: INCLUSION_KINDS, label: string (service name, category or kind label), unit: "QUANTITY" | "DAYS" | "PAISE", used: number, limit: number | null, remaining: number | null, exhausted: boolean }
//   PendingPackageProposal: { approvalRequestId, operation: ATTACH_OPERATIONS, package: { id, code, name } | null (null for REMOVE), proposedBy: Person, proposedAt: instant, reason }
// The inpatient bill (GET /billing/admissions/:id/bill, discharge.js) gains, for an admission with a package: account.package: AdmissionPackage | null, account.pendingPackage:
//   PendingPackageProposal | null, a BillLine field coveredPaise (positive paise the package covers of the line; the screen shows it as a negative "Covered by package"),
//   a line of kind PACKAGE_LINE_KIND and category PACKAGE_LINE_CATEGORY at the frozen price, totals.packagePricePaise and totals.coveredByPackagePaise (positive),
//   with netChargesPaise = packageNetChargesPaise(...) in ../package-rules.js; the payer block gains payerType and, for a case, account.insurance (see insurance.js InsuranceBillBlock).
//   An interim bill's `packagesText` is replaced by its `package` snapshot and `limits`.
import { z } from "zod";
import { MAX_TARIFF_PAISE } from "../money.js";
import { isDateOnly } from "../dates.js";
import {
  INCLUSION_KINDS,
  PACKAGE_BED_DAYS_MAX,
  PACKAGE_BED_DAYS_MIN,
  PACKAGE_CHANGE_OPS,
  PACKAGE_CODE_PATTERN,
  PACKAGE_DESCRIPTION_MAX,
  PACKAGE_EXCLUSIONS_MAX,
  PACKAGE_MAX_INCLUSIONS,
  PACKAGE_NAME_MAX,
  PACKAGE_QUANTITY_LIMIT_MAX,
  PACKAGE_STATUSES,
  PROPOSAL_REASON_MAX,
  PROPOSAL_REASON_MIN,
} from "../package-rules.js";
import { BED_CLASSES } from "../inpatient-rules.js";
import { hold, requiredText, rowVersion, textOrNull, uuid } from "./common.js";
import { serviceCode, SERVICE_CATEGORIES } from "./billing.js";

const REASON_MESSAGE = `Write why, in at least ${PROPOSAL_REASON_MIN} characters`;
const reason = requiredText(PROPOSAL_REASON_MAX, PROPOSAL_REASON_MIN, REASON_MESSAGE);
const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const dateOnly = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const positivePaise = (message) => z.int({ error: message }).min(1, message).max(MAX_TARIFF_PAISE, "At most \u20B91,00,00,000");
const amountCap = z.int({ error: "Enter the limit as whole paise" }).min(1, "The limit must be above 0").max(MAX_TARIFF_PAISE, "At most \u20B91,00,00,000").nullable();

// ---- Params and the list query
export const admissionIdParams = z.object({ admissionId: uuid("Not a valid admission id") }).strict();
export const packageIdParams = z.object({ id: uuid("Not a valid package id") }).strict();
/** GET /billing/packages?status= : nothing (all) or one status. */
export const packageListQuery = z.object({ status: z.enum(PACKAGE_STATUSES, { error: "Choose Active or Inactive" }).optional() }).strict();

// ---- Payer change (E2)
/** POST /billing/admissions/:admissionId/payer-change: the payer to change to (an active price list, Cash included) and the reason. */
export const payerChangeRequest = z.object({ priceListId: uuid("Choose the payer"), reason }).strict();

// ---- Package master changes (E3)
// Checked as typed (ASCII only), then upper-cased, so the Turkish dotless i can never become an I.
const packageCode = z
  .string({ error: "Enter the package code" })
  .trim()
  .refine((s) => PACKAGE_CODE_PATTERN.test(s.toUpperCase()) && /^[A-Za-z0-9_-]+$/.test(s), hold("A package code has 2 to 24 letters, digits, _ or -, and starts with a letter"))
  .overwrite((s) => s.toUpperCase());

const serviceInclusion = z
  .object({ kind: z.literal("SERVICE"), serviceCode, quantityLimit: z.int({ error: "Enter a whole quantity" }).min(1, "The quantity must be at least 1").max(PACKAGE_QUANTITY_LIMIT_MAX).nullable().default(null) })
  .strict();
const categoryInclusion = z.object({ kind: z.literal("CATEGORY"), category: z.enum(SERVICE_CATEGORIES, { error: "Choose a category" }), limitPaise: amountCap.default(null) }).strict();
const medicinesInclusion = z.object({ kind: z.literal("MEDICINES"), limitPaise: amountCap.default(null) }).strict();
/** One inclusion the proposer lists. The BED_DAYS inclusion is not listed: the version's `bedDays` is it. */
export const inclusionInput = z.discriminatedUnion("kind", [serviceInclusion, categoryInclusion, medicinesInclusion], { error: "Choose what the package includes" });

/** One version: valid from a date, N included bed days in a class or lower, and what else is included. */
export const packageVersionInput = z
  .object({
    validFrom: dateOnly,
    bedDays: z.int({ error: "Enter the included bed days" }).min(PACKAGE_BED_DAYS_MIN, `At least ${PACKAGE_BED_DAYS_MIN} bed day`).max(PACKAGE_BED_DAYS_MAX, `At most ${PACKAGE_BED_DAYS_MAX} bed days`),
    bedClass: z.enum(BED_CLASSES, { error: "Choose the bed class" }),
    exclusionsNote: textOrNull(PACKAGE_EXCLUSIONS_MAX).default(null),
    inclusions: z.array(inclusionInput, { error: "List the inclusions" }).max(PACKAGE_MAX_INCLUSIONS, `At most ${PACKAGE_MAX_INCLUSIONS} inclusions`),
  })
  .strict()
  .superRefine((v, ctx) => {
    const services = new Set();
    const categories = new Set();
    let medicines = 0;
    v.inclusions.forEach((i, idx) => {
      if (i.kind === "SERVICE") {
        if (services.has(i.serviceCode)) ctx.addIssue({ code: "custom", message: "A service is listed twice", path: ["inclusions", idx] });
        services.add(i.serviceCode);
      } else if (i.kind === "CATEGORY") {
        if (categories.has(i.category)) ctx.addIssue({ code: "custom", message: "A category is listed twice", path: ["inclusions", idx] });
        categories.add(i.category);
      } else if (++medicines > 1) ctx.addIssue({ code: "custom", message: "Medicines are listed twice", path: ["inclusions", idx] });
    });
  });

const packageVersionToken = rowVersion;
const createChange = z
  .object({
    op: z.literal("PACKAGE_CREATE"),
    code: packageCode,
    name: requiredText(PACKAGE_NAME_MAX, 3, "Enter the package name"),
    description: textOrNull(PACKAGE_DESCRIPTION_MAX).default(null),
    version: packageVersionInput,
    reason,
  })
  .strict();
const versionChange = z.object({ op: z.literal("VERSION_ADD"), packageId: uuid("Choose the package"), packageVersion: packageVersionToken, version: packageVersionInput, reason }).strict();
const priceChange = z
  .object({
    op: z.literal("PRICE_SET"),
    packageId: uuid("Choose the package"),
    packageVersion: packageVersionToken,
    priceListId: uuid("Choose the payer"),
    pricePaise: positivePaise("Enter the package price as whole paise from 1"),
    validFrom: dateOnly,
    validTo: dateOnly.nullable().default(null),
    reason,
  })
  .strict()
  .refine((p) => p.validTo === null || p.validTo >= p.validFrom, { error: "The end date cannot be before the start date", path: ["validTo"] });
const deactivateChange = z.object({ op: z.literal("PACKAGE_DEACTIVATE"), packageId: uuid("Choose the package"), packageVersion: packageVersionToken, reason }).strict();

/** POST /billing/package-changes. `packageVersion` is the package's row version the proposer saw (stale at decision when another change was approved after it). */
export const packageChangeRequest = z.discriminatedUnion("op", [createChange, versionChange, priceChange, deactivateChange], { error: "Choose the kind of change" });

// ---- Attach and remove (E3)
/** POST /billing/admissions/:admissionId/package: which package; the server picks the version in force and the price of the admission's payer on the admission date. */
export const attachPackageRequest = z.object({ packageId: uuid("Choose the package"), reason }).strict();
/** POST /billing/admissions/:admissionId/package/remove. */
export const removePackageRequest = z.object({ reason }).strict();

// ---- Answer shapes the screens read
const instantOut = z.iso.datetime({ offset: true });
const dateOut = z.string().refine(isDateOnly);
const paise = z.int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const person = z.object({ staffId: z.string(), fullName: z.string() });

export const payerShape = z.object({ id: z.string(), code: z.string(), name: z.string(), payerType: z.string() });
export const payersAnswer = z.object({ payers: z.array(payerShape) });

export const inclusionView = z.object({
  id: z.string(),
  kind: z.enum(INCLUSION_KINDS),
  serviceCode: z.string().nullable(),
  serviceName: z.string().nullable(),
  category: z.string().nullable(),
  limit: z.int().nullable(),
});
export const versionView = z.object({
  id: z.string(),
  versionNo: z.int(),
  validFrom: dateOut,
  bedDays: z.int(),
  bedClass: z.string(),
  exclusionsNote: z.string().nullable(),
  inclusions: z.array(inclusionView),
});
export const priceView = z.object({ id: z.string(), priceListId: z.string(), priceListName: z.string(), pricePaise: paise, validFrom: dateOut, validTo: dateOut.nullable() });
export const packageRow = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  status: z.enum(PACKAGE_STATUSES),
  version: z.int(),
  latestVersionNo: z.int(),
  inForceVersionNo: z.int().nullable(),
  priceListCount: z.int(),
});
export const packageView = packageRow.extend({
  description: z.string().nullable(),
  versions: z.array(versionView),
  prices: z.array(priceView),
  pending: z.object({ approvalRequestId: z.string(), operation: z.enum(PACKAGE_CHANGE_OPS), proposedBy: person, proposedAt: instantOut }).nullable(),
  youCan: z.object({ propose: z.boolean() }),
});
export const packageListAnswer = z.object({ packages: z.array(packageRow) });
export const packageAnswer = z.object({ package: packageView });

export const limitUsed = z.object({
  inclusionId: z.string(),
  kind: z.enum(INCLUSION_KINDS),
  label: z.string(),
  unit: z.enum(["QUANTITY", "DAYS", "PAISE"]),
  used: z.int().min(0),
  limit: z.int().nullable(),
  remaining: z.int().nullable(),
  exhausted: z.boolean(),
});
export const admissionPackage = z.object({
  admissionPackageId: z.string(),
  status: z.string(),
  package: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  packageVersionId: z.string(),
  versionNo: z.int(),
  priceListId: z.string(),
  priceListName: z.string(),
  pricePaise: paise,
  attachedAt: instantOut,
  bedDays: z.int(),
  bedClass: z.string(),
  limits: z.array(limitUsed),
  coveredPaise: paise,
  reason: z.string().nullable(),
});
export const pendingPackageProposal = z.object({
  approvalRequestId: z.string(),
  operation: z.enum(["ATTACH", "REMOVE"]),
  package: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable(),
  proposedBy: person,
  proposedAt: instantOut,
  reason: z.string(),
});
export const admissionPackageAnswer = z.object({ package: admissionPackage.nullable(), pending: pendingPackageProposal.nullable() });
export const proposalAnswer = z.object({ approvalRequestId: z.string(), status: z.literal("PENDING"), approvalRequest: z.object({}).passthrough() });
