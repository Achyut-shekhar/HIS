// Triage (spec slice 14, E4.3): a nurse sets the category and the chief complaint, with vitals when taken. Re-triage adds
// another row; the case's first triage time is set once, at the first row. The category's target to a doctor comes from the
// current scale (the server's, never typed in). Vitals go through the OPD module's own recording, so its ranges and flags apply.
import { PROBLEM } from "@his/shared/problems";
import { recordVitalsIn } from "#modules/opd/index.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { currentScale } from "../../internal/case-view.js";
import { caseWrite } from "../../internal/case-write.js";
import { requireVersion } from "../../internal/ed-common.js";

export const TRIAGE_SCOPE = "ed.triage";

/** POST /ed/cases/:id/triage -> { replayed, status, case }. */
export function triage({ prisma, ctx, idem, encounterId, body, scope, now, today, staffId }) {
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
      if (locked.disposedAt !== null) throw new HttpProblem(409, PROBLEM.ED_DISPOSITION_EXISTS, "This case already has its disposition: it is not triaged again");
      requireVersion(locked, body.version);
      const scale = await currentScale(tx);
      if (!scale || !scale.categories.some((c) => c.category === body.category)) throw problems.validation([{ field: "category", message: "Choose a triage category" }]);
      await tx.$executeRaw`
        INSERT INTO ed_triage (ed_case_id, category, scale_version_id, chief_complaint)
        VALUES (${locked.id}::uuid, ${body.category}::ed_triage_category, ${scale.versionId}::uuid, ${body.chiefComplaint})`;
      if (body.vitals) await recordVitalsIn(tx, { visitId: locked.encounterId, body: body.vitals, today });
      const n = await tx.$executeRaw`
        UPDATE ed_case SET version = version + 1,
               first_triaged_at = COALESCE(first_triaged_at, (SELECT min(t.triaged_at) FROM ed_triage t WHERE t.ed_case_id = ed_case.id))
         WHERE id = ${locked.id}::uuid AND version = ${locked.version}`;
      if (n !== 1) throw problems.conflict();
    },
  });
}
