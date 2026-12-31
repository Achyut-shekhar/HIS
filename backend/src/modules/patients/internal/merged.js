// The refusal every writer answers for a MERGED record (slice 15, PM5): 409 patient_merged, saying which record it was merged into so the
// screen can send the user there. The database stands behind it with HIS22. Never carries a name.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";

/** The problem for MERGED patient `id` (the survivor's id and UHID are read from the row). */
export async function mergedProblem(db, id) {
  const [row] = await db.$queryRaw`
    SELECT s.id::text AS id, s.uhid FROM patient p LEFT JOIN patient s ON s.id = p.merged_into_id WHERE p.id = ${id}::uuid`;
  return new HttpProblem(409, PROBLEM.PATIENT_MERGED, "This record was merged into another: open the surviving record", {
    mergedInto: row?.id ? { id: row.id, uhid: row.uhid } : null,
  });
}
