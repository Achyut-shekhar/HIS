// Catalogue changes, maker side (spec sections 3.8 and 4.6): check proposed
// lines, and submit them as a change waiting for a second person's approval.
// A catalogue change creates, renames, re-categorises or deactivates
// services, and creates or deactivates panels; it moves no price.
//
// checkCatalogueLines is set-based: one query each for the service codes, the
// list codes, the departments, the prices in force, and the pending lines.
// Per line, in this order, the first failure is the line's error:
//   1-5. planCatalogueLine (catalogue-change.policy.js): code_taken;
//        unknown_service / unknown_price_list, service_inactive /
//        price_list_inactive, cash_list; unknown_department;
//        doctor_prices_exist, no_change (an error in form mode, a skipped row
//        in import mode); prices_in_force { count }
//   6.   duplicate_line: the same target twice in this request (every occurrence)
//   7.   change_pending: a PENDING catalogue change has a line for the target
//
// Submitting (proposeCatalogueChange) claims the Idempotency-Key, takes the
// billing.tariff lock (the one lock of both billing kinds, so the pending
// rule is exact for every API writer and a deactivation never interleaves
// with a price approval), checks again, writes the change and its lines with
// their basis versions, and asks for approval. Lock order: the key, then
// billing.tariff; both waits end after lock_timeout 3 s with 503 try_again.
//
// Logged by the routes: ids and counts only, never codes, names or the note.
import { PROBLEM } from "@his/shared/problems";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { BILLING_LIMITS } from "../../billing.limits.js";
import { BILLING_LOCK, BILLING_LOCK_TIMEOUT } from "../tariff-changes/tariff-changes.service.js";
import {
  afterState,
  CATALOGUE_CODE,
  cataloguePreview,
  isCreateOp,
  isServiceOp,
  listState,
  OP,
  planCatalogueLine,
  serviceState,
  summariseCatalogueChange,
  targetOf,
} from "./catalogue-change.policy.js";
import * as repo from "./catalogue-changes.repo.js";

/** The approval kind and the Idempotency-Key scope of the form. */
export const CATALOGUE_CHANGE_KIND = repo.KIND;
export const CATALOGUE_CHANGE_SCOPE = "billing.catalogue_change";

// The field each code points at, and its message (service, price list). Messages never repeat a typed value.
const LINE_ERROR = Object.freeze({
  [CATALOGUE_CODE.CODE_TAKEN]: ["code", "A service already has this code (codes are never reused)", "A price list already has this code (codes are never reused)"],
  [CATALOGUE_CODE.UNKNOWN_SERVICE]: ["code", "No service has this code"],
  [CATALOGUE_CODE.UNKNOWN_PRICE_LIST]: ["code", null, "No price list has this code"],
  [CATALOGUE_CODE.SERVICE_INACTIVE]: ["code", "This service is already deactivated"],
  [CATALOGUE_CODE.PRICE_LIST_INACTIVE]: ["code", null, "This price list is already deactivated"],
  [CATALOGUE_CODE.CASH_LIST]: ["code", null, "The cash price list is never deactivated"],
  [CATALOGUE_CODE.UNKNOWN_DEPARTMENT]: ["departmentCode", "No active department has this code"],
  [CATALOGUE_CODE.DOCTOR_PRICES_EXIST]: [
    "doctorPricing",
    "End this service's doctor-specific prices first (a tariff change with END lines), then turn doctor pricing off",
  ],
  [CATALOGUE_CODE.NO_CHANGE]: ["op", "This line changes nothing: every value is already the service's"],
  [CATALOGUE_CODE.PRICES_IN_FORCE]: ["op", "End its prices first (a tariff change with END lines), then deactivate", "End its prices first (a tariff change with END lines), then deactivate"],
  [CATALOGUE_CODE.DUPLICATE_LINE]: ["code", "This service appears more than once in this change", "This price list appears more than once in this change"],
  [CATALOGUE_CODE.CHANGE_PENDING]: [
    "code",
    "Another catalogue change to this service is waiting for approval",
    "Another catalogue change to this price list is waiting for approval",
  ],
});

