// Catalogue changes, the pure rules (spec section 3.8): one line's checks that
// need no database (planCatalogueLine), the preview the maker and the approver
// see (before, after, the fields that change, and flags), and the request's
// summary (summariseCatalogueChange).
//
// planCatalogueLine runs steps 1 to 5 of section 3.8 on one line, from what
// the service has read: the target's current row (found by code), the named
// department, and the target's prices in force. The first failure is the
// line's code:
//   1. CREATE ops: code_taken when a service (SERVICE_CREATE) or a price list
//      (PRICE_LIST_CREATE) has the code, active or not: codes are never reused.
//   2. Other ops: unknown_service / unknown_price_list; service_inactive /
//      price_list_inactive when already deactivated; cash_list for CASH.
//      At approval (basisVersion given): changed_since_proposed when the
//      target's version is no longer the one the maker saw.
//   3. SERVICE_CREATE and SERVICE_UPDATE: unknown_department when the named
//      department does not exist or is not active.
//   4. SERVICE_UPDATE: doctor_prices_exist when doctor pricing goes from on
//      to off while a current or future doctor-specific price exists;
//      no_change when every value equals the current row.
//   5. Deactivations: prices_in_force { count } while the target has a
//      current or future price (a non-void row that is open or ends after
//      today), in any list for a service, for any service for a panel.
// Steps 6 (duplicate_line) and 7 (change_pending) span lines and requests,
// so the service runs them.
import { CATALOGUE_OPS } from "@his/shared/contracts/billing";

/** Line codes of catalogue changes (LineError codes at proposal, catalogue_change_stale codes at approval). */
export const CATALOGUE_CODE = Object.freeze({
  CODE_TAKEN: "code_taken",
  UNKNOWN_SERVICE: "unknown_service",
  UNKNOWN_PRICE_LIST: "unknown_price_list",
  SERVICE_INACTIVE: "service_inactive",
  PRICE_LIST_INACTIVE: "price_list_inactive",
  CASH_LIST: "cash_list",
  CHANGED_SINCE_PROPOSED: "changed_since_proposed",
  UNKNOWN_DEPARTMENT: "unknown_department",
  DOCTOR_PRICES_EXIST: "doctor_prices_exist",
  NO_CHANGE: "no_change",
  PRICES_IN_FORCE: "prices_in_force",
  DUPLICATE_LINE: "duplicate_line",
  CHANGE_PENDING: "change_pending",
});

/** Flags shown to the approver (never a block). */
export const CATALOGUE_FLAG = Object.freeze({
  DOCTOR_PRICING_ON: "doctor_pricing_on",
  DOCTOR_PRICING_OFF: "doctor_pricing_off",
  FALLBACK_TO_CASH: "fallback_to_cash", // a panel created with fallback: its patients pay cash prices where it has none
});

export const OP = Object.freeze(Object.fromEntries(CATALOGUE_OPS.map((op) => [op, op])));
const SERVICE_OPS = new Set([OP.SERVICE_CREATE, OP.SERVICE_UPDATE, OP.SERVICE_DEACTIVATE]);
const CREATE_OPS = new Set([OP.SERVICE_CREATE, OP.PRICE_LIST_CREATE]);
const DEACTIVATE_OPS = new Set([OP.SERVICE_DEACTIVATE, OP.PRICE_LIST_DEACTIVATE]);

/** Whether `op` acts on a service (else on a price list). */
export const isServiceOp = (op) => SERVICE_OPS.has(op);
export const isCreateOp = (op) => CREATE_OPS.has(op);
export const isDeactivateOp = (op) => DEACTIVATE_OPS.has(op);

/** The target a line acts on, for the duplicate and pending rules: "SERVICE:<code>" or "PRICE_LIST:<code>". */
export function targetOf(op, code) {
  return `${isServiceOp(op) ? "SERVICE" : "PRICE_LIST"}:${code}`;
}

/** A department { id, code, name } (or null) from a row's departmentId/departmentCode/departmentName. */
const departmentOf = (row) => (row.departmentId ? { id: row.departmentId, code: row.departmentCode, name: row.departmentName } : null);

/** A service state { name, category, department, doctorPricing, active } from a service row. */
export function serviceState(row) {
  return { name: row.name, category: row.category, department: departmentOf(row), doctorPricing: row.doctorPricing, active: row.active };
}

/** A price list state { name, payerType, fallbackToCash, active } from a price list row. */
export function listState(row) {
  return { name: row.name, payerType: row.payerType, fallbackToCash: row.fallbackToCash, active: row.active };
}

