// The hourly ICU chart (slice 23, I2): one entry = an observation (vitals, early-warning score, the 2-hour back-entry rule) + its ICU row + its
// intake and output lines, written in one transaction through the nursing code; entered in error all together. Lock order: Idempotency-Key,
// admission FOR UPDATE, encounter FOR UPDATE. The guards (HIS27 for the observation and the fluid lines, HIS31 for the ICU row) are the backstop.
import { ICU_FLOWSHEET_HOURS, ICU_FLOWSHEET_MAX_HOURS_BACK, gcsTotal, icuHourlyDue, meanArterialPressure, ventModeNeedsEpisode } from "@his/shared/icu-rules";
import { observedAtProblem, scoreObservation } from "@his/shared/ews-rules";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { iso, lockTimeout } from "../../internal/common.js";
import { CARE, careRow, careRowOr404, lockedCare } from "../../internal/ward-care.js";
import { loadScale, scaleView } from "../nursing/scale.js";
import { requireStaff } from "../nursing/observations.service.js";
import * as repo from "./icu-chart.repo.js";
import { toIcuEntry } from "./icu-chart.views.js";

export const ICU_ENTRY_SCOPE = "inpatient.icu_entry";
export const ICU_RECORD = "inpatient.icu.chart.record";

const timeProblem = {
  FUTURE: () => new HttpProblem(422, PROBLEM.OBSERVATION_IN_FUTURE, "Enter a time that is not in the future"),
  TOO_OLD: () => new HttpProblem(422, PROBLEM.OBSERVATION_TOO_OLD, "Observations are entered within 2 hours of being taken"),
  BEFORE_ARRIVAL: () => new HttpProblem(422, PROBLEM.OBSERVATION_BEFORE_ARRIVAL, "The patient had not reached the ward at that time"),
};

/** The ICU entry as the answer shows it (with its intake and output lines). */
async function entryView(db, id) {
  const r = await repo.entryRow(db, id);
  if (!r) throw problems.notFound();
  return toIcuEntry(r, await repo.fluidsOfEntries(db, [id]));
}

/** GET /admissions/:id/icu?to=: the 24-hour flowsheet. Logged as an access to the admission's chart. */
export async function flowsheet({ prisma, ctx, caller, id, query, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await careRowOr404(tx, id, caller, CARE.CHART);
    await recordAccess(tx, "admission", id);
    const defaulted = query.to === undefined;
    const to = defaulted ? now : new Date(query.to);
    if (to.getTime() < now.getTime() - ICU_FLOWSHEET_MAX_HOURS_BACK * 3_600_000) {
      throw problems.validation([{ field: "to", message: "The flowsheet goes back 14 days at most" }]);
    }
    const from = new Date(to.getTime() - ICU_FLOWSHEET_HOURS * 3_600_000);
    const queryTo = defaulted ? new Date(now.getTime() + 3 * 60_000).toISOString() : to.toISOString(); // the default window includes the clock allowance
    const [rows, facts, unit, scale, mayRecord] = await Promise.all([
      repo.entriesBetween(tx, id, from.toISOString(), queryTo),
      repo.entryFacts(tx, id, from.toISOString()),
      repo.currentUnit(tx, id),
      loadScale(tx),
      careRow(tx, id, caller, ICU_RECORD),
    ]);
    const fluids = await repo.fluidsOfEntries(tx, rows.map((r) => r.id));
    const inIcuBed = row.status === "IN_WARD" && unit !== null && unit.kind === "ICU";
    const due = inIcuBed ? icuHourlyDue({ lastEntryAt: facts.last, arrivedInUnitAt: unit.arrivedAt, now }) : { dueAt: null, overdue: false, overdueSince: null };
    return {
      admissionId: id,
      from: from.toISOString(),
      to: to.toISOString(),
      inIcuBed,
      hasEntries: facts.total > 0,
      unit: inIcuBed ? { id: unit.unitId, name: unit.unitName } : null,
      entries: rows.map((r) => toIcuEntry(r, fluids.filter((f) => f.entryId === r.id))),
      hasEarlier: facts.earlier > 0 && from.getTime() >= now.getTime() - ICU_FLOWSHEET_MAX_HOURS_BACK * 3_600_000, // the window before this one ends at `from`
      hourly: { dueAt: iso(due.dueAt), overdue: due.overdue, overdueSince: iso(due.overdueSince), lastEntryAt: iso(facts.last) },
      scale: scaleView(scale),
      youCan: { record: inIcuBed && mayRecord !== null },
    };
  });
}

