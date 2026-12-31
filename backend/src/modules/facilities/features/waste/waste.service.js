// Biomedical waste (spec E3). The weight conversion, the back-date rule, the 48-hour flag, who may correct an entry, the 5% difference, the handover refusals and the handover lines are the
// shared rules; the database guards (HIS41) say the same as a backstop. An entry or unit outside the caller's units is 404. The staff id of an action is the session's, never the request's.
import { financialYearLabel } from "@his/shared/dates";
import {
  handoverLines,
  handoverRefusal,
  handoverTotals,
  kgToGrams,
  WASTE_CATEGORIES,
  wasteAgeHours,
  wasteCorrectRefusal,
  wasteDateProblem,
  wasteEntryFlags,
  wasteEntryStatus,
  weightDifference,
} from "@his/shared/facilities-compliance-rules";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/series.js";
import { iso, lockTimeout, ownStaffId } from "../../internal/facilities-common.js";
import { canSeeUnit, isIncharge, mayRecordUnit, visibleUnits, WASTE_READ } from "./waste-scope.js";
import * as repo from "./waste.repo.js";

export const ENTRY_SCOPE = "facilities.waste_entry";
export const CORRECTION_SCOPE = "facilities.waste_correction";
export const OPERATOR_SCOPE = "facilities.waste_operator";
export const HANDOVER_SCOPE = "facilities.waste_handover";
export const HANDOVER_SERIES = "facilities.waste_handover";
export const PAGE = 50;

const validation = (field, message) => problems.validation([{ field, message }]);
const notFound = () => problems.notFound();

// ---- Cursors: base64url of { t, id } (the instant as the database wrote it, and the row id)
const TS = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?(\+00|Z)?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encodeCursor = (t, id) => Buffer.from(JSON.stringify({ t, id }), "utf8").toString("base64url");
function decodeCursor(cursor) {
  if (cursor === undefined) return null;
  try {
    const { t, id } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof t === "string" && TS.test(t) && typeof id === "string" && UUID.test(id)) return { t, id };
  } catch {
    // falls through to the refusal
  }
  throw validation("cursor", "Not a valid page");
}

// ---- Views
const staffRef = (id, fullName, employeeNo) => (id ? { id, fullName, employeeNo } : null);
const unitRefOf = (row) => ({ id: row.unitId, name: row.unitName });
const gramsOf = (text) => {
  const r = kgToGrams(text);
  if (!r.ok) throw validation("weightKg", r.message);
  return r.grams;
};
export function entryView(row, caller, at) {
  const voided = row.voidedAt !== null;
  const handedOver = row.handoverId !== null;
  const recordedAt = iso(row.recordedAt);
  const status = wasteEntryStatus({ voided, handedOver });
  return {
    id: row.id,
    unit: unitRefOf(row),
    date: row.date,
    category: row.category,
    bags: row.bags,
    grams: row.grams,
    recordedAt,
    recordedBy: staffRef(row.recordedById, row.recordedByName, row.recordedByNo),
    status,
    flags: wasteEntryFlags({ voided, handedOver, recordedAt }, at),
    ageHours: wasteAgeHours(recordedAt, at),
    voidedAt: iso(row.voidedAt),
    voidedBy: staffRef(row.voidedById, row.voidedByName, row.voidedByNo),
    voidReason: row.voidReason,
    replacesId: row.replacesId,
    replacedById: row.replacedById,
    handoverId: row.handoverId,
    handoverNumber: row.handoverNumber,
    youCan: { correct: status === "WAITING" && canSeeUnit(caller, row.unitId) && (isIncharge(caller) || (mayRecordUnit(caller, row.unitId) && caller.staffId !== null && caller.staffId === row.recordedById)) },
  };
}
const entryAnswer = async (db, caller, id, now) => {
  const row = await repo.entryById(db, id);
  if (!row) throw notFound();
  return entryView(row, caller, now());
};

