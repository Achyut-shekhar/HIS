// Medicine orders for an admitted patient (slice 20, M4): the checks, saving (signed and frozen), stopping and changing, and the Medicines
// tab's read. A doctor of the admission's department (inpatient.medication.order, hospital-wide grant narrowed by department, as the
// ward-care features do) orders, after the inpatient allergy review; the server decides every check, never the screen. Lock order:
// Idempotency-Key, admission FOR UPDATE, encounter FOR UPDATE, the admission's active orders FOR UPDATE (id order). No money anywhere.
// The pharmacist's side (verify, reject, the high-alert second check) is in modules/pharmacy (features/medication-orders).
import { addDays, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import {
  ACTIVE_ORDER_STATUSES,
  DUE_WINDOW_MINUTES,
  SHIFT_STARTS_MINUTES,
  STAT_DUE_AFTER_MINUTES,
  startAtProblem,
} from "@his/shared/medication-rules";
import { PROBLEM } from "@his/shared/problems";
import {
  AUTO_CLOSE_REASON,
  currentDoseRuleSet,
  currentInteractionSet,
  doseRulesFor,
  interactionPairs,
  medicationOrderFindings,
  medicationOrdersOfAdmission,
  medicationOrderShownStatus,
  medicationOrderView,
  nonFormularyIdsAmong,
  prescribableItems,
} from "#modules/pharmacy/index.js";
import { patientActiveAllergies } from "#modules/patients/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { allergyMatches } from "@his/shared/prescription-rules";
import { holds, iso, lockTimeout } from "../../internal/common.js";
import { CARE, admissionIdOf, careRow, careRowOr404, lockedCare, notInWard } from "../../internal/ward-care.js";
import { recordsOf, sosOf, supplyOf } from "./medication.enrich.js";
import { composeChecks, isAdult } from "./medication.policy.js";
import * as repo from "./medication.repo.js";

export const PLACE_MEDICATION_ORDER_SCOPE = "inpatient.place_medication_order";
export const CHANGE_MEDICATION_ORDER_SCOPE = "inpatient.change_medication_order";
const CHANGED_REASON = "Changed";

const stateChanged = (title = "This order has changed: reload it") => new HttpProblem(409, PROBLEM.ORDER_STATE_CHANGED, title);

/**
 * The refusal of an item `prescribableItems` did not give back: 409 non_formulary_not_approved for an active medicine outside the formulary (the doctor can ask the medical
 * superintendent to approve it for this patient, slice 29), else 422 not_in_formulary (unknown or inactive).
 */
async function notOrderable(tx, itemId) {
  if ((await nonFormularyIdsAmong(tx, [itemId])).has(itemId)) {
    return new HttpProblem(409, PROBLEM.NON_FORMULARY_NOT_APPROVED, "This medicine is not in the formulary: ask the medical superintendent to approve it for this patient", { lines: [0], itemIds: [itemId] });
  }
  return new HttpProblem(422, PROBLEM.NOT_IN_FORMULARY, "Only active drugs of the formulary can be ordered", { itemIds: [itemId] });
}

// ---- The checks (shared by the check route and the save)

/** Loads what the checks need and runs them. 422 not_in_formulary; 422 validation for a start time outside the window. */
async function runChecks(tx, admission, body, { now, others }) {
  const items = await prescribableItems(tx, [body.itemId], { patientId: admission.patientId, encounterId: admission.encounterId });
  const item = items.get(body.itemId);
  if (!item) throw await notOrderable(tx, body.itemId);
  // Whole milliseconds, as every JS reader sees an instant: a start with microseconds would give a STAT or first-dose slot the SQL slot function
  // and the screens disagree on (ML-7).
  const startAt = body.startAt ? new Date(body.startAt).toISOString() : iso(now);
  const bad = startAtProblem(startAt, now);
  if (bad) {
    throw problems.validation([{ field: "startAt", message: bad === "in_past" ? "An order cannot start more than 15 minutes ago" : "An order cannot start more than 24 hours ahead" }]);
  }
  const ruleSet = await currentDoseRuleSet(tx);
  if (!ruleSet) throw new Error("medication: no dose rule set is seeded");
  const rules = await doseRulesFor(tx, ruleSet.id, [{ genericId: item.genericId, route: body.route, doseUnit: item.doseUnit }]);
  const set = await currentInteractionSet(tx);
  if (!set) throw new Error("medication: no interaction set is seeded");
  const [allergies, birthDate, pairs] = await Promise.all([patientActiveAllergies(tx, admission.patientId), repo.birthDateOf(tx, admission.patientId), interactionPairs(tx, set.id)]);
  const checks = composeChecks({
    item,
    allergies,
    rule: rules.get(`${item.genericId}|${body.route}|${item.doseUnit}`) ?? null,
    adult: isAdult(birthDate, hospitalDate(now)),
    others,
    pairs,
    body,
    startAt,
    now,
  });
  return { item, startAt, set, checks };
}

const checkAnswer = ({ item, set, checks }) => ({
  item: { id: item.id, code: item.code, name: item.brandName ?? item.genericName, genericId: item.genericId, genericName: item.genericName, strength: item.strength, form: item.form, doseUnit: item.doseUnit, highAlert: item.highAlert },
  allergy: checks.allergy,
  dose: { result: checks.dose.result, dailyDose: checks.dose.dailyDose === null || checks.dose.dailyDose === undefined ? null : Number(checks.dose.dailyDose), rule: checks.dose.rule },
  duplicate: checks.duplicate,
  interactions: checks.interactions,
  interactionSet: { version: set.version, status: set.status, provisional: set.status === "PROVISIONAL" },
  stopAt: checks.stopAt,
  needs: checks.needs,
});

/**
 * POST /admissions/:id/medication-orders/check (no write): the checks of the order as it would be saved. 404 outside the doctor's department;
 * 409 admission_not_in_ward; 422 not_in_formulary, validation_failed (start time).
 */
export async function checkOrder({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await careRowOr404(tx, id, caller, CARE.MEDICATION_ORDER);
    if (row.status !== "IN_WARD") throw notInWard(row.status);
    const others = await tx.$queryRaw`
      SELECT o.id::text AS id, o.generic_id::text AS "genericId", o.frequency::text AS frequency, o.status::text AS status, o.start_at AS "startAt", o.stop_at AS "stopAt",
             coalesce(i.brand_name, g.name) AS "itemName"
        FROM ip_med_order o JOIN drug_item i ON i.id = o.item_id JOIN drug_generic g ON g.id = o.generic_id
       WHERE o.admission_id = ${id}::uuid AND o.status IN ('PENDING_VERIFY', 'AWAITING_SECOND_CHECK', 'VERIFIED')`;
    return checkAnswer(await runChecks(tx, { patientId: row.patientId, encounterId: row.encounterId }, body, { now, others }));
  });
}

