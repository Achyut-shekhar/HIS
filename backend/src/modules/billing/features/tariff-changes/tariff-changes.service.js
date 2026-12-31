// Tariff changes, maker side (spec sections 3.3 and 4.3): check proposed lines,
// and submit them as a change waiting for a second person's approval.
//
// checkTariffLines is set-based: one query each for the list codes, the
// service codes (and pending creations of unknown ones), the doctors, every
// row of every key, and the pending lines. Per line, in this order, the first
// failure is the line's error:
//   1. unknown_price_list / unknown_service (service_pending when a PENDING
//      catalogue change creates it) / unknown_doctor
//   2. SET only: price_list_inactive, service_inactive (END may end any price)
//   3. SET with a doctor: doctor_not_eligible { reason } (END needs none)
//   4. doctor_price_not_allowed: a doctor on a service without doctor_pricing
//   5. duplicate_line: the same key twice in this request (every occurrence)
//   6. change_pending: a PENDING change effective today or later has this key
//   7. the planner's codes (no_change is an error in form mode, a skipped
//      row in import mode, so an exported file can be re-imported)
//
// Submitting (proposeTariffChange) claims the Idempotency-Key, takes the
// billing.tariff lock (so the pending rule is exact for every API writer),
// checks again, writes the change and its lines with their basis, and asks
// for approval. Lock order: the key, then billing.tariff; both waits end
// after lock_timeout 3 s with 503 try_again.
//
// Logged by the routes: ids and counts only, never amounts, codes or the note.
import { PROBLEM } from "@his/shared/problems";
import { doctorProblem, loadDoctorFacts, toDoctor } from "#modules/hr/index.js";
import { lockByName } from "#platform/db/locks.js";
import { fromDbPaise } from "#platform/db/money.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { BILLING_LIMITS } from "../../billing.limits.js";
import { keyOf } from "../../internal/keys.js";
import { toLinePreview } from "../../internal/tariff-view.js";
import { latestRow, lineFlags, PLAN_CODE, planLine, summariseChange } from "./tariff-change.policy.js";
import * as repo from "./tariff-changes.repo.js";

/** The approval kind, the Idempotency-Key scope of the form, and the lock every billing proposal and decision takes. */
export const TARIFF_CHANGE_KIND = repo.KIND;
export const TARIFF_CHANGE_SCOPE = "billing.tariff_change";
export const BILLING_LOCK = "billing.tariff";
export const BILLING_LOCK_TIMEOUT = "3s";

/** Line codes besides the planner's (PLAN_CODE). */
export const LINE_CODE = Object.freeze({
  UNKNOWN_PRICE_LIST: "unknown_price_list",
  UNKNOWN_SERVICE: "unknown_service",
  SERVICE_PENDING: "service_pending",
  UNKNOWN_DOCTOR: "unknown_doctor",
  PRICE_LIST_INACTIVE: "price_list_inactive",
  SERVICE_INACTIVE: "service_inactive",
  DOCTOR_NOT_ELIGIBLE: "doctor_not_eligible",
  DOCTOR_PRICE_NOT_ALLOWED: "doctor_price_not_allowed",
  DUPLICATE_LINE: "duplicate_line",
  CHANGE_PENDING: "change_pending",
  CHANGED_SINCE_PROPOSED: "changed_since_proposed",
});

const REASON_MESSAGE = Object.freeze({
  STAFF_NOT_ACTIVE: "This staff member is suspended or has left, so cannot have their own price",
  NO_ACTIVE_LOGIN: "This staff member has no working login, so cannot have their own price",
  NOT_A_DOCTOR: "This staff member does not hold the doctor role, so cannot have their own price",
  NO_CURRENT_REGISTRATION: "This staff member has no current verified medical registration, so cannot have their own price",
});

