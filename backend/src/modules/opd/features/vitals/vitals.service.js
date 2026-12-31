// OPD vitals service (Phase 1 slice 4, C2/C3/C9): worklist, visit vitals
// with ACCESS logging, recording vitals with server BMI and flags against the
// active vital range set, and marking a set entered in error.
import { vitalsToStored } from "@his/shared/contracts/clinical";
import { PROBLEM } from "@his/shared/problems";
import { bmiTenths } from "@his/shared/vitals";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { patientOf, tokenOf } from "../../internal/visit-view.js";
import { lockVisit, OPD_LOCK_TIMEOUT } from "../visits/visits.service.js";
import {
  completedAgeYears,
  flagsForStored,
  rangesMapForAge,
  toRangeSummary,
  toVitalsSetView,
  vitalsNoRange,
  vitalsOutOfRange,
} from "./vitals.policy.js";
import * as repo from "./vitals.repo.js";

export const RECORD_VITALS_SCOPE = "opd.vitals_record";

/** GET /opd/vitals/worklist: today's WAITING and IN_CONSULTATION visits grouped by doctor in token order. */
export async function vitalsWorklist(prisma, { today }) {
  const [{ rangeSet }, rows] = await Promise.all([repo.findActiveRangeSet(prisma, today), repo.worklistVisits(prisma, today)]);
  const byDoctor = new Map();
  for (const r of rows) {
    if (!byDoctor.has(r.doctorStaffId)) {
      byDoctor.set(r.doctorStaffId, {
        doctor: { staffId: r.doctorStaffId, fullName: r.doctorName },
        department: { id: r.departmentId, name: r.departmentName },
        visits: [],
      });
    }
    byDoctor.get(r.doctorStaffId).visits.push({
      id: r.id,
      version: r.version,
      status: r.status,
      token: tokenOf(r),
      visitType: r.visitType,
      patient: patientOf(r, today),
      vitals: {
        count: r.vitalsCount,
        lastRecordedAt: r.lastRecordedAt ? r.lastRecordedAt.toISOString() : null,
        outOfRange: vitalsOutOfRange(r.lastFlags),
        noRange: vitalsNoRange(r.lastFlags),
      },
    });
  }
  return {
    serviceDate: today,
    rangeSet: toRangeSummary(rangeSet, { includeEffectiveFrom: true }),
    doctors: [...byDoctor.values()],
  };
}

/** GET /opd/visits/:id/vitals: the visit's vitals sets, ranges in force for patient's age, logged as opened. */
export async function getVisitVitals({ prisma, ctx, visitId, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const visit = await repo.findVisitForVitals(tx, visitId);
    if (!visit) throw problems.notFound();
    const [{ rangeSet, ranges }, sets] = await Promise.all([repo.findActiveRangeSet(tx, today), repo.listVitalsSets(tx, visitId)]);
    const ageYears = completedAgeYears(visit.birthDate, today);
    // C9: log the vitals themselves (the latest set, any status) once there are some; the visit otherwise.
    if (sets.length > 0) await recordAccess(tx, "vitals", sets[0].id);
    else await recordAccess(tx, "encounter", visit.id);
    return {
      visit: {
        id: visit.id,
        status: visit.status,
        serviceDate: visit.serviceDate,
        token: tokenOf(visit),
        doctor: visit.doctorStaffId === null ? null : { staffId: visit.doctorStaffId, fullName: visit.doctorName },
        patient: patientOf(visit, today),
      },
      ageYears,
      rangeSet: toRangeSummary(rangeSet, { includeEffectiveFrom: true }),
      ranges: rangesMapForAge(ranges, ageYears),
      sets: sets.map(toVitalsSetView),
    };
  });
}

/**
 * Records a vitals set for the visit inside the caller's transaction, the visit already locked (the emergency triage
 * records its vitals with it): BMI and flags are computed here. Its id. 409 invalid_state unless WAITING or IN_CONSULTATION.
 */
export async function recordVitalsIn(tx, { visitId, body, today }) {
  const visit = await repo.findVisitForVitals(tx, visitId);
  if (visit.status !== "WAITING" && visit.status !== "IN_CONSULTATION") {
    throw new HttpProblem(409, PROBLEM.INVALID_STATE, "Vitals are recorded only while a patient is waiting or with the doctor", { status: visit.status });
  }
  const stored = vitalsToStored(body);
  const bmi = bmiTenths(stored.weightG, stored.heightMm);
  const ageYears = completedAgeYears(visit.birthDate, today);
  const { rangeSet, ranges } = await repo.findActiveRangeSet(tx, today);
  const flags = flagsForStored({ ...stored, bmiTenths: bmi }, ageYears, ranges);
  const created = await repo.insertVitals(tx, {
    encounterId: visit.id,
    heightMm: stored.heightMm,
    weightG: stored.weightG,
    bmiTenths: bmi,
    systolic: stored.systolic,
    diastolic: stored.diastolic,
    pulse: stored.pulse,
    temperatureCTenths: stored.temperatureCTenths,
    spo2: stored.spo2,
    ageYears,
    vitalRangeSetId: rangeSet?.id ?? null,
    flags,
  });
  return created.id;
}

/** POST /opd/visits/:id/vitals: records a vitals set (Idempotency-Key); computes BMI and flags server-side. */
export async function recordVitals({ prisma, ctx, idem, visitId, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${OPD_LOCK_TIMEOUT}, true)`;
      const locked = await lockVisit(tx, visitId);
      if (!locked) throw problems.notFound();
      const id = await recordVitalsIn(tx, { visitId, body, today });
      return { status: 201, resourceId: id };
    });
    const row = await repo.findVitalsSetById(tx, out.resourceId);
    return { replayed: out.replayed, status: out.status, vitals: toVitalsSetView(row) };
  });
}

/** POST /opd/vitals/:id/entered-in-error: marks an active vitals set entered in error with reason and version. */
export async function vitalsEnteredInError({ prisma, ctx, vitalsId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${OPD_LOCK_TIMEOUT}, true)`;
    const existing = await repo.findVitalsState(tx, vitalsId);
    if (!existing) throw problems.notFound();
    const visit = await lockVisit(tx, existing.encounterId);
    if (visit?.edDeparted === true) throw new HttpProblem(409, PROBLEM.ED_CASE_CLOSED, "This case has been handed over: nothing about it changes any more");
    const fresh = await repo.findVitalsState(tx, vitalsId);
    if (!["WAITING", "IN_CONSULTATION", "COMPLETED"].includes(fresh.encounter.status)) {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "Vitals can be marked entered in error only on a visit that is open or finished", {
        status: fresh.encounter.status,
      });
    }
    if (fresh.status !== "ACTIVE") {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "These vitals were already marked entered in error", { status: fresh.status });
    }
    if (fresh.version !== body.version) throw problems.conflict();
    const changed = await repo.markVitalsInError(tx, { id: vitalsId, reason: body.reason, version: fresh.version });
    if (changed !== 1) throw problems.conflict();
    const row = await repo.findVitalsSetById(tx, vitalsId);
    return toVitalsSetView(row);
  });
}