// ---- Entries
/** POST /facilities/waste/entries: { replayed, status, entry }. 404 a unit the caller may not record for; 422 waste_date_not_allowed { reason }. */
export async function createEntry({ prisma, ctx, caller, idem, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      if (!mayRecordUnit(caller, body.unitId) || !(await repo.unitIsActive(tx, body.unitId))) throw notFound();
      const reason = wasteDateProblem(body.date, now());
      if (reason) throw new HttpProblem(422, PROBLEM.WASTE_DATE_NOT_ALLOWED, "That date is not allowed for waste bags: use today, or yesterday until 10:00", { reason });
      const grams = gramsOf(body.weightKg);
      return { status: 201, resourceId: await repo.insertEntry(tx, { unitId: body.unitId, date: body.date, category: body.category, bags: body.bags, grams, recordedById: staffId }) };
    });
    return { replayed: out.replayed, status: out.status, entry: await entryAnswer(tx, caller, out.resourceId, now) };
  });
}

/** POST /facilities/waste/entries/search: { entries, nextCursor }. Only the caller's units. */
export async function searchEntries({ prisma, caller, body, now }) {
  const at = now();
  const unitIds = visibleUnits(caller);
  if (body.unitId && unitIds !== null && !unitIds.includes(body.unitId)) return { entries: [], nextCursor: null };
  const parts = repo.searchParts({ unitIds, unitId: body.unitId, category: body.category, status: body.status, over48Only: body.over48Only === true, from: body.from, to: body.to, now: at.toISOString() });
  const rows = await repo.listEntries(prisma, { parts, cursor: decodeCursor(body.cursor), limit: PAGE + 1 });
  const shown = rows.slice(0, PAGE);
  return { entries: shown.map((r) => entryView(r, caller, at)), nextCursor: rows.length > PAGE ? encodeCursor(shown.at(-1).recordedAtKey, shown.at(-1).id) : null };
}

/**
 * POST /facilities/waste/entries/:id/correct: { replayed, status, voided, entry }. 404 outside the caller's units; 403 waste_entry_not_yours; 409 waste_entry_handed_over; 409 conflict (voided already).
 * The entry is voided and the corrected one (same unit and date) recorded in one transaction.
 */
export async function correctEntry({ prisma, ctx, caller, idem, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      const row = await repo.lockEntry(tx, id);
      if (!row || !canSeeUnit(caller, row.unitId)) throw notFound();
      const refusal = wasteCorrectRefusal({
        actor: { staffId, isIncharge: isIncharge(caller) },
        entry: { voided: row.voidedAt !== null, handedOver: row.handoverId !== null, recordedById: row.recordedById },
      });
      if (refusal === "VOIDED") throw problems.conflict("This entry was corrected already: reload it");
      if (refusal === "HANDED_OVER") throw new HttpProblem(409, PROBLEM.WASTE_ENTRY_HANDED_OVER, "These bags are already on a handover, so they cannot be corrected");
      if (refusal === "NOT_YOURS") throw new HttpProblem(403, PROBLEM.WASTE_ENTRY_NOT_YOURS, "Only the person who recorded these bags, or the biomedical waste in-charge, can correct them");
      // A correction records bags for the entry's unit, so it needs the right to record there (reading is not enough); the in-charge records everywhere.
      if (!isIncharge(caller) && !mayRecordUnit(caller, row.unitId)) throw problems.forbidden();
      const grams = gramsOf(body.weightKg);
      if ((await repo.voidEntry(tx, { id, staffId, reason: body.reason })) !== 1) throw problems.conflict();
      const newId = await repo.insertEntry(tx, { unitId: row.unitId, date: row.date, category: body.category, bags: body.bags, grams, recordedById: staffId, replacesId: id, recordedAt: row.recordedAtKey });
      return { status: 201, resourceId: newId };
    });
    const entry = await entryAnswer(tx, caller, out.resourceId, now);
    return { replayed: out.replayed, status: out.status, voided: await entryAnswer(tx, caller, entry.replacesId, now), entry };
  });
}

