// Diet orders and the kitchen list (slice 21, Inpatient care 7, H6, H9 and H10).
//
// Scope: inpatient.diet.order is per ward or ICU unit (a ward nurse: the patients whose CURRENT bed is in a granted unit) or hospital-wide (the
// dietician: every patient in a bed). It has its own visibility rule: ward-care's careVisible narrows a hospital-wide grant to the caller's own
// department, which a dietician has none of. Anything outside the scope is a 404. The history is also read on the chart (inpatient.chart.read).
// A diet is ordered only for an admission IN_WARD in a bed (409 not_in_ward). A change is a new order that replaces the active one: the
// request names the order it replaces (null for the first), else 409 diet_order_changed. The database repeats the rules (HIS29).
// The kitchen list has no ACCESS event: it shows initials, beds and diets only. Lock order of a write: Idempotency-Key, the admission.
import { hospitalDate } from "@his/shared/dates";
import {
  DIET_TYPE_LABELS,
  NO_DIET_ORDER_TEXT,
  changedToday,
  dietFlag,
  dietInWords,
  isLateChange,
  isNewSince,
  mealOn,
  mealsOfDay,
  nbmState,
  nbmUntilLimit,
  nextMealAt,
} from "@his/shared/diet-rules";
import { initialsOf } from "@his/shared/handover-rules";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { inScope } from "#platform/authz/permissions.js";
import { idempotent } from "#platform/idempotency/index.js";
import { iso, lockTimeout, patientView, person, scopeOf } from "../../internal/common.js";
import { dietSummaryOf } from "../../internal/diet-summary.js";
import { ADMISSION_COLUMNS, ADMISSION_FROM } from "../../internal/views.js";
import { CARE, careRow, deathRecorded, patientDeceased } from "../../internal/ward-care.js";
import { lockAdmission } from "../../internal/write.js";
import * as repo from "./diet.repo.js";

const NEW_GRACE_MS = 10_000;

export const DIET = "inpatient.diet.order";
export const KITCHEN = "inpatient.kitchen.list";
export const ORDER_SCOPE = "inpatient.diet_order";
export const SEEN_SCOPE = "inpatient.kitchen_seen";

const requireStaff = (caller) => {
  if (!caller.staffId) throw problems.forbidden();
};
const notInWard = () => new HttpProblem(409, PROBLEM.NOT_IN_WARD, "The patient is not in a bed of a ward: a diet is ordered for a patient in a bed", {});
const ordersChanged = () => new HttpProblem(409, PROBLEM.DIET_ORDER_CHANGED, "The diet changed since you opened it: reload and order again", {});

// ---- Visibility
/** Whether the caller may use the admission row (ADMISSION_COLUMNS) under inpatient.diet.order: hospital-wide, or a bed of a granted unit. */
export function dietVisible(caller, r) {
  const scope = scopeOf(caller, DIET);
  if (!scope) return false;
  return scope.all || (r.bedUnitId !== null && scope.units.has(r.bedUnitId));
}