// ---- Saving

/**
 * Saves a checked order inside the caller's transaction (admission and encounter locked): finished courses of the same drug are closed, the
 * checks run against the other active orders (locked), the order and its findings are written. Returns the new order's id. 409
 * medicine_already_ordered { orderId }; 422 medication_reasons_required { problems }, not_in_formulary, validation_failed.
 */
async function saveOrder(tx, { admission, caller, body, now, replacesOrderId = null }) {
  const active = await repo.lockActiveOrders(tx, admission.id);
  const item = (await prescribableItems(tx, [body.itemId], { patientId: admission.patientId, encounterId: admission.encounterId })).get(body.itemId);
  if (!item) throw await notOrderable(tx, body.itemId);
  // A finished course of this drug (stop time passed, never stopped) would hold the one-active-order rule of the database: close it first.
  const others = [];
  for (const o of active) {
    const finished = o.frequency !== "STAT" && o.stopAt && new Date(o.stopAt).getTime() <= now.getTime();
    if (finished && o.genericId === item.genericId) {
      if ((await repo.stopOrder(tx, { id: o.id, reason: AUTO_CLOSE_REASON, version: o.version })) !== 1) throw stateChanged();
    } else others.push(o);
  }
  const { startAt, set, checks } = await runChecks(tx, admission, body, { now, others });
  if (checks.duplicate) {
    throw new HttpProblem(409, PROBLEM.MEDICINE_ALREADY_ORDERED, "Already ordered: stop the current order first, or use Change", { orderId: checks.duplicate.orderId });
  }
  if (checks.needs.length > 0) throw new HttpProblem(422, PROBLEM.MEDICATION_REASONS_REQUIRED, "Give the reasons the checks ask for", { problems: checks.needs });
  const orderId = await repo.insertOrder(tx, {
    admissionId: admission.id,
    encounterId: admission.encounterId,
    patientId: admission.patientId,
    orderedByStaffId: caller.staffId,
    itemId: item.id,
    genericId: item.genericId,
    highAlert: item.highAlert === true,
    dose: String(body.dose),
    doseUnit: item.doseUnit,
    route: body.route,
    frequency: body.frequency,
    startAt,
    days: body.days,
    stopAt: checks.stopAt,
    firstDoseNow: body.firstDoseNow,
    indication: body.indication,
    minIntervalHours: body.minIntervalHours,
    instructions: body.instructions,
    allergyCheck: checks.allergy.result,
    allergyOverrideReason: checks.allergy.result === "MATCH" ? body.allergyOverrideReason : null,
    doseCheck: checks.dose.result,
    doseRuleId: checks.dose.ruleId,
    doseOverrideReason: checks.dose.result === "OUT_OF_RANGE" ? body.doseOverrideReason : null,
    interactionSetId: set.id,
    replacesOrderId,
  });
  const reasons = new Map(body.interactionOverrides.map((o) => [o.otherOrderId, o.reason]));
  for (const f of checks.interactions) {
    await repo.insertFinding(tx, { orderId, otherOrderId: f.otherOrderId, interactionId: f.interactionId, severity: f.severity, overrideReason: f.severity === "MAJOR" ? reasons.get(f.otherOrderId) : null });
  }
  return orderId;
}

