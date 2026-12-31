// The billing.tariff_change approval kind (spec section 3.4). Its apply is the
// only writer of tariff rows; the trigger tariff_before_write refuses any row
// or end that an APPROVED change line does not say, and the exclusion
// constraint tariff_no_overlap refuses two prices for one key and day.
//
// apply runs in the approving transaction (the engine has set the request
// APPROVED, so the trigger sees it), holding the billing.tariff lock:
//   1. a change whose date has passed is never applied: 409 effective_date_passed;
//   2. the lines, then every row of their keys locked FOR UPDATE;
//   3. every SET line with a doctor is checked again at `now`: 409
//      doctor_not_eligible { lines }, before the stale check, so the approver
//      sees the specific cause;
//   4. each line re-validated (list and service active for SET, doctor
//      pricing allowed), its key's latest row still the basis the maker saw,
//      and re-planned: 409 tariff_change_stale { lines };
//   5. ends first, as one UPDATE (the exclusion constraint is checked row by
//      row, not deferred), then the inserts, as one createMany;
//   6. a 23P01 from either is 409 tariff_overlap. The error is replaced, not
//      wrapped: the driver's detail names the conflicting rows' ids and dates.
// Any refusal rolls the decision back too: the request stays PENDING.
import { PROBLEM } from "@his/shared/problems";
import { lockByName } from "#platform/db/locks.js";
import { fromDbPaise } from "#platform/db/money.js";
import { pgCode } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import { BILLING_LIMITS } from "../../billing.limits.js";
import * as repo from "./tariff-changes.repo.js";
import { changeBlockedBy } from "./tariff-change.policy.js";
import { BILLING_LOCK, LINE_CODE, recheckChange, storedLine, storedPreview, TARIFF_CHANGE_KIND } from "./tariff-changes.service.js";

/** blockedBy for a request whose effective date has passed: it can never be approved. */
export const EFFECTIVE_DATE_PASSED = PROBLEM.EFFECTIVE_DATE_PASSED;

/**
 * What an error from the apply handler's writes becomes: a 23P01 (the
 * exclusion constraint) is 409 tariff_overlap, a new problem that carries
 * nothing of the driver's error; any other error is returned unchanged.
 */
export function tariffWriteError(err) {
  if (pgCode(err) === "23P01") {
    return new HttpProblem(409, PROBLEM.TARIFF_OVERLAP, "Another price for the same price list, service and doctor covers these dates; reject this change so it is proposed again");
  }
  return err;
}

async function loadChange(db, id) {
  const change = await repo.findChange(db, id);
  if (!change) throw new Error("billing.tariff_change: no such tariff change"); // changes are never deleted: a bug
  return change;
}

/** What the approver signs: the header and every line, ordered by line_no, money as numbers (canonicalJson refuses BigInt). */
async function payload(db, id) {
  const change = await loadChange(db, id);
  const lines = await repo.linesOfChange(db, id);
  return {
    effectiveFrom: change.effectiveFrom,
    reason: change.reason,
    note: change.note ?? null,
    source: change.source,
    fileSha256: change.fileSha256 ?? null,
    lines: lines.map((l) => ({
      lineNo: l.lineNo,
      priceListId: l.priceListId,
      serviceId: l.serviceId,
      doctorId: l.doctorId ?? null,
      action: l.action,
      amountPaise: fromDbPaise(l.amountPaise),
      basisTariffId: l.basisTariffId ?? null,
      basisAmountPaise: fromDbPaise(l.basisAmountPaise),
    })),
  };
}

/** One entry per line, the cause apply would report first (a doctor before a stale price). */
function staleLinesOf({ doctorFailures, stale }) {
  const out = new Map();
  for (const d of doctorFailures) out.set(d.line, { line: d.line, code: LINE_CODE.DOCTOR_NOT_ELIGIBLE });
  for (const s of stale) if (!out.has(s.line)) out.set(s.line, s);
  return [...out.values()].sort((a, b) => a.line - b.line);
}