/** The ICU columns of the body: MAP and the GCS total computed here (the guard checks them against the observation's pressures). */
function icuColumns(body) {
  const g = gcsTotal({ gcsEye: body.gcsEye, gcsVerbal: body.gcsVerbal, gcsMotor: body.gcsMotor });
  return {
    meanArterialPressure: meanArterialPressure(body.systolicBp, body.diastolicBp),
    cvpCmH2o: body.cvpCmH2o,
    gcsEye: g ? body.gcsEye : null,
    gcsVerbal: g && body.gcsVerbal !== "T" ? body.gcsVerbal : null,
    gcsVerbalT: g !== null && body.gcsVerbal === "T",
    gcsMotor: g ? body.gcsMotor : null,
    gcsTotal: g ? g.total : null,
    pupilLeftMm: body.pupilLeftMm,
    pupilLeftReaction: body.pupilLeftReaction,
    pupilRightMm: body.pupilRightMm,
    pupilRightReaction: body.pupilRightReaction,
    rass: body.rass,
    ventMode: body.ventMode,
    fio2: body.fio2,
    peep: body.peep,
    setRate: body.setRate,
    tidalVolumeMl: body.tidalVolumeMl,
    peakPressure: body.peakPressure,
    glucoseMgDl: body.glucoseMgDl,
    infusions: body.infusions,
  };
}

/**
 * POST /admissions/:id/icu-entries (IK): { replayed, status, entry }. 404 outside the caller's unit; 409 admission_not_in_ward /
 * icu_chart_not_icu_bed / no_ventilator_episode; 422 observation_in_future / observation_too_old / observation_before_arrival.
 */
export async function recordEntry({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { row, locked } = await lockedCare(tx, id, { caller, code: ICU_RECORD });
      const unit = await repo.currentUnit(tx, id);
      if (!unit || unit.kind !== "ICU") throw new HttpProblem(409, PROBLEM.ICU_CHART_NOT_ICU_BED, "The patient is not in an ICU bed, so there is no hourly ICU chart");
      const problem = observedAtProblem({ observedAt: body.observedAt, recordedAt: now, arrivedAt: row.wardArrivedAt });
      if (problem) throw timeProblem[problem]();
      if (ventModeNeedsEpisode(body.ventMode) && !(await repo.ventilatorInPlace(tx, id, body.observedAt))) {
        throw new HttpProblem(409, PROBLEM.NO_VENTILATOR_EPISODE, "Record the ventilator under Devices before charting a ventilator mode");
      }
      const scale = await loadScale(tx);
      const score = scoreObservation(body, scale);
      const obsId = await repo.insertObservation(tx, {
        admissionId: id,
        encounterId: locked.encounterId,
        patientId: locked.patientId,
        observedAt: body.observedAt,
        recordedByStaffId: caller.staffId,
        body,
        scaleVersionId: scale.id,
        score,
        icuEntry: true,
      });
      await repo.insertIcuRow(tx, { id: obsId, admissionId: id, patientId: locked.patientId, observedAt: body.observedAt, row: icuColumns(body) });
      for (const line of body.fluids) {
        await repo.insertFluid(tx, { admissionId: id, encounterId: locked.encounterId, patientId: locked.patientId, observedAt: body.observedAt, recordedByStaffId: caller.staffId, body: line });
      }
      return { status: 201, resourceId: obsId };
    });
    if (out.replayed) await recordAccess(tx, "admission", id);
    return { replayed: out.replayed, status: out.status, entry: await entryView(tx, out.resourceId) };
  });
}

/** POST /icu-entries/:id/entered-in-error { version, reason }: { entry }. The observation, the ICU row and the intake and output lines together. */
export async function enterEntryInError({ prisma, ctx, caller, id, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const admissionId = await repo.admissionOfEntry(tx, id);
    if (!admissionId) throw problems.notFound();
    await lockedCare(tx, admissionId, { caller, code: ICU_RECORD });
    const current = await repo.entryRow(tx, id); // read again under the admission lock
    if (current.status !== "ACTIVE") throw new HttpProblem(409, PROBLEM.ENTRY_IN_ERROR, "This entry was already marked as entered in error");
    if (current.version !== body.version) throw problems.conflict();
    if ((await repo.markObservationInError(tx, id, body.reason)) !== 1) throw problems.conflict();
    await repo.markRowAndFluidsInError(tx, id, body.reason);
    return { entry: await entryView(tx, id) };
  });
}
