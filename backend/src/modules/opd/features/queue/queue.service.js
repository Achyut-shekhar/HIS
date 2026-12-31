// The doctor's queue and every doctor's queue (spec slice 3, section 4), and
// the doctor's two steps: call the patient in (WAITING -> IN_CONSULTATION)
// and finish (IN_CONSULTATION -> COMPLETED). Only the visit's own doctor may
// take either step: the visit is looked up by id AND the signed-in user's
// staff record, so anyone else's visit is a 404 (its existence is not
// revealed); the trigger encounter_guard (HIS11) refuses the move for any
// other user as well. Both steps only on the visit's own day (an earlier
// day's visit is 409 invalid_state; the trigger compares with the database's
// hospital date). Finishing needs a signed note (slice 4) and an outcome (slice 7).
//
// "Today" and the waiting minutes are the app clock's.
import { visitDayState } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { loadVisitView, patientOf, tokenOf } from "../../internal/visit-view.js";
import { hasSignedConsultationNote } from "../consultation/consultation.service.js";
import { hasOutcome } from "../outcome/outcome.service.js";
import { minutesSince } from "../visits/visits.policy.js";
import { lockVisit, moveVisit, OPD_LOCK_TIMEOUT, refuseEmergency } from "../visits/visits.service.js";
import * as repo from "./queue.repo.js";

/** The most visits one doctor's queue lists. */
export const MAX_QUEUE = 500;

/** GET /opd/queue/mine: the signed-in doctor's visits of today. A user without a staff record has none. */
export async function myQueue(prisma, { staffId, today, now }) {
  const rows = staffId ? await repo.queueOf(prisma, { doctorStaffId: staffId, serviceDate: today, limit: MAX_QUEUE }) : [];
  return {
    serviceDate: today,
    visits: rows.map((r) => ({
      id: r.id,
      visitNo: r.visitNo,
      version: r.version,
      status: r.status,
      visitType: r.visitType,
      token: tokenOf(r),
      patient: patientOf(r, today),
      service: { id: r.serviceId, name: r.serviceName },
      times: { calledAt: r.calledAt?.toISOString() ?? null, completedAt: r.completedAt?.toISOString() ?? null },
      waitingMinutes: r.status === "WAITING" ? minutesSince(r.tokenIssuedAt, now) : null,
      vitalsFlagged: r.vitalsFlagged === true,
      vitalsNoRange: r.vitalsNoRange === true,
      serviceDate: r.serviceDate,
      carriedOver: r.serviceDate < today,
      dayState: visitDayState(r, today),
      // Slice 18: a visit checked in from an appointment carries its slot (no phone, no caller).
      appointment: r.appointmentId ? { slotStart: r.appointmentSlot } : null,
    })),
  };
}

/** GET /opd/queues: per doctor, today's counts and the longest current wait. No patient data. */
export async function allQueues(prisma, { today, now }) {
  const [rows, booked] = await Promise.all([repo.queuesOfDay(prisma, today), repo.appointmentsOfDay(prisma, today)]);
  const key = (r) => `${r.doctorStaffId}/${r.departmentId}`;
  const byKey = new Map(booked.map((b) => [key(b), b]));
  const doctors = rows.map((r) => {
    const b = byKey.get(key(r));
    byKey.delete(key(r));
    return {
      doctor: { staffId: r.doctorStaffId, fullName: r.doctorName },
      department: { id: r.departmentId, name: r.departmentName },
      waiting: r.waiting,
      inConsultation: r.inConsultation,
      completed: r.completed,
      longestWaitMinutes: r.oldestWaitingSince ? minutesSince(r.oldestWaitingSince, now) : null,
      appointmentsBooked: b?.booked ?? 0,
      appointmentsCheckedIn: b?.checkedIn ?? 0,
    };
  });
  // Doctors with appointments today but no visit yet (slice 18).
  for (const b of byKey.values()) {
    doctors.push({
      doctor: { staffId: b.doctorStaffId, fullName: b.doctorName },
      department: { id: b.departmentId, name: b.departmentName },
      waiting: 0,
      inConsultation: 0,
      completed: 0,
      longestWaitMinutes: null,
      appointmentsBooked: b.booked,
      appointmentsCheckedIn: b.checkedIn,
    });
  }
  doctors.sort((a, b) => a.department.name.localeCompare(b.department.name) || a.doctor.fullName.localeCompare(b.doctor.fullName) || a.doctor.staffId.localeCompare(b.doctor.staffId));
  return { serviceDate: today, doctors };
}

const STEP = Object.freeze({
  call: { from: "WAITING", to: "IN_CONSULTATION", title: "Only a waiting patient can be called in" },
  finish: { from: "IN_CONSULTATION", to: "COMPLETED", title: "Only a visit in consultation can be finished" },
});

/** POST /opd/visits/:id/call and /finish: the visit after the step. */
export async function stepVisit({ prisma, ctx, step, staffId, id, body, today, withAmount }) {
  const { from, to, title } = STEP[step];
  return withTx(prisma, ctx, async (tx) => {
    if (!staffId) throw problems.notFound();
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${OPD_LOCK_TIMEOUT}, true)`;
    const v = await lockVisit(tx, id, { doctorStaffId: staffId });
    if (!v) throw problems.notFound();
    refuseEmergency(v); // an emergency case is taken and disposed on the emergency screens
    if (v.status !== from) throw new HttpProblem(409, PROBLEM.INVALID_STATE, title, { status: v.status });
    if (step === "call" && v.serviceDate !== today) {
      throw new HttpProblem(409, PROBLEM.VISIT_DAY_ENDED, "This visit's day has ended: it can no longer be called in", { status: v.status });
    }
    if (step === "finish" && !(await hasSignedConsultationNote(tx, v.id))) {
      throw new HttpProblem(409, PROBLEM.NOTE_NOT_SIGNED, "Sign the consultation note before finishing the visit");
    }
    if (step === "finish" && !(await hasOutcome(tx, v.id))) {
      throw new HttpProblem(409, PROBLEM.OUTCOME_REQUIRED, "Record the outcome of the visit before finishing it");
    }
    if (v.version !== body.version) throw problems.conflict();
    const changed = await moveVisit(tx, { id: v.id, version: v.version, status: to });
    if (changed !== 1) throw new Error("stepVisit: the locked visit did not change");
    return loadVisitView(tx, v.id, { today, withAmount });
  });
}