/**
 * The detail GET /approvals/:id shows: the header, blockedBy, every line as a
 * LinePreview from its stored basis, and staleLines: the lines apply would
 * refuse now (only while the request is PENDING and its date has not passed).
 */
async function describe(db, request, { today, now }) {
  const change = await loadChange(db, request.subjectId);
  const lines = (await repo.linesOfChange(db, change.id)).map(storedLine);
  const blockedBy = changeBlockedBy(change.effectiveFrom, today);
  const staleLines = request.status === "PENDING" && blockedBy === null ? staleLinesOf(await recheckChange(db, { change, lines, today, now })) : [];
  return {
    effectiveFrom: change.effectiveFrom,
    reason: change.reason,
    note: change.note ?? null,
    source: change.source,
    fileName: change.fileName ?? null,
    fileSha256: change.fileSha256 ?? null,
    lineCount: change.lineCount,
    blockedBy,
    lines: lines.map((l) => storedPreview(l, change.effectiveFrom)),
    staleLines,
  };
}

/** For lists: blockedBy effective_date_passed when the change's date has passed (one query for the page). */
async function annotate(db, requests, { today }) {
  const dates = await repo.effectiveDates(db, requests.map((r) => r.subjectId));
  return new Map(requests.map((r) => [r.id, { blockedBy: dates.has(r.subjectId) ? changeBlockedBy(dates.get(r.subjectId), today) : null }]));
}

async function written(write) {
  try {
    return await write();
  } catch (err) {
    throw tariffWriteError(err);
  }
}

/** Writes the approved change's rows. Returns { created, ended, cancelled }. */
async function apply(tx, request, { today, now }) {
  // The engine already holds it (lockName); taken again here so this writer
  // serialises with catalogue changes whatever the registration says.
  await lockByName(tx, BILLING_LOCK);
  const change = await loadChange(tx, request.subjectId);
  if (change.effectiveFrom < today) {
    throw new HttpProblem(409, PROBLEM.EFFECTIVE_DATE_PASSED, "This change was meant to start on a date that has passed; reject it so it is proposed again", {
      effectiveFrom: change.effectiveFrom,
      today,
    });
  }
  const lines = (await repo.linesOfChange(tx, change.id)).map(storedLine);
  const { doctorFailures, stale, plans } = await recheckChange(tx, { change, lines, today, now, lock: true });
  if (doctorFailures.length > 0) {
    throw new HttpProblem(409, PROBLEM.DOCTOR_NOT_ELIGIBLE, "Some doctors can no longer have their own price; reject this change so it is proposed again", {
      lines: doctorFailures,
    });
  }
  if (stale.length > 0) {
    throw new HttpProblem(409, PROBLEM.TARIFF_CHANGE_STALE, "Prices changed since this was proposed; reject this change so it is proposed again", { lines: stale });
  }

  const ends = plans.filter((p) => p.plan.end).map((p) => p.plan.end);
  const inserts = plans
    .filter((p) => p.plan.insert)
    .map((p) => ({
      priceListId: p.line.priceListId,
      serviceId: p.line.serviceId,
      doctorId: p.line.doctorId,
      amountPaise: p.plan.insert.amountPaise,
      validFrom: p.plan.insert.validFrom,
      changeLineId: p.line.lineId,
    }));
  const ended = await written(() => repo.endRows(tx, ends));
  if (ended !== ends.length) throw new Error("billing.tariff_change: a planned end did not apply"); // the rows were locked: a bug
  const created = await written(() => repo.insertRows(tx, inserts));
  if (created !== inserts.length) throw new Error("billing.tariff_change: a planned row was not written");
  return { created, ended: ends.filter((e) => !e.cancel).length, cancelled: ends.filter((e) => e.cancel).length };
}

/** The kind createBillingModule registers. */
export const tariffChangeKind = Object.freeze({
  kind: TARIFF_CHANGE_KIND,
  title: "Tariff change",
  approvePermission: "billing.tariff.approve",
  readPermission: "billing.tariff.read",
  lockName: BILLING_LOCK,
  txTimeoutMs: BILLING_LIMITS.bulkTxTimeoutMs,
  payload,
  describe,
  annotate,
  apply,
});
