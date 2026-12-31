// The hook the patients module calls when an unknown patient "has a record already" (spec E4.4): the UHID the clerk found is
// saved on the patient's open emergency case, for the patient merge of slice 15. Runs in the identify transaction.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";

/** { notedUhid }. 409 when the patient has no open case (a handed-over case never changes) or one is already noted. */
export async function noteExistingRecord(tx, { patientId, uhid }) {
  const [c] = await tx.$queryRaw`
    SELECT id::text AS id, version, noted_existing_uhid AS "noted" FROM ed_case WHERE patient_id = ${patientId}::uuid AND departed_at IS NULL FOR UPDATE`;
  if (!c) throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This patient has no open emergency case to note the existing record on: a handed-over case does not change");
  if (c.noted !== null) throw new HttpProblem(409, PROBLEM.INVALID_STATE, "An existing record is already noted on this case");
  const n = await tx.$executeRaw`UPDATE ed_case SET noted_existing_uhid = ${uhid}::bpchar, version = version + 1 WHERE id = ${c.id}::uuid AND version = ${c.version}`;
  if (n !== 1) throw new HttpProblem(409, PROBLEM.CONFLICT, "This record was changed by someone else; reload and try again");
  return { notedUhid: uhid };
}
