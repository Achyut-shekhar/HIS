// Hand-over (spec slice 14, E4.3, E5.3): the nurse hands the patient over after the disposition (departed at: default now, never
// before the disposition or in the future). A LAMA case needs its form signed, and only a LAMA case. The case is then frozen.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { caseWrite } from "../../internal/case-write.js";
import { requireVersion } from "../../internal/ed-common.js";

export const HANDOVER_SCOPE = "ed.handover";

/** POST /ed/cases/:id/handover -> { replayed, status, case }. */
export function handOver({ prisma, ctx, idem, encounterId, body, scope, now, today, staffId }) {
  return caseWrite({
    prisma,
    ctx,
    idem,
    encounterId,
    scope,
    now,
    today,
    staffId,
    apply: async (tx, locked) => {
      if (!staffId) throw problems.forbidden();
      if (locked.disposedAt === null) throw new HttpProblem(409, PROBLEM.ED_NO_DISPOSITION, "The doctor records the disposition before the patient is handed over");
      requireVersion(locked, body.version);
      const [{ kind }] = await tx.$queryRaw`SELECT kind::text AS kind FROM ed_disposition WHERE ed_case_id = ${locked.id}::uuid`;
      if ((kind === "LAMA") !== body.lamaFormSigned) {
        throw problems.validation([{ field: "lamaFormSigned", message: kind === "LAMA" ? "Tick that the LAMA form is signed" : "Only a LAMA case has a LAMA form" }]);
      }
      if (body.departedAt !== null) {
        const at = new Date(body.departedAt).getTime();
        if (at > now.getTime()) throw problems.validation([{ field: "departedAt", message: "The time cannot be in the future" }]);
        if (at < Math.floor(new Date(locked.disposedAt).getTime() / 60_000) * 60_000) throw problems.validation([{ field: "departedAt", message: "The patient cannot leave before the disposition" }]);
      }
      await tx.$executeRaw`
        INSERT INTO ed_handover (ed_case_id, departed_at, handed_over_by_staff_id, note, lama_form_signed)
        VALUES (${locked.id}::uuid, COALESCE(${body.departedAt}::timestamptz, now()), ${staffId}::uuid, ${body.note}, ${body.lamaFormSigned})`;
      const n = await tx.$executeRaw`
        UPDATE ed_case SET version = version + 1,
               departed_at = (SELECT h.departed_at FROM ed_handover h WHERE h.ed_case_id = ed_case.id)
         WHERE id = ${locked.id}::uuid AND version = ${locked.version}`;
      if (n !== 1) throw problems.conflict();
    },
  });
}
