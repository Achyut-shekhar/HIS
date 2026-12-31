// Pure rules of billing packages (Phase 2 slice 27, docs/specs deleted into docs/decisions/0031 when the slice lands): codes,
// inclusion kinds and their order, limits, the payer-change and attach refusals, the bill arithmetic with a package, and a
// reference allocation of coverage. The database function ip_package_coverage(admission_id) is the one source of truth for what a
// package covers; allocateCoverage below is the same rule in JavaScript, used by tests to check the SQL and by nothing that bills.
// Shared by the API and the web app; no clock is read here. Money is integer paise. Dates are YYYY-MM-DD hospital dates.
import { BED_CLASSES } from "./inpatient-rules.js";
import { isDateOnly } from "./dates.js";
import { isPaise } from "./money.js";

const freeze = (o) => Object.freeze(o);

// ---- The package master
export const PACKAGE_CODE_PATTERN = /^[A-Z][A-Z0-9_-]{1,23}$/;
export const packageCodeValid = (code) => typeof code === "string" && PACKAGE_CODE_PATTERN.test(code);
export const PACKAGE_STATUSES = freeze(["ACTIVE", "INACTIVE"]);
export const PACKAGE_STATUS_LABELS = freeze({ ACTIVE: "Active", INACTIVE: "Inactive" });
export const PACKAGE_NAME_MAX = 80;
export const PACKAGE_DESCRIPTION_MAX = 500;
export const PACKAGE_EXCLUSIONS_MAX = 500;
/** Included bed days N of a version. */
export const PACKAGE_BED_DAYS_MIN = 1;
export const PACKAGE_BED_DAYS_MAX = 60;
/** Quantity limit of a SERVICE inclusion (null = no limit). */
export const PACKAGE_QUANTITY_LIMIT_MAX = 999;
/** At most this many SERVICE and CATEGORY inclusions in one version (the BED_DAYS and MEDICINES rows are on top). */
export const PACKAGE_MAX_INCLUSIONS = 40;

/** The order in which a charge is matched to an inclusion: the first that fits covers it. */
export const INCLUSION_KINDS = freeze(["SERVICE", "BED_DAYS", "MEDICINES", "CATEGORY"]);
export const INCLUSION_KIND_LABELS = freeze({ SERVICE: "A service", BED_DAYS: "Bed days", MEDICINES: "Medicines and OT items", CATEGORY: "A category of services" });
/** What a limit counts, per kind: SERVICE a quantity, BED_DAYS days, MEDICINES and CATEGORY an amount in paise. */
export const INCLUSION_UNITS = freeze({ SERVICE: "QUANTITY", BED_DAYS: "DAYS", MEDICINES: "PAISE", CATEGORY: "PAISE" });
export const INCLUSION_MATCH_ORDER = INCLUSION_KINDS;

/** The kinds of change a package proposal carries (billing.package_change). */
export const PACKAGE_CHANGE_OPS = freeze(["PACKAGE_CREATE", "VERSION_ADD", "PRICE_SET", "PACKAGE_DEACTIVATE"]);
export const PACKAGE_CHANGE_OP_LABELS = freeze({
  PACKAGE_CREATE: "New package",
  VERSION_ADD: "New version",
  PRICE_SET: "Package price for a payer",
  PACKAGE_DEACTIVATE: "Deactivate the package",
});
/** A reason for a payer change, an attach or a remove, a package change and a write-off. */
export const PROPOSAL_REASON_MIN = 20;
export const PROPOSAL_REASON_MAX = 300;

// ---- On an admission
export const ADMISSION_PACKAGE_STATUSES = freeze(["PENDING", "ACTIVE", "REMOVED", "REJECTED"]);
export const ADMISSION_PACKAGE_STATUS_LABELS = freeze({ PENDING: "Waiting for approval", ACTIVE: "Attached", REMOVED: "Removed", REJECTED: "Not approved" });
export const ATTACH_OPERATIONS = freeze(["ATTACH", "REMOVE"]);
export const ATTACH_OPERATION_LABELS = freeze({ ATTACH: "Attach package", REMOVE: "Remove package" });

