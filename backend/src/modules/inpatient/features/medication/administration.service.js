// Charting a dose (slice 20, M7) and entering a record in error. A ward nurse of the patient's ward charts; every rule is decided here from
// the database's rows, never from the screen: the wristband code against the patient's UHID, the label against a live dispensed line of THIS
// order, the dose time against the order's real slots, the timing window, the SOS interval, the units left, the 2-hour back entry, and a
// MISSED close only for a slot already missed. ip_med_administration_guard (HIS28) repeats them. Lock order: Idempotency-Key, admission,
// encounter, the order FOR UPDATE, then (in the guard) the label's line. No money anywhere.
import {
  WRONG_MEDICINE_TEXT,
  WRONG_PATIENT_TEXT,
  NO_UNITS_LEFT_TEXT,
  administeredAtProblem,
  hasUnitsFor,
  isSlotOf,
  parseLabelCode,
  slotState,
  sosIntervalOk,
  timingReasonNeeded,
} from "@his/shared/medication-rules";
import { PROBLEM } from "@his/shared/problems";
import { dispenseLinesOfOrders, wardLineById, wardLineByLabelCode } from "#modules/pharmacy/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { iso, lockTimeout } from "../../internal/common.js";
import { CARE, admissionIdOf, careRowOr404, lockedCare } from "../../internal/ward-care.js";
import { requireStaff } from "../nursing/observations.service.js";
import * as repo from "./administration.repo.js";
import { toRecord } from "./administration.views.js";
import { loadViews } from "./medication.service.js";
import * as medRepo from "./medication.repo.js";

export const ADMINISTER_SCOPE = "inpatient.administer_medication";

const wrongPatient = () => new HttpProblem(409, PROBLEM.WRONG_PATIENT, WRONG_PATIENT_TEXT);
const wrongMedicine = () => new HttpProblem(409, PROBLEM.WRONG_MEDICINE, WRONG_MEDICINE_TEXT);

/** The order's end for slot purposes: its stop time or the moment it was stopped, whichever is first. */
const endOf = (o) => {
  if (o.frequency === "STAT") return null;
  const ends = [o.stopAt, o.stoppedAt].filter(Boolean).map((d) => new Date(d).getTime());
  return ends.length === 0 ? null : iso(new Date(Math.min(...ends)));
};

const noUnits = () => new HttpProblem(409, PROBLEM.NO_UNITS_LEFT, NO_UNITS_LEFT_TEXT);
const holdsDose = (found, order) => hasUnitsFor({ supplied: found.supplied, givenMilli: found.givenMilli, returned: found.returned, dose: Number(order.dose), doseUnit: order.doseUnit });

/**
 * The scan and timing checks of a GIVEN dose against the order; throws the blocking problems. Every code that WAS scanned must match, override
 * or not: an override stands in for the scan that could not be made (ML-1). A dose on an override is still counted against a line (ML-3): the
 * scanned label's, else the order's oldest live line that holds the dose.
 */
async function checkGiven(tx, { order, body, admissionId, atIso }) {
  const override = body.scanOverrideReason !== null;
  if (!override && (body.wristbandCode === null || body.labelCode === null)) {
    throw new HttpProblem(422, PROBLEM.SCAN_REQUIRED, "Scan the wristband and the medicine label, or say why you cannot");
  }
  if (body.wristbandCode !== null && body.wristbandCode !== order.uhid) throw wrongPatient();
  let found = null;
  if (body.labelCode !== null) {
    found = await wardLineByLabelCode(tx, parseLabelCode(body.labelCode));
    if (!found) throw wrongMedicine();
    if (found.line.admissionId !== admissionId) throw wrongPatient();
    if (found.line.orderId !== order.id || found.cancelled) throw wrongMedicine();
  }
  if (found) {
    if (!holdsDose(found, order)) throw noUnits();
  } else if (override) {
    let held = false;
    for (const l of (await dispenseLinesOfOrders(tx, [order.id])).get(order.id)) {
      if (l.cancelled) continue;
      const f = await wardLineById(tx, l.id);
      if (f && holdsDose(f, order)) {
        held = true;
        break;
      }
    }
    if (!held) throw noUnits();
  }
  if (order.frequency === "SOS") {
    if (atIso < iso(order.startAt) || (order.stopAt && atIso >= iso(order.stopAt))) {
      throw new HttpProblem(409, PROBLEM.ORDER_NOT_VERIFIED, "A when-needed dose is charted only within its order's course");
    }
    const last = await repo.lastGivenAt(tx, order.id);
    if (!sosIntervalOk({ lastGivenAt: last ? iso(last) : null, minIntervalHours: order.minIntervalHours, at: atIso }) && body.timingReason === null) {
      throw new HttpProblem(409, PROBLEM.WRONG_TIME, "Sooner than the least hours between doses: give a reason", { reason: "TOO_SOON" });
    }
  } else {
    const need = timingReasonNeeded({ scheduledFor: body.scheduledFor, frequency: order.frequency, at: atIso });
    if (need && body.timingReason === null) {
      throw new HttpProblem(409, PROBLEM.WRONG_TIME, need === "GIVEN_EARLY" ? "Outside the time for this dose (early): give a reason" : "Outside the time for this dose (late): give a reason", { reason: need === "GIVEN_EARLY" ? "EARLY" : "LATE" });
    }
  }
}

/**
 * POST /medication-orders/:id/administrations (IK): { replayed, status, administration, order }. 404 outside the nurse's ward; 409
 * admission_not_in_ward, order_not_verified, slot_already_charted { administrationId }, wrong_patient, wrong_medicine, wrong_time { reason }, no_units_left,
 * invalid_state (MISSED for a slot not yet missed); 422 not_a_dose_time, scan_required, validation_failed (administeredAt).
 */