/** GET /facilities/waste/waiting: { rows } by unit and category with the age of the oldest entry and the Over 48 hours flag. */
export async function waiting({ prisma, caller, now }) {
  const at = now();
  const rows = await repo.waitingRows(prisma, { unitIds: visibleUnits(caller) });
  return {
    rows: rows.map((r) => {
      const oldestRecordedAt = iso(r.oldestAt);
      return {
        unit: unitRefOf(r),
        category: r.category,
        bags: r.bags,
        grams: r.grams,
        entries: r.entries,
        oldestRecordedAt,
        ageHours: wasteAgeHours(oldestRecordedAt, at),
        flags: wasteEntryFlags({ voided: false, handedOver: false, recordedAt: oldestRecordedAt }, at),
      };
    }),
  };
}

/** GET /facilities/waste/counts: { over48, waiting } for the caller's units (0 for what they may not see). */
export async function counts({ prisma, caller, now }) {
  const row = await repo.counts(prisma, { unitIds: visibleUnits(caller), now: now().toISOString() });
  return { over48: row.over48, waiting: row.waiting };
}

// ---- Operators
export const operatorView = (o, today) => ({
  id: o.id,
  name: o.name,
  authorisationNo: o.authorisationNo,
  authorisedUntil: o.authorisedUntil,
  authorisationEnded: o.authorisedUntil < today,
  phone: o.phone,
  active: o.active,
  version: o.version,
});
const todayOn = (db) => repo.hospitalToday(db);

/** GET /facilities/waste/operators: { operators }. */
export async function listOperators({ prisma, query }) {
  const [rows, t] = await Promise.all([repo.operatorsList(prisma, { includeInactive: query.includeInactive === true }), todayOn(prisma)]);
  return { operators: rows.map((o) => operatorView(o, t)) };
}
/** POST /facilities/waste/operators: { replayed, status, operator }. 409 duplicate (the authorisation number). */
export async function createOperator({ prisma, ctx, idem, body }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      return { status: 201, resourceId: await repo.insertOperator(tx, { name: body.name, authorisationNo: body.authorisationNo, authorisedUntil: body.authorisedUntil, phone: body.phone ?? null }) };
    });
    return { replayed: out.replayed, status: out.status, operator: operatorView(await repo.operatorById(tx, out.resourceId), await todayOn(tx)) };
  });
}
/** PATCH /facilities/waste/operators/:id: { operator }. 404; 409 conflict (stale version), duplicate. */
export async function updateOperator({ prisma, ctx, id, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await repo.lockOperator(tx, id, "UPDATE");
    if (!row) throw notFound();
    if (row.version !== body.version) throw problems.conflict();
    const n = await repo.updateOperator(tx, {
      id,
      version: row.version,
      name: body.name ?? row.name,
      authorisationNo: body.authorisationNo ?? row.authorisationNo,
      authorisedUntil: body.authorisedUntil ?? row.authorisedUntil,
      phone: body.phone === undefined ? row.phone : body.phone,
      active: body.active ?? row.active,
    });
    if (n !== 1) throw problems.conflict();
    return { operator: operatorView(await repo.operatorById(tx, id), await todayOn(tx)) };
  });
}

// ---- Handovers
const differenceOf = (totalGrams, operatorGrams) => weightDifference(totalGrams, operatorGrams);
function handoverView(row, lines, caller) {
  const mine = lines.filter((l) => l.handoverId === row.id);
  const ordered = WASTE_CATEGORIES.map((c) => mine.find((l) => l.category === c)).filter(Boolean).map((l) => ({ category: l.category, bags: l.bags, grams: l.grams }));
  const totals = handoverTotals(ordered);
  return {
    id: row.id,
    number: row.number,
    handedOverAt: iso(row.handedOverAt),
    handoverDate: row.handoverDate,
    operator: { id: row.operatorId, name: row.operatorName, authorisationNo: row.operatorAuthorisationNo },
    vehicleNo: row.vehicleNo,
    collectorName: row.collectorName,
    manifestNo: row.manifestNo,
    handedOverBy: staffRef(row.byId, row.byName, row.byNo),
    lines: ordered,
    totalBags: totals.bags,
    totalGrams: totals.grams,
    entryCount: row.entryCount,
    operatorGrams: row.operatorGrams,
    difference: differenceOf(totals.grams, row.operatorGrams),
    youCan: { addOperatorWeight: row.operatorGrams === null && isIncharge(caller) },
  };
}
async function handoverDetail(db, caller, id) {
  const row = await repo.handoverById(db, id);
  if (!row) throw notFound();
  const lines = await repo.linesOf(db, [id]);
  const entries = await repo.entriesOfHandover(db, id);
  return {
    ...handoverView(row, lines, caller),
    entries: entries.map((e) => ({ id: e.id, unit: unitRefOf(e), date: e.date, category: e.category, bags: e.bags, grams: e.grams })),
  };
}