function sameValue(a, b) {
  if (a === null || b === null) return a === b;
  return typeof a === "object" ? a.id === b.id : a === b;
}

/** The fields of `after` whose value differs from `before` (every field when before is null). Departments compare by id. */
export function changedFields(before, after) {
  return Object.keys(after).filter((k) => before === null || !sameValue(before[k] ?? null, after[k] ?? null));
}

/** The approver's flags for a line from its before and after states. */
export function catalogueFlags(op, before, after) {
  const flags = [];
  if (isServiceOp(op)) {
    if (after.doctorPricing === true && before?.doctorPricing !== true) flags.push(CATALOGUE_FLAG.DOCTOR_PRICING_ON);
    if (after.doctorPricing === false && before?.doctorPricing === true) flags.push(CATALOGUE_FLAG.DOCTOR_PRICING_OFF);
  } else if (op === OP.PRICE_LIST_CREATE && after.fallbackToCash === true) {
    flags.push(CATALOGUE_FLAG.FALLBACK_TO_CASH);
  }
  return flags;
}

/**
 * The state a line leaves its target in. `input` is the line ({ op, name,
 * category, doctorPricing, payerType, fallbackToCash }); `current` the
 * target's row (deactivations keep every value but active); `department` the
 * named department ({ id, code, name }) or null.
 */
export function afterState(input, { current = null, department = null } = {}) {
  switch (input.op) {
    case OP.SERVICE_CREATE:
    case OP.SERVICE_UPDATE:
      return {
        name: input.name,
        category: input.category,
        department: department ? { id: department.id, code: department.code, name: department.name } : null,
        doctorPricing: input.doctorPricing,
        active: true,
      };
    case OP.SERVICE_DEACTIVATE:
      return { ...serviceState(current), active: false };
    case OP.PRICE_LIST_CREATE:
      return { name: input.name, payerType: input.payerType, fallbackToCash: input.fallbackToCash, active: true };
    case OP.PRICE_LIST_DEACTIVATE:
      return { ...listState(current), active: false };
    default:
      throw new TypeError("afterState: an unknown catalogue op");
  }
}

/** A CataloguePreview { line, row, op, code, before, after, changed, flags }. `before` is null for a CREATE. */
export function cataloguePreview({ line, row = null, op, code, before, after }) {
  return { line, row, op, code, before, after, changed: changedFields(before, after), flags: catalogueFlags(op, before, after) };
}

const refuse = (code, extra = {}) => ({ ok: false, code, ...extra });
const count = (n, name) => {
  if (!Number.isSafeInteger(n) || n < 0) throw new TypeError(`planCatalogueLine: ${name} is a count`);
  return n;
};

/**
 * Plans one line (spec section 3.8, steps 1 to 5). Arguments:
 * - input: { op, code, name?, category?, departmentCode?, doctorPricing?,
 *   payerType?, fallbackToCash? } (codes already upper case);
 * - current: the target's row found by code, or null. A service row is
 *   { id, code, name, category, departmentId, departmentCode, departmentName,
 *   doctorPricing, active, version }; a list row { id, code, name, payerType,
 *   fallbackToCash, active, version };
 * - department: the department named by input.departmentCode, { id, code,
 *   name, active }, or null when there is none (or none is named);
 * - pricesInForce: the target's current and future prices (deactivations);
 * - doctorPricesInForce: the service's current and future doctor-specific
 *   prices (SERVICE_UPDATE);
 * - basisVersion: null at proposal (the current version becomes the basis);
 *   at approval, the stored basis_version, which must still be the target's.
 * Returns { ok: true, store, before, after, changed, flags }, where store is
 * the catalogue_change_line to write ({ op, code, serviceId, priceListId,
 * basisVersion, name, category, departmentId, doctorPricing, payerType,
 * fallbackToCash }); or { ok: false, code, count? }.
 */