/** A LineError { line, row, field, code, message, approvalRequestId?, count? } for `input`. */
function lineError(input, line, code, extra = {}) {
  const [field, serviceMessage, listMessage] = LINE_ERROR[code];
  const message = isServiceOp(input.op) ? serviceMessage : (listMessage ?? serviceMessage);
  const out = { line, row: input.row ?? null, field, code, message };
  if (extra.approvalRequestId) out.approvalRequestId = extra.approvalRequestId;
  if (extra.count !== undefined) out.count = extra.count;
  return out;
}

const unique = (xs) => [...new Set(xs)];

/** Counts of prices in force by target: { services: Map<id, { count, doctorCount }>, lists: Map<id, count> }. */
async function priceCounts(db, { serviceIds, priceListIds, today }) {
  const services = new Map();
  const lists = new Map();
  for (const r of await repo.pricesInForce(db, { serviceIds: unique(serviceIds), priceListIds: unique(priceListIds), today })) {
    if (r.kind === "SERVICE") services.set(r.id, { count: r.count, doctorCount: r.doctorCount });
    else lists.set(r.id, r.count);
  }
  return { services, lists };
}

/** What planCatalogueLine needs of the prices of `current` for line `op`. */
function pricesOf(op, current, counts) {
  if (!current) return { pricesInForce: 0, doctorPricesInForce: 0 };
  if (isServiceOp(op)) {
    const c = counts.services.get(current.id);
    return { pricesInForce: c?.count ?? 0, doctorPricesInForce: c?.doctorCount ?? 0 };
  }
  return { pricesInForce: counts.lists.get(current.id) ?? 0, doctorPricesInForce: 0 };
}

/**
 * Checks proposed lines against the catalogue, the departments, the prices
 * in force and the pending changes. `inputs`: parsed catalogueLineInput
 * objects ({ op, code, ... }, codes upper case; `row` for CSV rows). `today`
 * is the app clock's hospital date; `mode` is "form" or "import".
 * Returns { lines, errors, skipped }: each line ready to store with its basis
 * version, and its CataloguePreview; LineErrors; and rows skipped as
 * unchanged (import mode only). Reads only, so the result is advisory
 * without the lock.
 */
export async function checkCatalogueLines(tx, { inputs, today, mode = "form" }) {
  if (mode !== "form" && mode !== "import") throw new TypeError("checkCatalogueLines: mode is form or import");
  const serviceCodes = unique(inputs.filter((i) => isServiceOp(i.op)).map((i) => i.code));
  const listCodes = unique(inputs.filter((i) => !isServiceOp(i.op)).map((i) => i.code));
  const departmentCodes = unique(inputs.map((i) => i.departmentCode).filter((c) => c !== null && c !== undefined));

  const services = new Map((await repo.servicesByCode(tx, serviceCodes)).map((s) => [s.code, s]));
  const lists = new Map((await repo.priceListsByCode(tx, listCodes)).map((p) => [p.code, p]));
  const departments = new Map((await repo.departmentsByCode(tx, departmentCodes)).map((d) => [d.code, d]));
  const currentOf = (input) => (isServiceOp(input.op) ? services.get(input.code) : lists.get(input.code)) ?? null;
  const counts = await priceCounts(tx, {
    serviceIds: inputs.filter((i) => i.op === OP.SERVICE_DEACTIVATE || i.op === OP.SERVICE_UPDATE).flatMap((i) => services.get(i.code)?.id ?? []),
    priceListIds: inputs.filter((i) => i.op === OP.PRICE_LIST_DEACTIVATE).flatMap((i) => lists.get(i.code)?.id ?? []),
    today,
  });
  const pending = new Map();
  for (const p of await repo.pendingTargets(tx, { serviceCodes, priceListCodes: listCodes })) {
    const target = `${p.kind}:${p.code}`;
    if (!pending.has(target)) pending.set(target, p.approvalRequestId);
  }
  const occurrences = new Map();
  for (const i of inputs) {
    const target = targetOf(i.op, i.code);
    occurrences.set(target, (occurrences.get(target) ?? 0) + 1);
  }

  const lines = [];
  const errors = [];
  const skipped = [];
  for (const [i, input] of inputs.entries()) {
    const line = i + 1;
    const row = input.row ?? null;
    const current = currentOf(input);
    const plan = planCatalogueLine({
      input,
      current,
      department: input.departmentCode ? (departments.get(input.departmentCode) ?? null) : null,
      ...pricesOf(input.op, current, counts),
    });
    const target = targetOf(input.op, input.code);
    if (!plan.ok) {
      if (plan.code === CATALOGUE_CODE.NO_CHANGE && mode === "import") skipped.push({ row, reason: "unchanged" });
      else errors.push(lineError(input, line, plan.code, { count: plan.count }));
    } else if (occurrences.get(target) > 1) {
      errors.push(lineError(input, line, CATALOGUE_CODE.DUPLICATE_LINE));
    } else if (pending.has(target)) {
      errors.push(lineError(input, line, CATALOGUE_CODE.CHANGE_PENDING, { approvalRequestId: pending.get(target) }));
    } else {
      lines.push({ line, row, store: plan.store, preview: cataloguePreview({ line, row, op: input.op, code: input.code, before: plan.before, after: plan.after }) });
    }
  }
  return { lines, errors, skipped };
}