/**
 * POST /facilities/waste/handovers: { replayed, status, handover }. Takes every waiting entry recorded before the handover starts (the start of this transaction), less those left out with a reason.
 * The entries are locked FOR UPDATE in id order, so two handovers at once queue and the second finds them taken. 404 operator; 409 operator_inactive, operator_authorisation_ended { authorisedUntil },
 * handover_empty; 422 an entry left out that is not waiting. The number is taken last.
 */
export async function createHandover({ prisma, ctx, caller, idem, body }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      const operator = await repo.lockOperator(tx, body.operatorId, "SHARE");
      if (!operator) throw notFound();
      const date = await repo.hospitalToday(tx);
      const waitingEntries = await repo.lockWaitingEntries(tx);
      const leftOut = new Map(body.leftOut.map((l) => [l.entryId, l.reason]));
      const known = new Set(waitingEntries.map((e) => e.id));
      for (const entryId of leftOut.keys()) if (!known.has(entryId)) throw validation("leftOut", "An entry left out is not waiting for handover: reload the list");
      const taken = waitingEntries.filter((e) => !leftOut.has(e.id));
      const refusal = handoverRefusal({ operator: { active: operator.active, authorisedUntil: operator.authorisedUntil }, handoverDate: date, entryCount: taken.length });
      if (refusal === "OPERATOR_INACTIVE") throw new HttpProblem(409, PROBLEM.OPERATOR_INACTIVE, "This operator is not active");
      if (refusal === "AUTHORISATION_ENDED") throw new HttpProblem(409, PROBLEM.OPERATOR_AUTHORISATION_ENDED, "This operator's authorisation has ended", { authorisedUntil: operator.authorisedUntil });
      if (refusal === "NO_ENTRIES") throw new HttpProblem(409, PROBLEM.HANDOVER_EMPTY, "There are no waiting bags to hand over");
      const lines = handoverLines(taken);
      const n = await nextInSeries(tx, { series: HANDOVER_SERIES, period: financialYearLabel(date) }); // last: a refusal above leaves no gap
      const number = `BMW-${financialYearLabel(date)}-${String(n).padStart(6, "0")}`;
      const handoverId = await repo.insertHandover(tx, { number, operatorId: operator.id, staffId, vehicleNo: body.vehicleNo, collectorName: body.collectorName, manifestNo: body.manifestNo ?? null });
      for (const line of lines) await repo.insertLine(tx, { handoverId, ...line });
      for (const [entryId, reason] of leftOut) await repo.insertLeftOut(tx, { handoverId, entryId, reason });
      if ((await repo.takeEntries(tx, { handoverId, ids: taken.map((e) => e.id) })) !== taken.length) throw problems.conflict();
      return { status: 201, resourceId: handoverId, leftOut: leftOut.size, taken: taken.length };
    });
    return { replayed: out.replayed, status: out.status, handover: await handoverDetail(tx, caller, out.resourceId), taken: out.taken ?? null };
  });
}