// The field each code points at, and its message. Messages never repeat a typed value.
const LINE_ERROR = Object.freeze({
  [LINE_CODE.UNKNOWN_PRICE_LIST]: ["priceListCode", "No price list has this code"],
  [LINE_CODE.UNKNOWN_SERVICE]: ["serviceCode", "No service has this code"],
  [LINE_CODE.SERVICE_PENDING]: ["serviceCode", "This service is waiting for the approval of the catalogue change that creates it"],
  [LINE_CODE.UNKNOWN_DOCTOR]: ["doctorEmployeeNo", "No staff member has this employee number"],
  [LINE_CODE.PRICE_LIST_INACTIVE]: ["priceListCode", "This price list is deactivated: it takes no new prices"],
  [LINE_CODE.SERVICE_INACTIVE]: ["serviceCode", "This service is deactivated: it takes no new prices"],
  [LINE_CODE.DOCTOR_PRICE_NOT_ALLOWED]: ["doctorEmployeeNo", "This service does not take doctor-specific prices"],
  [LINE_CODE.DUPLICATE_LINE]: ["serviceCode", "This price list, service and doctor appear more than once in this change"],
  [LINE_CODE.CHANGE_PENDING]: ["serviceCode", "Another change to this price is waiting for approval"],
  [PLAN_CODE.NO_CHANGE]: ["amountPaise", "The price is already this amount on that date"],
  [PLAN_CODE.NOTHING_TO_END]: ["action", "There is no price to end on that date"],
  [PLAN_CODE.PRICE_IN_FORCE_TODAY]: ["action", "This price started today; change it from tomorrow"],
});

function lineError(input, line, code, extra = {}) {
  if (code === LINE_CODE.DOCTOR_NOT_ELIGIBLE) {
    return { line, row: input.row ?? null, field: "doctorEmployeeNo", code, message: REASON_MESSAGE[extra.reason], reason: extra.reason };
  }
  if (code === PLAN_CODE.LATER_CHANGE_EXISTS) {
    return { line, row: input.row ?? null, field: "action", code, message: `A later change to this price is already approved, from ${extra.from}` };
  }
  const [field, message] = LINE_ERROR[code];
  const out = { line, row: input.row ?? null, field, code, message };
  if (extra.approvalRequestId) out.approvalRequestId = extra.approvalRequestId;
  return out;
}

const unique = (xs) => [...new Set(xs)];
const toRow = (r) => ({ id: r.id, amountPaise: fromDbPaise(r.amountPaise), validFrom: r.validFrom, validTo: r.validTo ?? null });

/** Rows grouped by key: Map<keyOf(...), row[]> (amounts as numbers). */
function rowsByKey(rows) {
  const out = new Map();
  for (const r of rows) {
    const k = keyOf(r.priceListId, r.serviceId, r.doctorId);
    (out.get(k) ?? out.set(k, []).get(k)).push(toRow(r));
  }
  return out;
}

/**
 * Checks proposed lines against the catalogue, the staff and every row of
 * their keys. `inputs`: [{ priceListCode, serviceCode, doctorEmployeeNo,
 * action, amountPaise, row? }] (parsed: codes upper case). `today` is the app
 * clock's hospital date, `now` its instant; `mode` is "form" or "import".
 * Returns { lines, errors, skipped }: each line ready to store with its basis
 * and plan, and a LinePreview; LineErrors; and rows skipped as unchanged
 * (import mode only). Reads only, so the result is advisory without the lock.
 */
