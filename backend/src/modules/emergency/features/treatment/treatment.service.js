// Taking a case (spec slice 14, E4.3 "Doctor"): the first doctor to take it (a waiting case becomes IN_CONSULTATION), or another
// doctor taking it over from the current one, with a reason. Every take writes an ed_doctor_assignment row (the history) and sets
// the encounter's doctor; from then on every "own doctor" check of the OPD note, orders and prescriptions means the current one.
// A take-over also moves the consultation note to the new doctor (the database's note guard does it), so the note is never stranded.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { caseWrite } from "../../internal/case-write.js";
import { requireVersion } from "../../internal/ed-common.js";

/** POST /ed/cases/:id/take -> { replayed: false, status: 200, case }. */
export function takeCase({ prisma, ctx, encounterId, body, scope, now, today, staffId }) {
  return caseWrite({
    prisma,
    ctx,
    idem: null,
    encounterId,
    scope,
    now,
    today,
    staffId,
    apply: async (tx, locked) => {
      if (!staffId) throw problems.forbidden();
      if (locked.disposedAt !== null) throw new HttpProblem(409, PROBLEM.ED_DISPOSITION_EXISTS, "This case already has its disposition: nobody takes it now");
      requireVersion(locked, body.version);
      const current = locked.doctorStaffId;
      if (current === staffId) throw new HttpProblem(409, PROBLEM.INVALID_STATE, "You already have this case", { status: locked.status });
      if (current !== null && !body.reason) throw problems.validation([{ field: "reason", message: "Give the reason for taking this case over" }]);
      await tx.$executeRaw`
        INSERT INTO ed_doctor_assignment (ed_case_id, doctor_staff_id, previous_staff_id, reason)
        VALUES (${locked.id}::uuid, ${staffId}::uuid, ${current}::uuid, ${body.reason ?? null})`;
      const moved = await tx.encounter.updateMany({
        where: { id: locked.encounterId, version: locked.encounterVersion },
        data: { doctorStaffId: staffId, status: "IN_CONSULTATION", version: { increment: 1 } },
      });
      if (moved.count !== 1) throw problems.conflict();
      const n = await tx.$executeRaw`
        UPDATE ed_case SET version = version + 1,
               doctor_first_seen_at = COALESCE(doctor_first_seen_at, (SELECT min(a.assigned_at) FROM ed_doctor_assignment a WHERE a.ed_case_id = ed_case.id))
         WHERE id = ${locked.id}::uuid AND version = ${locked.version}`;
      if (n !== 1) throw problems.conflict();
    },
  });
}