/**
 * Writes a checked change: the header, its lines with their basis versions,
 * and its approval request. Inside the caller's withTx, holding BILLING_LOCK
 * (the demo seed calls this inside its own transaction). Any line error is
 * 422 catalogue_lines_invalid { errors } and nothing is written.
 * Returns { catalogueChangeId, approvalRequestId, lineCount }.
 */
export async function createCatalogueChange(tx, { approvals, note = null, inputs, today }) {
  const { lines, errors } = await checkCatalogueLines(tx, { inputs, today, mode: "form" });
  if (errors.length > 0) throw new HttpProblem(422, PROBLEM.CATALOGUE_LINES_INVALID, "Some lines need attention", { errors });
  const change = await repo.insertChange(tx, { note, source: "FORM", lineCount: lines.length });
  await repo.insertLines(
    tx,
    change.id,
    lines.map((l, i) => ({ lineNo: i + 1, sourceRow: l.row, ...l.store })),
  );
  const summary = summariseCatalogueChange({ lines: lines.map((l) => l.store), source: "FORM" });
  const { id } = await approvals.requestApproval(tx, { kind: CATALOGUE_CHANGE_KIND, subjectId: change.id, summary });
  return { catalogueChangeId: change.id, approvalRequestId: id, lineCount: lines.length };
}

/**
 * POST /billing/catalogue-changes: the change once per Idempotency-Key.
 * `body` is a parsed catalogueChangeRequest. Returns { status, resourceId
 * (the approval request), catalogueChangeId, replayed, lineCount, approvalRequest }.
 */