export async function checkTariffLines(tx, { effectiveFrom, inputs, today, now, mode = "form" }) {
  if (mode !== "form" && mode !== "import") throw new TypeError("checkTariffLines: mode is form or import");
  const listCodes = unique(inputs.map((i) => i.priceListCode));
  const serviceCodes = unique(inputs.map((i) => i.serviceCode));
  const employeeNos = unique(inputs.map((i) => i.doctorEmployeeNo).filter((e) => e !== null && e !== undefined));

  const lists = new Map((await repo.priceListsByCode(tx, listCodes)).map((p) => [p.code, p]));
  const services = new Map((await repo.servicesByCode(tx, serviceCodes)).map((s) => [s.code, s]));
  const unknownServices = serviceCodes.filter((c) => !services.has(c));
  const creating = new Map();
  for (const p of unknownServices.length > 0 ? await repo.pendingServiceCreates(tx, unknownServices) : []) {
    if (!creating.has(p.code)) creating.set(p.code, p.approvalRequestId);
  }
  const doctors = new Map((await loadDoctorFacts(tx, { employeeNos, now })).map((f) => [f.employeeNo, f]));

  // Step 1 for every line, so the keys (and duplicates) are known.
  const resolved = inputs.map((input, i) => {
    const line = i + 1;
    const list = lists.get(input.priceListCode);
    if (!list) return { input, line, error: lineError(input, line, LINE_CODE.UNKNOWN_PRICE_LIST) };
    const service = services.get(input.serviceCode);
    if (!service) {
      const pendingId = creating.get(input.serviceCode);
      return pendingId
        ? { input, line, error: lineError(input, line, LINE_CODE.SERVICE_PENDING, { approvalRequestId: pendingId }) }
        : { input, line, error: lineError(input, line, LINE_CODE.UNKNOWN_SERVICE) };
    }
    const hasDoctor = input.doctorEmployeeNo !== null && input.doctorEmployeeNo !== undefined;
    const doctor = hasDoctor ? doctors.get(input.doctorEmployeeNo) : null;
    if (hasDoctor && !doctor) return { input, line, error: lineError(input, line, LINE_CODE.UNKNOWN_DOCTOR) };
    return { input, line, list, service, doctor, key: keyOf(list.id, service.id, doctor?.staffId ?? null), error: null };
  });

  const keyed = resolved.filter((r) => r.key);
  const occurrences = new Map();
  for (const r of keyed) occurrences.set(r.key, (occurrences.get(r.key) ?? 0) + 1);
  const keys = keyed.map((r) => ({ priceListId: r.list.id, serviceId: r.service.id, doctorId: r.doctor?.staffId ?? null }));
  const rows = rowsByKey(await repo.rowsOfKeys(tx, keys));
  const pending = new Map();
  for (const p of await repo.pendingLinesOfKeys(tx, keys, { today })) {
    const k = keyOf(p.priceListId, p.serviceId, p.doctorId);
    if (!pending.has(k)) pending.set(k, p.approvalRequestId);
  }

  const lines = [];
  const errors = [];
  const skipped = [];
  for (const r of resolved) {
    if (r.error) {
      errors.push(r.error);
      continue;
    }
    const { input, line, list, service, doctor } = r;
    const fail = (code, extra) => errors.push(lineError(input, line, code, extra));
    const isSet = input.action === "SET";
    if (isSet && !list.active) {
      fail(LINE_CODE.PRICE_LIST_INACTIVE);
      continue;
    }
    if (isSet && !service.active) {
      fail(LINE_CODE.SERVICE_INACTIVE);
      continue;
    }
    if (isSet && doctor) {
      const reason = doctorProblem(doctor, now);
      if (reason) {
        fail(LINE_CODE.DOCTOR_NOT_ELIGIBLE, { reason });
        continue;
      }
    }
    if (doctor && !service.doctorPricing) {
      fail(LINE_CODE.DOCTOR_PRICE_NOT_ALLOWED);
      continue;
    }
    if (occurrences.get(r.key) > 1) {
      fail(LINE_CODE.DUPLICATE_LINE);
      continue;
    }
    if (pending.has(r.key)) {
      fail(LINE_CODE.CHANGE_PENDING, { approvalRequestId: pending.get(r.key) });
      continue;
    }
    const plan = planLine({ rows: rows.get(r.key) ?? [], action: input.action, amountPaise: input.amountPaise ?? null, effectiveFrom, today });
    if (!plan.ok) {
      if (plan.code === PLAN_CODE.NO_CHANGE && mode === "import") skipped.push({ row: input.row ?? null, reason: "unchanged" });
      else fail(plan.code, { from: plan.from });
      continue;
    }
    const doctorView = toDoctor(doctor);
    lines.push({
      line,
      row: input.row ?? null,
      priceList: list,
      service,
      doctor: doctorView,
      action: input.action,
      amountPaise: isSet ? input.amountPaise : null,
      basisTariffId: plan.basisTariffId,
      basisAmountPaise: plan.basisAmountPaise,
      plan,
      preview: toLinePreview({
        line,
        row: input.row ?? null,
        priceList: list,
        service,
        doctor: doctorView,
        action: input.action,
        amountPaise: isSet ? input.amountPaise : null,
        oldAmountPaise: plan.basisAmountPaise,
        flags: plan.flags,
      }),
    });
  }
  return { lines, errors, skipped };
}

