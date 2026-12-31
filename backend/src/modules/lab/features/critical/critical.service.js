// Critical values (spec L7; workflows Lab 7). An entry opens when a test with a critical flag is verified and closes once,
// with a named recipient: the technician records who was told (a name, a role, how, when, with a read-back), or the
// ordering doctor acknowledges on their own screen. Overdue is computed from the times: nothing runs on a timer, and the
// escalation is a screen the medical superintendent and the pathologists look at (no message is pushed; that needs the job engine).
import { CRITICAL_ESCALATION_MINUTES, minutesOpen } from "@his/shared/lab-rules";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { decodeOffset, iso, pageOf, patientBrief, person } from "../../internal/lab-common.js";
import { criticalState } from "../reports/reports.service.js";
import { settleCriticalAlert } from "./critical.alerts.js";
import * as repo from "./critical.repo.js";

export const COMMUNICATION_SCOPE = "lab.critical_communication";
const LOCK_TIMEOUT = "5s";
const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;

/** The instant before which an entry still open is overdue at `now`. */
const cutoffAt = (now) => new Date(now.getTime() - CRITICAL_ESCALATION_MINUTES * 60_000).toISOString();

/** An entry as the screens show it (the answers' `entry`), from a repo row at `now`. */
export function toEntryView(r, now, today) {
  const status = criticalState(r.openedAt, r.closedAt, now);
  return {
    id: r.id,
    status,
    openedAt: iso(r.openedAt),
    ageMinutes: minutesOpen(r.openedAt, r.closedAt ?? now),
    testName: r.testName,
    parameter: r.parameterName,
    value: r.valueText,
    flag: r.flag,
    patient: patientBrief(r, today),
    doctor: { staffId: r.doctorStaffId, fullName: r.doctorName },
    inpatient: r.inpatient ?? null, // slice 19: { wardName, bedCode } for an inpatient's value
    verifiedBy: person(r.verifiedByStaffId, r.verifiedByName),
    closedAt: iso(r.closedAt),
    closedHow: r.closedHow,
    recipient: r.closedHow === "COMMUNICATION" ? { name: r.toName, role: r.toRole, how: r.how, toldAt: iso(r.toldAt), readBack: r.readBack === true } : null,
  };
}

/** POST /lab/critical/search { status, cursor }: { entries, overdueCount, nextCursor }. */
export async function searchCritical({ prisma, status, cursor, now, today }) {
  const offset = decodeOffset(cursor);
  const cutoff = cutoffAt(now);
  const { rows, nextCursor } = pageOf(await repo.entryPage(prisma, { status, cutoff, offset, limit: 51 }), offset);
  return { entries: rows.map((r) => toEntryView(r, now, today)), overdueCount: await repo.overdueCount(prisma, cutoff), nextCursor };
}

/**
 * POST /lab/critical/:id/communication: { replayed, status, entry }. 404; 409 critical_closed; 422 validation (toldAt in the future
 * or before the entry opened).
 */
export async function communicate({ prisma, ctx, idem, id, body, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const e = await repo.lockEntry(tx, id);
      if (!e) throw problems.notFound();
      if (e.closedAt) throw new HttpProblem(409, PROBLEM.CRITICAL_CLOSED, "This critical value is already closed");
      if (body.toldAt !== undefined) {
        const told = new Date(body.toldAt);
        if (told.getTime() > now.getTime()) throw problems.validation([{ field: "toldAt", message: "The time told cannot be in the future" }]);
        if (told.getTime() < e.openedAt.getTime()) throw problems.validation([{ field: "toldAt", message: "The time told cannot be before the critical value opened" }]);
      }
      const changed = await repo.closeByCommunication(tx, { id, toName: body.toName, toRole: body.toRole, how: body.how, toldAt: body.toldAt ?? null });
      if (changed !== 1) throw new Error("communicate: the locked entry did not change");
      await settleCriticalAlert(tx, id, now);
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, entry: toEntryView(await repo.entryById(tx, id), now, today) };
  });
}

/** POST /lab/critical/:id/acknowledge: { entry }. 404; 403 not_ordering_doctor; 409 critical_closed. */
export async function acknowledge({ prisma, ctx, id, staffId, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const e = await repo.lockEntry(tx, id, staffId);
    if (!e) throw problems.notFound();
    // An inpatient's value (slice 19): the ordering doctor, the consultant or any doctor of the department with inpatient.order.place.
    if (!staffId || (staffId !== (e.emergencyDoctorStaffId ?? e.doctorStaffId) && e.ipdMay !== true)) throw new HttpProblem(403, PROBLEM.NOT_ORDERING_DOCTOR, "Only the doctor who ordered the test acknowledges its critical value");
    if (e.closedAt) throw new HttpProblem(409, PROBLEM.CRITICAL_CLOSED, "This critical value is already closed");
    if ((await repo.closeByAcknowledgement(tx, id)) !== 1) throw new Error("acknowledge: the locked entry did not change");
    await settleCriticalAlert(tx, id, now);
    return { entry: toEntryView(await repo.entryById(tx, id), now, today) };
  });
}