/** Why a payer change is refused (409 payer_change_not_allowed { reason }; CHARGES_POSTED also as the stale reason at decision). */
export const PAYER_CHANGE_REFUSALS = freeze(["CHARGES_POSTED", "BILL_EXISTS", "NOT_IN_WARD", "SAME_PAYER", "PAYER_NOT_ACTIVE", "PACKAGE_ATTACHED", "INSURANCE_CASE_STARTED"]);
export const PAYER_CHANGE_REFUSAL_TEXT = freeze({
  CHARGES_POSTED: "A charge is already posted for this stay, so the payer can no longer change",
  BILL_EXISTS: "A bill is already made for this stay",
  NOT_IN_WARD: "The payer changes only while the patient is admitted and in the ward",
  SAME_PAYER: "That is already the payer",
  PAYER_NOT_ACTIVE: "That payer is not active",
  PACKAGE_ATTACHED: "A package is attached or waiting for approval: its price is for the current payer, so remove it before changing the payer",
  INSURANCE_CASE_STARTED: "The insurance case already has a step recorded (the eligibility check counts), so the payer can no longer change",
});
/** Why a package cannot be attached or removed now (409 package_not_allowed { reason }). */
export const PACKAGE_ATTACH_REFUSALS = freeze(["GATE_PASS_ISSUED", "STAY_ENDED", "ALREADY_ATTACHED", "NOTHING_ATTACHED", "PACKAGE_NOT_ACTIVE", "VERSION_NOT_IN_FORCE"]);
export const PACKAGE_ATTACH_REFUSAL_TEXT = freeze({
  GATE_PASS_ISSUED: "The gate pass is issued, so the package can no longer change",
  STAY_ENDED: "The stay has ended",
  ALREADY_ATTACHED: "A package is attached or waiting for approval on this admission",
  NOTHING_ATTACHED: "No package is attached to this admission",
  PACKAGE_NOT_ACTIVE: "That package is not active",
  VERSION_NOT_IN_FORCE: "That package has no version in force on the admission date",
});

/** The refusal of a payer change from the facts, or null. facts: { status, chargesPosted, billExists, samePayer, payerActive, packageAttached (default false) }. */
export function payerChangeRefusal({ status, chargesPosted, billExists, samePayer, payerActive, packageAttached = false }) {
  if (status !== "IN_WARD" && status !== "ADMITTED") return "NOT_IN_WARD";
  if (chargesPosted) return "CHARGES_POSTED";
  if (billExists) return "BILL_EXISTS";
  if (samePayer) return "SAME_PAYER";
  if (!payerActive) return "PAYER_NOT_ACTIVE";
  if (packageAttached) return "PACKAGE_ATTACHED";
  return null;
}

/** The refusal of an attach or remove from the facts, or null. facts: { operation, stayEnded, gatePassIssued, hasPendingOrActive, packageActive, versionInForce }. */
export function attachRefusal({ operation, stayEnded, gatePassIssued, hasPendingOrActive, packageActive = true, versionInForce = true }) {
  if (stayEnded) return "STAY_ENDED";
  if (gatePassIssued) return "GATE_PASS_ISSUED";
  if (operation === "REMOVE") return hasPendingOrActive ? null : "NOTHING_ATTACHED";
  if (hasPendingOrActive) return "ALREADY_ATTACHED";
  if (!packageActive) return "PACKAGE_NOT_ACTIVE";
  if (!versionInForce) return "VERSION_NOT_IN_FORCE";
  return null;
}

// ---- Prices
/** A price row: { priceListId, pricePaise, validFrom, validTo: date | null }. The price in force for a list on a date, or null (no cash fallback, BI6). */
export function packagePriceOn(prices, priceListId, date) {
  if (!isDateOnly(date)) throw new RangeError("date must be YYYY-MM-DD");
  return prices.find((p) => p.priceListId === priceListId && p.validFrom <= date && (p.validTo === null || p.validTo >= date)) ?? null;
}
/** Whether two prices for the same list overlap (the database's exclusion constraint refuses it). validTo null = open ended. */
export function pricesOverlap(a, b) {
  if (a.priceListId !== b.priceListId) return false;
  const endsBefore = (x, y) => x.validTo !== null && x.validTo < y.validFrom;
  return !endsBefore(a, b) && !endsBefore(b, a);
}
/** The version in force on a date: the latest versionNo whose validFrom is on or before it, or null. versions: [{ versionNo, validFrom }]. */
export function versionInForce(versions, date) {
  if (!isDateOnly(date)) throw new RangeError("date must be YYYY-MM-DD");
  let best = null;
  for (const v of versions) if (v.validFrom <= date && (best === null || v.versionNo > best.versionNo)) best = v;
  return best;
}

// ---- Limits used so far
/** Used and limit of one inclusion in the units of its kind; limit null = no limit. */
export function limitUsage(kind, used, limit) {
  if (!INCLUSION_KINDS.includes(kind)) throw new RangeError("unknown inclusion kind");
  if (!Number.isInteger(used) || used < 0) throw new RangeError("used must be a whole number from 0");
  if (limit !== null && (!Number.isInteger(limit) || limit < 0)) throw new RangeError("limit must be null or a whole number from 0");
  const remaining = limit === null ? null : Math.max(0, limit - used);
  return { unit: INCLUSION_UNITS[kind], used, limit, remaining, exhausted: limit !== null && used >= limit };
}