/**
 * Writes a checked change: the header, its lines with their basis, and its
 * approval request. Inside the caller's withTx, holding BILLING_LOCK (the
 * demo seed calls this inside its own transaction). Any line error is 422
 * tariff_lines_invalid { errors } and nothing is written.
 * Returns { tariffChangeId, approvalRequestId, lineCount }.
 */
export async function createTariffChange(tx, { approvals, effectiveFrom, reason, note, inputs, today, now }) {
  const { lines, errors } = await checkTariffLines(tx, { effectiveFrom, inputs, today, now, mode: "form" });
  if (errors.length > 0) throw new HttpProblem(422, PROBLEM.TARIFF_LINES_INVALID, "Some lines need attention", { errors });
  const change = await repo.insertChange(tx, { effectiveFrom, reason, note, source: "FORM", lineCount: lines.length });
  await repo.insertLines(
    tx,
    change.id,
    lines.map((l, i) => ({
      lineNo: i + 1,
      sourceRow: l.row,
      priceListId: l.priceList.id,
      serviceId: l.service.id,
      doctorId: l.doctor?.id ?? null,
      action: l.action,
      amountPaise: l.amountPaise,
      basisTariffId: l.basisTariffId,
      basisAmountPaise: l.basisAmountPaise,
    })),
  );
  const summary = summariseChange({ effectiveFrom, lines, priceListCodes: lines.map((l) => l.priceList.code), source: "FORM" });
  const { id } = await approvals.requestApproval(tx, { kind: TARIFF_CHANGE_KIND, subjectId: change.id, summary });
  return { tariffChangeId: change.id, approvalRequestId: id, lineCount: lines.length };
}

/**
 * POST /billing/tariff-changes: the change once per Idempotency-Key. `body`
 * is a parsed tariffChangeRequest whose date rule has passed. Returns
 * { status, resourceId (the approval request), tariffChangeId, replayed, approvalRequest }.
 */
