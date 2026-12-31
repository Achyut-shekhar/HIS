// Critical findings (spec R7; "phoned and logged as in the lab"). An entry opens when a report marked critical is released and closes
// once, with a named recipient: the radiologist records who was told (a name, a role, how, when, with a read-back), or the ordering doctor
// acknowledges. Overdue is computed from the times: nothing runs on a timer. The report text never goes in an entry.
import { CRITICAL_ESCALATION_MINUTES, minutesOpen } from "@his/shared/contracts/radiology";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { decodeOffset, iso, lockTimeout, pageOf, patientBrief, person } from "../../internal/radiology-common.js";
import { criticalState } from "../reporting/reporting.service.js";
import { settleCriticalAlert } from "./critical.alerts.js";
import * as repo from "./critical.repo.js";

export const COMMUNICATION_SCOPE = "radiology.critical_communication";

const cutoffAt = (now) => new Date(now.getTime() - CRITICAL_ESCALATION_MINUTES * 60_000).toISOString();

/** An entry as the screens show it, from a repo row at `now`: the lab's entry shape marked source RADIOLOGY. */
export function toEntryView(r, now, today) {
  return {
    id: r.id,
    source: "RADIOLOGY",
    status: criticalState(r.openedAt, r.closedAt, now),
    openedAt: iso(r.openedAt),
    ageMinutes: minutesOpen(r.openedAt, r.closedAt ?? now),
    testName: r.studyName,
    parameter: null,
    value: null,
    flag: null,
    patient: patientBrief(r, today),
    doctor: { staffId: r.doctorStaffId, fullName: r.doctorName },
    inpatient: r.inpatient ?? null, // slice 19: { wardName, bedCode }
    verifiedBy: person(r.releasedByStaffId, r.releasedByName),
    closedAt: iso(r.closedAt),
    closedHow: r.closedHow,
    recipient: r.closedHow === "COMMUNICATION" ? { name: r.toName, role: r.toRole, how: r.how, toldAt: iso(r.toldAt), readBack: r.readBack === true } : null,
    bookingId: r.bookingId,
  };
}

/** POST /radiology/critical/search { status, cursor }: { entries, overdueCount, nextCursor }. */
export async function searchCritical({ prisma, status, cursor, now, today }) {
  const offset = decodeOffset(cursor);
  const cutoff = cutoffAt(now);
  const { rows, nextCursor } = pageOf(await repo.entryPage(prisma, { status, cutoff, offset, limit: 51 }), offset);
  return { entries: rows.map((r) => toEntryView(r, now, today)), overdueCount: await repo.overdueCount(prisma, cutoff), nextCursor };
}

/** POST /radiology/critical/:id/communication: { replayed, status, entry }. 404; 409 critical_closed; 422 validation (toldAt in the future or before the entry opened). */
export async function communicate({ prisma, ctx, idem, id, body, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const e = await repo.lockEntry(tx, id);
      if (!e) throw problems.notFound();
      if (e.closedAt) throw new HttpProblem(409, PROBLEM.CRITICAL_CLOSED, "This critical finding is already closed");
      if (body.toldAt !== undefined) {
        const told = new Date(body.toldAt);
        if (told.getTime() > now.getTime()) throw problems.validation([{ field: "toldAt", message: "The time told cannot be in the future" }]);
        if (told.getTime() < e.openedAt.getTime()) throw problems.validation([{ field: "toldAt", message: "The time told cannot be before the critical finding opened" }]);
      }
      const changed = await repo.closeByCommunication(tx, { id, toName: body.toName, toRole: body.toRole, how: body.how, toldAt: body.toldAt ?? null });
      if (changed !== 1) throw new Error("communicate: the locked entry did not change");
      await settleCriticalAlert(tx, id, now);
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, entry: toEntryView(await repo.entryById(tx, id), now, today) };
  });
}

/** POST /radiology/critical/:id/acknowledge: { entry }. 404; 403 not_ordering_doctor; 409 critical_closed. */
export async function acknowledge({ prisma, ctx, id, staffId, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const e = await repo.lockEntry(tx, id, staffId);
    if (!e) throw problems.notFound();
    // An inpatient's finding (slice 19): the ordering doctor, the consultant or any doctor of the department with inpatient.order.place.
    if (!staffId || (staffId !== (e.emergencyDoctorStaffId ?? e.doctorStaffId) && e.ipdMay !== true)) throw new HttpProblem(403, PROBLEM.NOT_ORDERING_DOCTOR, "Only the doctor who ordered the study acknowledges its critical finding");
    if (e.closedAt) throw new HttpProblem(409, PROBLEM.CRITICAL_CLOSED, "This critical finding is already closed");
    if ((await repo.closeByAcknowledgement(tx, id)) !== 1) throw new Error("acknowledge: the locked entry did not change");
    await settleCriticalAlert(tx, id, now);
    return { entry: toEntryView(await repo.entryById(tx, id), now, today) };
  });
}