/** Plain words for a limit: "3 of 5", "2 of 4 days", "Rs 12,000 of Rs 20,000"; formatPaise is passed in so this file stays free of display code. */
export function limitUsageText(kind, used, limit, formatPaise) {
  const unit = INCLUSION_UNITS[kind];
  const f = (n) => (unit === "PAISE" ? formatPaise(n) : String(n));
  const suffix = unit === "DAYS" ? " days" : "";
  return limit === null ? `${f(used)} used, no limit` : `${f(used)} of ${f(limit)}${suffix}`;
}

// ---- The bill with a package
/**
 * Net charges with a package: package price + charges - reversals - medicine-return credits - covered by the package.
 * Every argument is a non-negative integer paise (the reversals, credits and covered amounts as positive numbers).
 * Throws when the package covers more than the charges net of reversals and credits (the database function never does).
 */
export function packageNetChargesPaise({ packagePricePaise = 0, chargesPaise, reversalsPaise = 0, creditsPaise = 0, coveredPaise = 0 }) {
  for (const n of [packagePricePaise, chargesPaise, reversalsPaise, creditsPaise, coveredPaise]) {
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError("amounts are whole paise from 0");
  }
  if (coveredPaise > chargesPaise - reversalsPaise - creditsPaise) throw new RangeError("the package cannot cover more than the net charges");
  return packagePricePaise + chargesPaise - reversalsPaise - creditsPaise - coveredPaise;
}
/** The one bill line kind and category the package price is billed as. */
export const PACKAGE_LINE_KIND = "PACKAGE";
export const PACKAGE_LINE_CATEGORY = "PACKAGE";

/** What `ip_bill_is_current` compares of the package state: equal means the bill still stands. */
export function packageStateKey(pkg) {
  return pkg ? `${pkg.admissionPackageId}:${pkg.packageVersionId}` : "none";
}

// ---- Reference coverage (the SQL function is the truth)
const rank = (bedClass) => BED_CLASSES.indexOf(bedClass);
/**
 * charges: [{ id, serviceDate, createdAt, serviceCode, category, isBedDay, bedClass, isMedicine, quantity, netPaise }]
 * inclusions: [{ id, kind, serviceCode?, category?, limit: number | null }]; bedClass: the package's class (bed days in it or lower are covered).
 * Charges are taken in order (serviceDate, createdAt, id); a charge with netPaise 0 (fully reversed) uses nothing. Each charge goes to the first
 * inclusion in INCLUSION_MATCH_ORDER that matches it and still has room: SERVICE and BED_DAYS cover whole charges (a charge that does not fit
 * entirely is not covered), MEDICINES and CATEGORY cover up to the amount left, so a charge can be partly covered.
 * Returns { covered: { [chargeId]: paise }, used: { [inclusionId]: number }, coveredPaise }.
 */
export function allocateCoverage(charges, inclusions, bedClass) {
  const ordered = [...charges].sort((a, b) => (a.serviceDate < b.serviceDate ? -1 : a.serviceDate > b.serviceDate ? 1 : a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const used = Object.fromEntries(inclusions.map((i) => [i.id, 0]));
  const byKind = INCLUSION_MATCH_ORDER.map((k) => inclusions.filter((i) => i.kind === k));
  const covered = {};
  let total = 0;
  for (const c of ordered) {
    if (c.netPaise <= 0) continue;
    for (const group of byKind) {
      let done = false;
      for (const inc of group) {
        const matches =
          inc.kind === "SERVICE" ? inc.serviceCode === c.serviceCode
          : inc.kind === "BED_DAYS" ? c.isBedDay === true && rank(c.bedClass) !== -1 && rank(c.bedClass) <= rank(bedClass)
          : inc.kind === "MEDICINES" ? c.isMedicine === true
          : inc.category === c.category;
        if (!matches) continue;
        const room = inc.limit === null ? Infinity : inc.limit - used[inc.id];
        if (room <= 0) continue;
        if (inc.kind === "SERVICE" || inc.kind === "BED_DAYS") {
          if (c.quantity > room) continue;
          used[inc.id] += c.quantity;
          covered[c.id] = c.netPaise;
        } else {
          const part = Math.min(c.netPaise, room);
          used[inc.id] += part;
          covered[c.id] = part;
        }
        total += covered[c.id];
        done = true;
        break;
      }
      if (done) break;
    }
  }
  return { covered, used, coveredPaise: total };
}

/** A paise value that may be used as a package price or an amount cap. */
export const packageAmountValid = (n) => isPaise(n);