/** POST /facilities/waste/handovers/search: { handovers, nextCursor }. */
export async function searchHandovers({ prisma, caller, body }) {
  const rows = await repo.searchHandovers(prisma, { from: body.from, to: body.to, operatorId: body.operatorId, differenceOnly: body.differenceOnly === true, cursor: decodeCursor(body.cursor), limit: PAGE + 1 });
  const shown = rows.slice(0, PAGE);
  const lines = await repo.linesOf(prisma, shown.map((r) => r.id));
  return { handovers: shown.map((r) => handoverView(r, lines, caller)), nextCursor: rows.length > PAGE ? encodeCursor(shown.at(-1).handedOverAtKey, shown.at(-1).id) : null };
}
/** GET /facilities/waste/handovers/:id: { handover } with its lines and entries. */
export async function getHandover({ prisma, caller, id }) {
  return { handover: await handoverDetail(prisma, caller, id) };
}
/** POST /facilities/waste/handovers/:id/operator-weight: { handover }. 404; 409 operator_weight_recorded. */
export async function addOperatorWeight({ prisma, ctx, caller, id, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await repo.lockHandover(tx, id);
    if (!row) throw notFound();
    if (row.operatorGrams !== null) throw new HttpProblem(409, PROBLEM.OPERATOR_WEIGHT_RECORDED, "The operator's weight is already recorded for this handover");
    const grams = gramsOf(body.weightKg);
    if (grams < 1) throw validation("weightKg", "Write a weight of more than 0");
    if ((await repo.setOperatorGrams(tx, { id, grams })) !== 1) throw new HttpProblem(409, PROBLEM.OPERATOR_WEIGHT_RECORDED, "The operator's weight is already recorded for this handover");
    return { handover: await handoverDetail(tx, caller, id) };
  });
}

// ---- Reports
const num = (t) => Number(t);
function totalsOf(rows) {
  return WASTE_CATEGORIES.map((category) => {
    const mine = rows.filter((r) => r.category === category);
    return { category, bags: mine.reduce((s, r) => s + r.bags, 0), grams: mine.reduce((s, r) => s + r.grams, 0) };
  }).filter((t) => t.bags > 0 || t.grams > 0);
}
function scopedUnits(caller, unitId) {
  const unitIds = visibleUnits(caller, [WASTE_READ]);
  if (unitId && unitIds !== null && !unitIds.includes(unitId)) throw notFound();
  return unitIds;
}
/** POST /facilities/waste/report/daily: { from, to, rows, totals }. Up to 92 days. Voided entries are left out (their corrections are in). */
export async function dailyReport({ prisma, caller, body }) {
  const unitIds = scopedUnits(caller, body.unitId);
  const rows = (await repo.dailyRows(prisma, { unitIds, unitId: body.unitId, from: body.from, to: body.to })).map((r) => ({
    date: r.date,
    unit: unitRefOf(r),
    category: r.category,
    bags: num(r.bags),
    grams: num(r.grams),
  }));
  return { from: body.from, to: body.to, rows, totals: totalsOf(rows) };
}
/** POST /facilities/waste/report/monthly: { year, rows, totals }. */
export async function monthlyReport({ prisma, caller, body }) {
  const unitIds = scopedUnits(caller, body.unitId);
  const rows = (await repo.monthlyRows(prisma, { unitIds, unitId: body.unitId, year: body.year })).map((r) => ({ month: r.month, category: r.category, bags: num(r.bags), grams: num(r.grams) }));
  return { year: body.year, rows, totals: totalsOf(rows) };
}

// ---- Pickers
/** GET /facilities/waste/lookups: { units, operators }. Units the caller sees (mayRecord for those they record for); the active operators only for the in-charge. */
export async function lookups({ prisma, caller }) {
  const unitIds = visibleUnits(caller);
  const [units, operators, t] = await Promise.all([
    repo.activeUnits(prisma, unitIds),
    isIncharge(caller) ? repo.operatorsList(prisma, { includeInactive: false }) : Promise.resolve([]),
    todayOn(prisma),
  ]);
  return { units: units.map((u) => ({ id: u.id, name: u.name, mayRecord: mayRecordUnit(caller, u.id) })), operators: operators.map((o) => operatorView(o, t)) };
}