export async function proposeTariffChange({ prisma, ctx, idem, approvals, actor, body, today, now }) {
  const out = await withTx(
    prisma,
    ctx,
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${BILLING_LOCK_TIMEOUT}, true)`;
      return idempotent(tx, idem, async () => {
        await lockByName(tx, BILLING_LOCK);
        const created = await createTariffChange(tx, {
          approvals,
          effectiveFrom: body.effectiveFrom,
          reason: body.reason,
          note: body.note,
          inputs: body.lines,
          today,
          now,
        });
        return { status: 201, resourceId: created.approvalRequestId, tariffChangeId: created.tariffChangeId, lineCount: created.lineCount };
      });
    },
    { timeoutMs: BILLING_LIMITS.bulkTxTimeoutMs },
  );
  const tariffChangeId = out.replayed ? await repo.changeOfRequest(prisma, out.resourceId) : out.tariffChangeId;
  if (!tariffChangeId) throw new Error("proposeTariffChange: the change of a recorded request cannot be read back"); // never deleted: a bug
  const approvalRequest = await approvals.getSummary(prisma, actor, out.resourceId, { today });
  return { status: out.status, resourceId: out.resourceId, tariffChangeId, replayed: out.replayed, lineCount: out.lineCount ?? null, approvalRequest };
}

/** POST /billing/tariff-changes/check: the lines' previews and errors (advisory: no lock, nothing written). */
export async function previewTariffChange({ prisma, ctx, body, today, now }) {
  const { lines, errors } = await withTx(prisma, ctx, (tx) => checkTariffLines(tx, { effectiveFrom: body.effectiveFrom, inputs: body.lines, today, now, mode: "form" }));
  return {
    ok: errors.length === 0,
    effectiveFrom: body.effectiveFrom,
    today,
    lines: lines.map((l) => l.preview),
    errors,
    counts: { lines: body.lines.length, errors: errors.length },
  };
}

// ---- Approval time (the kind's apply and describe share these)

/** A stored line (repo.linesOfChange) with money as numbers. */
export function storedLine(l) {
  return {
    ...l,
    amountPaise: fromDbPaise(l.amountPaise),
    basisAmountPaise: fromDbPaise(l.basisAmountPaise),
    doctorId: l.doctorId ?? null,
    basisTariffId: l.basisTariffId ?? null,
  };
}

/** The LinePreview of a stored line, from its stored basis. */
export function storedPreview(l, effectiveFrom) {
  return toLinePreview({
    line: l.lineNo,
    row: l.sourceRow ?? null,
    priceList: { id: l.priceListId, code: l.priceListCode, name: l.priceListName },
    service: { id: l.serviceId, code: l.serviceCode, name: l.serviceName },
    doctor: l.doctorId ? { id: l.doctorId, employeeNo: l.doctorEmployeeNo, fullName: l.doctorFullName } : null,
    action: l.action,
    amountPaise: l.amountPaise,
    oldAmountPaise: l.basisAmountPaise,
    flags: lineFlags({
      action: l.action,
      amountPaise: l.amountPaise,
      oldAmountPaise: l.basisAmountPaise,
      replacesScheduled: l.action === "SET" && l.basisTariffId !== null && l.basisValidFrom === effectiveFrom,
    }),
  });
}

/**
 * Re-checks a stored change's lines against the rows as they are now (spec
 * section 3.4, steps 3 and 4), in the order the approver needs:
 * - doctorFailures: SET lines with a doctor no longer eligible at `now`,
 *   [{ line, employeeNo, reason }];
 * - stale: lines whose list or service was deactivated (SET), whose service
 *   no longer takes doctor prices, whose key's latest row is no longer the
 *   basis (changed_since_proposed), or that the planner now refuses,
 *   [{ line, code }];
 * - plans: each line's plan (when nothing failed).
 * With `lock`, every row of the lines' keys is locked FOR UPDATE first.
 */
export async function recheckChange(db, { change, lines, today, now, lock = false }) {
  const keys = lines.map((l) => ({ priceListId: l.priceListId, serviceId: l.serviceId, doctorId: l.doctorId }));
  const rows = rowsByKey(await repo.rowsOfKeys(db, keys, { lock }));
  const doctorIds = unique(lines.filter((l) => l.action === "SET" && l.doctorId).map((l) => l.doctorId));
  const facts = new Map((await loadDoctorFacts(db, { staffIds: doctorIds, now })).map((f) => [f.staffId, f]));

  const doctorFailures = [];
  for (const l of lines) {
    if (l.action !== "SET" || !l.doctorId) continue;
    const f = facts.get(l.doctorId);
    const reason = f ? doctorProblem(f, now) : "STAFF_NOT_ACTIVE"; // staff rows are never deleted
    if (reason) doctorFailures.push({ line: l.lineNo, employeeNo: l.doctorEmployeeNo, reason });
  }

  const stale = [];
  const plans = [];
  for (const l of lines) {
    const isSet = l.action === "SET";
    const keyRows = rows.get(keyOf(l.priceListId, l.serviceId, l.doctorId)) ?? [];
    let code = null;
    let plan = null;
    if (isSet && !l.priceListActive) code = LINE_CODE.PRICE_LIST_INACTIVE;
    else if (isSet && !l.serviceActive) code = LINE_CODE.SERVICE_INACTIVE;
    else if (l.doctorId && !l.serviceDoctorPricing) code = LINE_CODE.DOCTOR_PRICE_NOT_ALLOWED;
    else if ((latestRow(keyRows)?.id ?? null) !== l.basisTariffId) code = LINE_CODE.CHANGED_SINCE_PROPOSED;
    else {
      plan = planLine({ rows: keyRows, action: l.action, amountPaise: l.amountPaise, effectiveFrom: change.effectiveFrom, today });
      if (!plan.ok) code = plan.code;
    }
    if (code) stale.push({ line: l.lineNo, code });
    else plans.push({ line: l, plan });
  }
  return { doctorFailures, stale, plans };
}