async function admissionRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${ADMISSION_COLUMNS} ${ADMISSION_FROM} WHERE a.id = ${id}::uuid`;
  return r ?? null;
}

// ---- Views
const isoOrNull = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const pl = (r, today) => (({ id, uhid, fullName, sex, ageText }) => ({ id, uhid, fullName, sex, ageText }))(patientView(r, today));

/** DietOrder (see the contract header) from an order row of diet.repo. */
export function toOrder(r, now) {
  const base = { dietType: r.dietType, modifiers: r.modifiers ?? [], foodPreference: r.foodPreference ?? null, nbmUntil: isoOrNull(r.nbmUntil) };
  return {
    id: r.id,
    admissionId: r.admissionId,
    version: r.version,
    status: r.status,
    ...base,
    foodAllergies: r.foodAllergies ?? null,
    fluidLimitMl: r.fluidLimitMl ?? null,
    energyKcal: r.energyKcal ?? null,
    proteinG: r.proteinG ?? null,
    instructions: r.instructions ?? null,
    nbmReason: r.nbmReason ?? null,
    nbmState: nbmState(base, now),
    words: dietInWords(base, now),
    orderedAt: iso(r.orderedAt),
    orderedBy: person(r.orderedById, r.orderedByName),
    orderedByRole: r.orderedByRole,
    replacedById: r.replacedById ?? null,
    supersededAt: isoOrNull(r.supersededAt),
  };
}

async function allergyBlock(db, row, caller) {
  const reviewed = await repo.allergyReviewed(db, row.encounterId);
  if (!caller.perms?.has("patients.allergy.read")) return { reviewed, noKnownAllergies: false, items: [] };
  const [state] = await db.$queryRaw`SELECT s.state::text AS state FROM patient_allergy_state s WHERE s.patient_id = ANY(patient_family_ids(${row.patientId}::uuid)) ORDER BY s.updated_at DESC LIMIT 1`;
  const items = await db.$queryRaw`
    SELECT substance, reaction, severity::text AS severity FROM patient_allergy
     WHERE patient_id = ANY(patient_family_ids(${row.patientId}::uuid)) AND status = 'ACTIVE' ORDER BY substance LIMIT 50`;
  return { reviewed, noKnownAllergies: state?.state === "NONE_KNOWN" && items.length === 0, items: items.map((a) => ({ substance: a.substance, reaction: a.reaction ?? null, severity: a.severity ?? null })) };
}

// ---- The diet page of an admission
/** GET /admissions/:id/diet: the dietician and the ward's nurses (diet.order in scope), and anyone who reads the chart (chart.read in scope). */
export async function getDiet({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const r = await admissionRow(tx, id);
    const mayOrder = r !== null && dietVisible(caller, r);
    if (!r || (!mayOrder && !((await careRow(tx, id, caller, CARE.CHART)) !== null))) throw problems.notFound();
    await recordAccess(tx, "admission", id);
    const history = (await repo.historyOf(tx, id)).map((o) => toOrder(o, now));
    const bed = r.bedId ? { id: r.bedId, code: r.bedCode } : null;
    return {
      admission: {
        id: r.id,
        ipNo: r.admissionNo,
        status: r.status,
        patient: pl(r, hospitalDate(now)),
        bed,
        unitName: r.bedUnitName ?? null,
        allergies: await allergyBlock(tx, r, caller),
      },
      current: history.find((o) => o.status === "ACTIVE") ?? null,
      history,
      youCan: { order: mayOrder && r.status === "IN_WARD" && bed !== null },
    };
  });
}

// ---- Ordering
/** POST /admissions/:id/diet-orders (IK): { replayed, status, order, replaced }. */
export async function orderDiet({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const row = await admissionRow(tx, id);
      if (!row || !dietVisible(caller, row)) throw problems.notFound();
      const locked = await lockAdmission(tx, id);
      if (!locked) throw problems.notFound();
      if (locked.status !== "IN_WARD" || row.bedId === null) throw notInWard();
      if (await deathRecorded(tx, id)) throw patientDeceased();
      if (body.nbmUntil !== null && !(Date.parse(body.nbmUntil) > now.getTime() && Date.parse(body.nbmUntil) <= Date.parse(nbmUntilLimit(now)))) {
        throw problems.validation([{ field: "nbmUntil", message: "Nil by mouth ends in the future, within 72 hours" }]);
      }
      const active = await repo.lockedActive(tx, id);
      if ((active?.id ?? null) !== body.replacesOrderId) throw ordersChanged();
      // A change: the active order moves to SUPERSEDED, the new order is written, then the old one names it (the database allows nothing else).
      if (active) await repo.supersede(tx, active);
      // DIETICIAN means the hospital-wide diet grant (the guard's own definition) and the caller is not a ward nurse of this order's unit
      const role = scopeOf(caller, DIET)?.all && !inScope(scopeOf(caller, "inpatient.ward.care"), row.bedUnitId) ? "DIETICIAN" : "WARD_NURSE";
      const orderId = await repo.insertOrder(tx, { admission: locked, staffId: caller.staffId, role, body });
      if (active) await repo.nameSuccessor(tx, active, orderId);
      return { status: 201, resourceId: orderId };
    });
    if (out.replayed) await recordAccess(tx, "admission", id);
    const order = toOrder(await repo.orderById(tx, out.resourceId), now);
    const before = await repo.predecessorOf(tx, out.resourceId);
    return { replayed: out.replayed, status: out.status, order, replaced: before ? toOrder(before, now) : null };
  });
}

// ---- The dietician's list
/** GET /diet-orders?unitId=&flag=: every patient in a bed (hospital-wide holders), by unit then bed, with the flags. */
export async function dietList({ prisma, ctx, caller, query, now }) {
  const scope = scopeOf(caller, DIET);
  if (!scope?.all) throw problems.forbidden();
  return withTx(prisma, ctx, async (tx) => {
    const rows = await repo.bedRows(tx, { unitId: query.unitId ?? null });
    const today = hospitalDate(now);
    const out = [];
    for (const r of rows) {
      const order = r.orderId ? { dietType: r.dietType, modifiers: r.modifiers ?? [], foodPreference: r.foodPreference, nbmUntil: isoOrNull(r.nbmUntil) } : null;
      const summary = dietSummaryOf(order ? { ...order, id: r.orderId } : null, now);
      const flags = [];
      if (summary.flag) flags.push(summary.flag);
      if (r.orderedAt && changedToday(r.orderedAt, now)) flags.push("CHANGED_TODAY");
      if (query.flag && !flags.includes(query.flag)) continue;
      out.push({
        admissionId: r.admissionId,
        ipNo: r.admissionNo,
        unitId: r.unitId,
        unitName: r.unitName,
        bed: { id: r.bedId, code: r.bedCode },
        patient: pl({ ...r, patientId: r.patientId }, today),
        diet: summary,
        orderedAt: isoOrNull(r.orderedAt),
        orderedByRole: r.orderedByRole ?? null,
        flags,
      });
    }
    for (const r of out) await recordAccess(tx, "admission", r.admissionId);
    return { asOf: iso(now), rows: out };
  });
}

// ---- The kitchen list (no ACCESS event: initials, beds and diets only)
/** GET /kitchen-list?date=&meal=: the list for a meal (the next meal by default). */
export async function kitchenList({ prisma, query, now }) {
  const meal = query.meal ? mealOn(query.date ?? hospitalDate(now), query.meal) : nextMealAt(now);
  const [rows, ack] = await Promise.all([repo.bedRows(prisma), repo.lastAck(prisma)]);
  const lastSeenAt = isoOrNull(ack.at);
  const lastSeenUpTo = isoOrNull(ack.seenUpTo);
  // ordered_at is the start of the ordering transaction, which can commit seconds later: measure New with a grace longer than withTx's 5 s.
  const seenWithGrace = lastSeenUpTo === null ? null : new Date(Date.parse(lastSeenUpTo) - NEW_GRACE_MS).toISOString();
  const lastSeenBy = ack.staffId ? person(ack.staffId, ack.fullName) : null;
  const units = new Map();
  for (const r of rows) {
    const order = r.orderId ? { dietType: r.dietType, modifiers: r.modifiers ?? [], foodPreference: r.foodPreference, nbmUntil: isoOrNull(r.nbmUntil) } : null;
    const state = nbmState(order, now);
    const orderedAt = isoOrNull(r.orderedAt);
    const u = units.get(r.unitId) ?? { unitId: r.unitId, unitName: r.unitName, rows: [] };
    u.rows.push({
      admissionId: r.admissionId,
      bed: { id: r.bedId, code: r.bedCode },
      initials: initialsOf(r.patientName),
      dietType: order?.dietType ?? null,
      words: dietInWords(order, now),
      nilByMouth: order !== null && order.dietType === "NIL_BY_MOUTH" && state === "ACTIVE",
      noOrder: order === null,
      toConfirm: dietFlag(order, now) === "DIET_TO_CONFIRM",
      foodAllergies: r.foodAllergies ?? null,
      fluidLimitMl: r.fluidLimitMl ?? null,
      instructions: r.instructions ?? null,
      orderedAt,
      lateChange: orderedAt !== null && isLateChange(orderedAt, meal),
      isNew: orderedAt !== null && isNewSince(orderedAt, seenWithGrace),
    });
    units.set(r.unitId, u);
  }
  const list = [...units.values()];
  const totals = list.map((u) => {
    const counts = new Map();
    for (const r of u.rows) {
      const k = r.dietType ?? "NO_DIET_ORDER";
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return { unitId: u.unitId, unitName: u.unitName, counts: [...counts].map(([dietType, count]) => ({ dietType, words: dietType === "NO_DIET_ORDER" ? NO_DIET_ORDER_TEXT : DIET_TYPE_LABELS[dietType], count })) };
  });
  return { asOf: iso(now), meal, meals: mealsOfDay(hospitalDate(now)), lastSeenAt, lastSeenUpTo, lastSeenBy, units: list, totals, printedForMeal: meal };
}

const SEEN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** POST /kitchen-list/seen (IK) { seenUpTo }: { replayed, status, seenAt, seenUpTo, seenBy }. seenUpTo is the asOf of the list the kitchen saw; the
 * database keeps least(seenUpTo, now()), and one more than 24 hours old is refused (422). */
export async function markSeen({ prisma, ctx, idem, caller, body, now = new Date() }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      if (Date.parse(body.seenUpTo) < now.getTime() - SEEN_MAX_AGE_MS) {
        throw problems.validation([{ field: "seenUpTo", message: "Refresh the kitchen list, then mark the changes seen" }]);
      }
      return { status: 201, resourceId: await repo.insertAck(tx, caller.staffId, body.seenUpTo) };
    });
    const ack = await repo.ackById(tx, out.resourceId);
    return { replayed: out.replayed, status: out.status, seenAt: iso(ack.at), seenUpTo: iso(ack.seenUpTo), seenBy: person(ack.staffId, ack.fullName) };
  });
}
