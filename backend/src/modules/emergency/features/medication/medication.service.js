// Medicines given (spec slice 14, E4.3, E5.6): the nurse charts each signed, not cancelled prescription line of this case as
// Given (time, dose, route) or Not given (reason). Never against another case's line or an unsigned one; the time is between
// the arrival and now. Charting does not move the case's version (a nurse's chart never blocks the doctor's write).
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { caseWrite } from "../../internal/case-write.js";

export const MEDICATION_SCOPE = "ed.medication";

async function lineOfCase(tx, lineId) {
  const [row] = await tx.$queryRaw`
    SELECT l.encounter_id::text AS "encounterId", p.status::text AS status
      FROM prescription_line l JOIN prescription p ON p.id = l.prescription_id WHERE l.id = ${lineId}::uuid`;
  return row ?? null;
}

/** POST /ed/cases/:id/medication -> { replayed, status, case }. */
export function recordMedication({ prisma, ctx, idem, encounterId, body, scope, now, today, staffId }) {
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
      const line = await lineOfCase(tx, body.prescriptionLineId);
      if (!line || line.encounterId !== locked.encounterId || line.status !== "SIGNED") {
        throw new HttpProblem(409, PROBLEM.ED_LINE_NOT_SIGNED, "Medicine is charted only against a signed line of this case's prescription");
      }
      if (body.givenAt !== null) {
        const at = new Date(body.givenAt);
        if (at.getTime() > now.getTime()) throw problems.validation([{ field: "givenAt", message: "The time cannot be in the future" }]);
        if (at.getTime() < new Date(locked.arrivedAt).getTime()) throw problems.validation([{ field: "givenAt", message: "The time cannot be before the patient arrived" }]);
      }
      const given = body.outcome === "GIVEN";
      await tx.$executeRaw`
        INSERT INTO ed_medication_given (ed_case_id, prescription_line_id, outcome, given_at, dose_given, route, not_given_reason)
        VALUES (${locked.id}::uuid, ${body.prescriptionLineId}::uuid, ${body.outcome}::ed_medication_outcome, COALESCE(${body.givenAt}::timestamptz, now()),
                ${given ? body.doseGiven : null}, ${given ? body.route : null}, ${given ? null : body.notGivenReason})`;
    },
  });
}