export async function proposeCatalogueChange({ prisma, ctx, idem, approvals, actor, body, today }) {
  const out = await withTx(
    prisma,
    ctx,
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${BILLING_LOCK_TIMEOUT}, true)`;
      return idempotent(tx, idem, async () => {
        await lockByName(tx, BILLING_LOCK);
        const created = await createCatalogueChange(tx, { approvals, note: body.note, inputs: body.lines, today });
        return { status: 201, resourceId: created.approvalRequestId, catalogueChangeId: created.catalogueChangeId, lineCount: created.lineCount };
      });
    },
    { timeoutMs: BILLING_LIMITS.bulkTxTimeoutMs },
  );
  const catalogueChangeId = out.replayed ? await repo.changeOfRequest(prisma, out.resourceId) : out.catalogueChangeId;
  if (!catalogueChangeId) throw new Error("proposeCatalogueChange: the change of a recorded request cannot be read back"); // never deleted: a bug
  const approvalRequest = await approvals.getSummary(prisma, actor, out.resourceId, { today });
  return { status: out.status, resourceId: out.resourceId, catalogueChangeId, replayed: out.replayed, lineCount: out.lineCount ?? null, approvalRequest };
}

/** POST /billing/catalogue-changes/check: the lines' previews and errors (advisory: no lock, nothing written). */
export async function previewCatalogueChange({ prisma, ctx, body, today }) {
  const { lines, errors } = await withTx(prisma, ctx, (tx) => checkCatalogueLines(tx, { inputs: body.lines, today, mode: "form" }));
  return {
    ok: errors.length === 0,
    lines: lines.map((l) => l.preview),
    errors,
    counts: { lines: body.lines.length, errors: errors.length },
  };
}

// ---- Approval time (the kind's apply and describe share these)

/** A stored line (repo.linesOfChange) as the input planCatalogueLine reads, and its department. */
function storedInput(l) {
  return {
    input: {
      op: l.op,
      code: l.code,
      name: l.name ?? null,
      category: l.category ?? null,
      departmentCode: l.departmentId ? l.departmentCode : null,
      doctorPricing: l.doctorPricing ?? null,
      payerType: l.payerType ?? null,
      fallbackToCash: l.fallbackToCash ?? null,
    },
    department: l.departmentId ? { id: l.departmentId, code: l.departmentCode, name: l.departmentName, active: l.departmentActive } : null,
  };
}

/**
 * The current row of every line's target, by line number. CREATE targets are
 * read by code; UPDATE and DEACTIVATE targets by id, locked FOR UPDATE when
 * `lock` (the apply handler).
 */
async function currentRows(db, lines, { lock }) {
  const serviceIds = unique(lines.filter((l) => l.serviceId).map((l) => l.serviceId));
  const listIds = unique(lines.filter((l) => l.priceListId).map((l) => l.priceListId));
  const servicesById = new Map((await repo.servicesById(db, serviceIds, { lock })).map((s) => [s.id, s]));
  const listsById = new Map((await repo.priceListsById(db, listIds, { lock })).map((p) => [p.id, p]));
  const codesOf = (op) => unique(lines.filter((l) => l.op === op).map((l) => l.code));
  const servicesByCode = new Map((await repo.servicesByCode(db, codesOf(OP.SERVICE_CREATE))).map((s) => [s.code, s]));
  const listsByCode = new Map((await repo.priceListsByCode(db, codesOf(OP.PRICE_LIST_CREATE))).map((p) => [p.code, p]));
  const out = new Map();
  for (const l of lines) {
    let row;
    if (l.op === OP.SERVICE_CREATE) row = servicesByCode.get(l.code);
    else if (l.op === OP.PRICE_LIST_CREATE) row = listsByCode.get(l.code);
    else if (isServiceOp(l.op)) row = servicesById.get(l.serviceId);
    else row = listsById.get(l.priceListId);
    // An UPDATE or DEACTIVATE target is a foreign key: it always exists.
    if (!row && !isCreateOp(l.op)) throw new Error("billing.catalogue_change: a line's target cannot be read"); // never deleted: a bug
    out.set(l.lineNo, row ?? null);
  }
  return { rows: out, serviceIds, listIds };
}

/**
 * Re-checks a stored change's lines against the catalogue as it is now (spec
 * section 3.8, apply step 2): steps 1 to 5, and each target's version still
 * the basis the maker saw (changed_since_proposed). Returns
 * - stale: [{ line, code }] for every line that would be refused now;
 * - plans: [{ line, plan }] for the others;
 * - previews: a CataloguePreview per line whose `before` is the current row.
 * With `lock`, the UPDATE and DEACTIVATE targets are locked FOR UPDATE first.
 */
export async function recheckCatalogueChange(db, { lines, today, lock = false }) {
  const { rows, serviceIds, listIds } = await currentRows(db, lines, { lock });
  const counts = await priceCounts(db, { serviceIds, priceListIds: listIds, today });
  const stale = [];
  const plans = [];
  const previews = [];
  for (const l of lines) {
    const current = rows.get(l.lineNo);
    const { input, department } = storedInput(l);
    const plan = planCatalogueLine({ input, current, department, basisVersion: l.basisVersion ?? null, ...pricesOf(l.op, current, counts) });
    if (plan.ok) plans.push({ line: l, plan });
    else stale.push({ line: l.lineNo, code: plan.code });
    // The preview: the stored line's values over the target as it is now.
    const before = isCreateOp(l.op) ? null : isServiceOp(l.op) ? serviceState(current) : listState(current);
    const after = afterState(input, { current, department });
    previews.push(cataloguePreview({ line: l.lineNo, row: l.sourceRow ?? null, op: l.op, code: l.code, before, after }));
  }
  return { stale, plans, previews };
}