// ---- Views

const dayWindow = (now, query) => {
  const today = hospitalDate(now);
  const from = query?.from ?? addDays(today, -1);
  const to = query?.to ?? addDays(today, 1);
  return { fromDate: from, toDate: to, from: startOfHospitalDay(from).toISOString(), to: startOfHospitalDay(addDays(to, 1)).toISOString() };
};

/**
 * The admission's orders as MedicationOrder views (shared/contracts/medication.js header), inside the caller's transaction. `only` limits
 * it to one order id; `window` ({ from, to } ISO) adds the dose slots; the dispensing and charting parts add supply, records and the SOS facts
 * through medication.enrich.js.
 */
export async function loadViews(db, { row, caller, now, window = null, only = null }) {
  const all = await medicationOrdersOfAdmission(db, row.id);
  const rows = only ? all.filter((o) => o.id === only) : all;
  const ids = rows.map((o) => o.id);
  const [findings, times, supply, records, sos] = await Promise.all([
    medicationOrderFindings(db, ids),
    repo.frequencyTimes(db),
    supplyOf(db, ids, { now }),
    window ? recordsOf(db, ids, window) : new Map(),
    sosOf(db, rows, { now }),
  ]);
  const inWard = row.status === "IN_WARD";
  const mayOrder = inWard && holds(caller, CARE.MEDICATION_ORDER) && (await careRow(db, row.id, caller, CARE.MEDICATION_ORDER)) !== null;
  const mayAdminister = inWard && holds(caller, CARE.ADMINISTER) && (await careRow(db, row.id, caller, CARE.ADMINISTER)) !== null;
  const needsSubstances = rows.some((o) => o.allergyCheck === "MATCH");
  const allergies = needsSubstances ? await patientActiveAllergies(db, row.patientId) : [];
  return rows.map((o) => {
    const status = medicationOrderShownStatus(o, now);
    const active = ACTIVE_ORDER_STATUSES.includes(status);
    const s = supply.get(o.id);
    return medicationOrderView(o, {
      findings: findings.get(o.id),
      substances: o.allergyCheck === "MATCH" ? allergyMatches({ name: o.genericName, allergyTerms: o.allergyTerms }, allergies) : [],
      now,
      window,
      times,
      supply: s,
      sos: sos.get(o.id) ?? null,
      records: records.get(o.id) ?? new Map(),
      youCan: { stop: mayOrder && active, change: mayOrder && active, administer: mayAdminister && status === "VERIFIED" && !(o.frequency === "SOS" && new Date(o.startAt).getTime() > now.getTime()), return: mayAdminister && (s?.supplied ?? 0) > 0 },
    });
  });
}

/** GET /admissions/:id/medications?from=&to= (logged as an access to the admission): { admissionId, from, to, asOf, orders }. */
export async function getMedications({ prisma, ctx, caller, id, query, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await careRowOr404(tx, id, caller, CARE.CHART);
    await recordAccess(tx, "admission", id);
    const w = dayWindow(now, query);
    return { admissionId: id, from: w.fromDate, to: w.toDate, asOf: iso(now), orders: await loadViews(tx, { row, caller, now, window: { from: w.from, to: w.to } }) };
  });
}

/** GET /medication-times: the dose times the slot function reads, the due window, the shifts. */
export async function medicationTimes({ prisma, ctx }) {
  return withTx(prisma, ctx, async (tx) => ({
    times: await repo.frequencyTimes(tx),
    dueWindowMinutes: DUE_WINDOW_MINUTES,
    statDueAfterMinutes: STAT_DUE_AFTER_MINUTES,
    shifts: Object.entries(SHIFT_STARTS_MINUTES).map(([shift, minutes]) => ({ shift, startsAt: `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}` })),
  }));
}