export async function administer({ prisma, ctx, idem, caller, orderId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const admissionId = await admissionIdOf(tx, "ip_med_order", orderId);
      if (!admissionId) throw problems.notFound();
      await lockedCare(tx, admissionId, { caller, code: CARE.ADMINISTER });
      const order = await repo.lockOrderForCharting(tx, orderId);
      if (!order) throw problems.notFound();
      const scheduledFor = body.scheduledFor === null ? null : iso(body.scheduledFor);
      // A stopped order still takes a record for a dose time before its stop (it was listed as due): the guard says the same.
      const wasVerified = order.verifiedAt !== null && (!order.highAlert || order.secondCheckedAt !== null);
      const beforeStop = order.status === "STOPPED" && wasVerified && scheduledFor !== null && order.stoppedAt && new Date(scheduledFor).getTime() < new Date(order.stoppedAt).getTime();
      if (order.status !== "VERIFIED" && !beforeStop) throw new HttpProblem(409, PROBLEM.ORDER_NOT_VERIFIED, "Only a verified order, and for a stopped one a dose time before its stop, can be charted");
      const times = await medRepo.frequencyTimes(tx);
      if (order.frequency === "SOS") {
        if (scheduledFor !== null || body.outcome !== "GIVEN") throw new HttpProblem(422, PROBLEM.NOT_A_DOSE_TIME, "A when-needed order has no dose times: chart a given dose with no time");
      } else if (scheduledFor === null || !isSlotOf({ frequency: order.frequency, startAt: iso(order.startAt), stopAt: endOf(order), firstDoseNow: order.firstDoseNow }, scheduledFor, times)) {
        throw new HttpProblem(422, PROBLEM.NOT_A_DOSE_TIME, "That time is not a dose time of this order");
      }
      const atIso = body.administeredAt === null ? iso(now) : iso(body.administeredAt);
      const timeProblem = administeredAtProblem(atIso, now);
      if (timeProblem) {
        throw problems.validation([{ field: "administeredAt", message: timeProblem === "in_future" ? "Enter a time that is not in the future" : "Doses are charted within 2 hours of being given" }]);
      }
      if (scheduledFor !== null) {
        const existing = await repo.activeRecordOfSlot(tx, orderId, scheduledFor);
        if (existing) throw new HttpProblem(409, PROBLEM.SLOT_ALREADY_CHARTED, "This dose is already charted", { administrationId: existing.id });
      }
      if (body.outcome === "GIVEN") await checkGiven(tx, { order, body: { ...body, scheduledFor }, admissionId, atIso });
      if (body.outcome === "MISSED" && slotState({ scheduledFor, frequency: order.frequency, now }) !== "MISSED") {
        throw new HttpProblem(409, PROBLEM.INVALID_STATE, "A dose is closed as missed only after its shift has ended", { status: "NOT_MISSED" });
      }
      const given = body.outcome === "GIVEN";
      const id = await repo.insertRecord(tx, {
        orderId,
        admissionId,
        encounterId: order.encounterId,
        patientId: order.patientId,
        scheduledFor,
        outcome: body.outcome,
        administeredAt: atIso,
        recordedByStaffId: caller.staffId,
        wristbandCode: given ? body.wristbandCode : null,
        labelCode: given && body.labelCode !== null ? (parseLabelCode(body.labelCode) ?? body.labelCode) : null,
        scanOverrideReason: given ? body.scanOverrideReason : null,
        scanOverrideNote: given ? body.scanOverrideNote : null,
        timingReason: given ? body.timingReason : null,
        timingNote: given ? body.timingNote : null,
        heldReason: body.outcome === "HELD" ? body.heldReason : null,
        note: body.outcome === "GIVEN" ? null : (body.note ?? null),
      });
      return { status: 201, resourceId: id, admissionId };
    });
    const admissionId = out.admissionId ?? (await repo.admissionOfRecord(tx, out.resourceId)).admissionId;
    if (out.replayed) await recordAccess(tx, "admission", admissionId);
    return { replayed: out.replayed, status: out.status, administration: toRecord(await repo.recordRow(tx, out.resourceId)), order: await orderView(tx, { admissionId, orderId, caller, now }) };
  });
}

async function orderView(tx, { admissionId, orderId, caller, now }) {
  const row = await careRowOr404(tx, admissionId, caller, CARE.ADMINISTER);
  const from = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  const to = new Date(now.getTime() + 24 * 3_600_000).toISOString();
  const [order] = await loadViews(tx, { row, caller, now, window: { from, to }, only: orderId });
  return order;
}

/**
 * POST /medication-administrations/:id/entered-in-error { version, reason } by a nurse of the ward: { administration }. 409 entry_in_error when it
 * already is; 409 conflict when its version moved. A GIVEN dose entered in error does not put units back.
 */
export async function enterInError({ prisma, ctx, caller, id, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const found = await repo.admissionOfRecord(tx, id);
    if (!found) throw problems.notFound();
    await lockedCare(tx, found.admissionId, { caller, code: CARE.ADMINISTER });
    const current = await repo.recordRow(tx, id); // read again under the admission lock
    if (current.status !== "ACTIVE") throw new HttpProblem(409, PROBLEM.ENTRY_IN_ERROR, "This entry was already marked as entered in error");
    if (current.version !== body.version) throw problems.conflict();
    if ((await repo.markInError(tx, { id, reason: body.reason, version: body.version })) !== 1) throw problems.conflict();
    return { administration: toRecord(await repo.recordRow(tx, id)) };
  });
}