export function planCatalogueLine({ input, current = null, department = null, pricesInForce = 0, doctorPricesInForce = 0, basisVersion = null }) {
  const { op, code } = input ?? {};
  if (!CATALOGUE_OPS.includes(op)) throw new TypeError("planCatalogueLine: an unknown catalogue op");
  count(pricesInForce, "pricesInForce");
  count(doctorPricesInForce, "doctorPricesInForce");
  const service = isServiceOp(op);

  // 1 and 2: the target.
  if (isCreateOp(op)) {
    if (current) return refuse(CATALOGUE_CODE.CODE_TAKEN);
  } else {
    if (!current) return refuse(service ? CATALOGUE_CODE.UNKNOWN_SERVICE : CATALOGUE_CODE.UNKNOWN_PRICE_LIST);
    if (!current.active) return refuse(service ? CATALOGUE_CODE.SERVICE_INACTIVE : CATALOGUE_CODE.PRICE_LIST_INACTIVE);
    if (op === OP.PRICE_LIST_DEACTIVATE && current.payerType === "CASH") return refuse(CATALOGUE_CODE.CASH_LIST);
    if (basisVersion !== null && current.version !== basisVersion) return refuse(CATALOGUE_CODE.CHANGED_SINCE_PROPOSED);
  }

  // 3: the department.
  const namesDepartment = (op === OP.SERVICE_CREATE || op === OP.SERVICE_UPDATE) && input.departmentCode !== null && input.departmentCode !== undefined;
  if (namesDepartment && (!department || department.active !== true || department.code !== input.departmentCode)) {
    return refuse(CATALOGUE_CODE.UNKNOWN_DEPARTMENT);
  }
  const dept = namesDepartment ? department : null;
  const before = isCreateOp(op) ? null : service ? serviceState(current) : listState(current);
  const after = afterState(input, { current, department: dept });
  const changed = changedFields(before, after);

  // 4: an update.
  if (op === OP.SERVICE_UPDATE) {
    if (current.doctorPricing && !input.doctorPricing && doctorPricesInForce > 0) return refuse(CATALOGUE_CODE.DOCTOR_PRICES_EXIST);
    if (changed.length === 0) return refuse(CATALOGUE_CODE.NO_CHANGE);
  }

  // 5: a deactivation.
  if (isDeactivateOp(op) && pricesInForce > 0) return refuse(CATALOGUE_CODE.PRICES_IN_FORCE, { count: pricesInForce });

  const isCreate = isCreateOp(op);
  const takesServiceValues = op === OP.SERVICE_CREATE || op === OP.SERVICE_UPDATE;
  const store = {
    op,
    code,
    serviceId: service && !isCreate ? current.id : null,
    priceListId: !service && !isCreate ? current.id : null,
    basisVersion: isCreate ? null : current.version,
    name: takesServiceValues || op === OP.PRICE_LIST_CREATE ? input.name : null,
    category: takesServiceValues ? input.category : null,
    departmentId: takesServiceValues ? (dept?.id ?? null) : null,
    doctorPricing: takesServiceValues ? input.doctorPricing : null,
    payerType: op === OP.PRICE_LIST_CREATE ? input.payerType : null,
    fallbackToCash: op === OP.PRICE_LIST_CREATE ? input.fallbackToCash : null,
  };
  return { ok: true, store, before, after, changed, flags: catalogueFlags(op, before, after) };
}

/** The longest summary approval_request accepts. */
export const MAX_SUMMARY = 200;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
function group(n, word, parts) {
  if (n === 0) return null;
  const shown = parts.filter(([k]) => k > 0);
  const detail = shown.length === 1 ? shown[0][1] : shown.map(([k, w]) => `${k} ${w}`).join(", ");
  return `${plural(n, word)} (${detail})`;
}

/**
 * The approval request's summary, from counts only (never the note, a code
 * or a name), at most 200 characters:
 * "Catalogue: 12 services (10 new, 1 changed, 1 deactivated), 1 panel (new); csv".
 * `lines` are [{ op }].
 */
export function summariseCatalogueChange({ lines, source }) {
  const n = Object.fromEntries(CATALOGUE_OPS.map((op) => [op, 0]));
  for (const l of lines) {
    if (!Object.hasOwn(n, l.op)) throw new TypeError("summariseCatalogueChange: an unknown catalogue op");
    n[l.op] += 1;
  }
  const services = group(n.SERVICE_CREATE + n.SERVICE_UPDATE + n.SERVICE_DEACTIVATE, "service", [
    [n.SERVICE_CREATE, "new"],
    [n.SERVICE_UPDATE, "changed"],
    [n.SERVICE_DEACTIVATE, "deactivated"],
  ]);
  const panels = group(n.PRICE_LIST_CREATE + n.PRICE_LIST_DEACTIVATE, "panel", [
    [n.PRICE_LIST_CREATE, "new"],
    [n.PRICE_LIST_DEACTIVATE, "deactivated"],
  ]);
  const parts = [services, panels].filter(Boolean);
  if (parts.length === 0) throw new RangeError("summariseCatalogueChange: a change has at least one line");
  const text = `Catalogue: ${parts.join(", ")}; ${String(source).toLowerCase()}`;
  if (text.length > MAX_SUMMARY) throw new RangeError("summariseCatalogueChange: the summary is too long"); // counts of at most 1,000 cannot make it so: a bug
  return text;
}