// ---- Writes

async function viewOne(tx, { admissionId, orderId, caller, now }) {
  const row = await careRowOr404(tx, admissionId, caller, CARE.MEDICATION_ORDER);
  const w = dayWindow(now, null);
  const [order] = await loadViews(tx, { row, caller, now, window: { from: w.from, to: w.to }, only: orderId });
  return order;
}

/**
 * POST /admissions/:id/medication-orders (IK): { replayed, status, order }. 404 outside the doctor's department; 409 admission_not_in_ward,
 * allergies_not_reviewed, allergies_changed, medicine_already_ordered { orderId }; 422 medication_reasons_required { problems },
 * not_in_formulary, validation_failed.
 */
export async function placeOrder({ prisma, ctx, idem, caller, id, body, now, opd }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      if (!caller.staffId) throw problems.forbidden();
      const { locked } = await lockedCare(tx, id, { caller, code: CARE.MEDICATION_ORDER });
      await opd.assertAllergiesReviewed(tx, { id: locked.encounterId, patientId: locked.patientId });
      const orderId = await saveOrder(tx, { admission: locked, caller, body, now });
      return { status: 201, resourceId: orderId, admissionId: id };
    });
    const admissionId = out.admissionId ?? id;
    if (out.replayed) await recordAccess(tx, "admission", admissionId);
    return { replayed: out.replayed, status: out.status, order: await viewOne(tx, { admissionId, orderId: out.resourceId, caller, now }) };
  });
}

/** Stops order `orderId` (locks admission, then the order): 409 order_state_changed when it is not active, past its stop time, or its version moved. */
async function stopLocked(tx, { orderId, version, reason, now }) {
  const o = await repo.lockOrder(tx, orderId);
  if (!o) throw problems.notFound();
  const past = o.frequency !== "STAT" && o.stopAt && new Date(o.stopAt).getTime() <= now.getTime();
  if (!ACTIVE_ORDER_STATUSES.includes(o.status) || o.version !== version || past) throw stateChanged();
  if ((await repo.stopOrder(tx, { id: orderId, reason, version })) !== 1) throw stateChanged();
  return o;
}

/**
 * POST /medication-orders/:id/stop { version, reason }: the order, stopped. A pending order stopped never reaches the pharmacy; doses after the
 * stop are no longer due. 404 outside the doctor's department; 409 order_state_changed, admission_not_in_ward.
 */
export async function stopOrder({ prisma, ctx, caller, orderId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    if (!caller.staffId) throw problems.forbidden();
    const admissionId = await admissionIdOf(tx, "ip_med_order", orderId);
    if (!admissionId) throw problems.notFound();
    await lockedCare(tx, admissionId, { caller, code: CARE.MEDICATION_ORDER });
    await stopLocked(tx, { orderId, version: body.version, reason: body.reason, now });
    return { order: await viewOne(tx, { admissionId, orderId, caller, now }) };
  });
}

/**
 * POST /medication-orders/:id/change (IK) { version, ...the new order }: one transaction stops the old order (reason "Changed") and saves the new
 * one with all its checks. { replayed, status, order (the new one), stopped (the old one) }.
 */
export async function changeOrder({ prisma, ctx, idem, caller, orderId, body, now, opd }) {
  const { version, ...order } = body;
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      if (!caller.staffId) throw problems.forbidden();
      const admissionId = await admissionIdOf(tx, "ip_med_order", orderId);
      if (!admissionId) throw problems.notFound();
      const { locked } = await lockedCare(tx, admissionId, { caller, code: CARE.MEDICATION_ORDER });
      await opd.assertAllergiesReviewed(tx, { id: locked.encounterId, patientId: locked.patientId });
      await stopLocked(tx, { orderId, version, reason: CHANGED_REASON, now });
      const newId = await saveOrder(tx, { admission: locked, caller, body: order, now, replacesOrderId: orderId });
      return { status: 201, resourceId: newId, admissionId, stoppedId: orderId };
    });
    const [replaced] = await tx.$queryRaw`SELECT replaces_order_id::text AS id, admission_id::text AS "admissionId" FROM ip_med_order WHERE id = ${out.resourceId}::uuid`;
    if (out.replayed) await recordAccess(tx, "admission", replaced.admissionId);
    return {
      replayed: out.replayed,
      status: out.status,
      order: await viewOne(tx, { admissionId: replaced.admissionId, orderId: out.resourceId, caller, now }),
      stopped: await viewOne(tx, { admissionId: replaced.admissionId, orderId: replaced.id, caller, now }),
    };
  });
}
