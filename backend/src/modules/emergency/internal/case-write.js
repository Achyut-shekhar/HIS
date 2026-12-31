// The shape every case write shares (triage, take, medication, disposition, hand-over): one transaction that claims the
// Idempotency-Key (when the write creates something), locks the case, checks scope and that it is not handed over, runs
// the feature's step, then answers { case: CaseDetail } as GET does. A replay answers the case as it is now (and logs the read).
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { loadCaseDetail } from "./case-view.js";
import { requireInScope } from "./ed-common.js";

export const ED_LOCK_TIMEOUT = "3s";

/** The case and its encounter, locked (the case first, then the encounter, always in this order), or null. */
export async function lockCase(tx, encounterId) {
  const [row] = await tx.$queryRaw`
    SELECT c.id::text AS id, c.encounter_id::text AS "encounterId", c.patient_id::text AS "patientId", c.unit_id::text AS "unitId", c.version,
           c.arrived_at AS "arrivedAt", c.first_triaged_at AS "firstTriagedAt", c.doctor_first_seen_at AS "doctorFirstSeenAt",
           c.disposed_at AS "disposedAt", c.departed_at AS "departedAt", c.is_mlc AS "isMlc",
           e.status::text AS status, e.version AS "encounterVersion", e.doctor_staff_id::text AS "doctorStaffId", e.department_id::text AS "departmentId"
      FROM ed_case c JOIN encounter e ON e.id = c.encounter_id
     WHERE c.encounter_id = ${encounterId}::uuid
       FOR UPDATE OF c, e`;
  return row ?? null;
}

/** 409 ed_case_closed: the case is handed over, nothing about it changes any more. */
export const closedProblem = () => new HttpProblem(409, PROBLEM.ED_CASE_CLOSED, "This case has been handed over: nothing about it changes any more");

/**
 * Runs `apply(tx, locked)` on the case. `idem` is null for a write without an Idempotency-Key (take). `apply` may return
 * { status } (default 200, or 201 with a key). The answer is { replayed, status, case }.
 */
export async function caseWrite({ prisma, ctx, idem, encounterId, scope, now, today, staffId, apply, status = idem ? 201 : 200 }) {
  return withTx(prisma, ctx, async (tx) => {
    const step = async () => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${ED_LOCK_TIMEOUT}, true)`;
      const locked = await lockCase(tx, encounterId);
      if (!locked) throw problems.notFound();
      requireInScope(scope, locked.unitId);
      if (locked.departedAt !== null) throw closedProblem();
      await apply(tx, locked);
      return { status, resourceId: encounterId };
    };
    const out = idem ? await idempotent(tx, idem, step) : { replayed: false, ...(await step()) };
    const detail = await loadCaseDetail(tx, encounterId, { now, today, caller: { staffId } });
    if (!detail) throw problems.notFound();
    requireInScope(scope, detail.unitId);
    if (out.replayed) await recordAccess(tx, "encounter", encounterId);
    return { replayed: out.replayed, status: out.status, case: detail };
  });
}
