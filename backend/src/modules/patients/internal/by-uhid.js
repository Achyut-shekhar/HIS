// A patient record found from a UHID typed by someone who may not be told whether it exists (the incident form, slice 34): returns the surviving record's id and nothing else.
// The caller stores the id and never reports found or not found. One query always runs (a number of the wrong shape is looked up as a number nobody has), so the work done does not
// depend on the answer. Only reads; `db` is a transaction or the client.
import { parseUhid } from "@his/shared/uhid";

const NO_SUCH_UHID = "00000000000";

/** The id of the record that stays for `uhid` (the survivor of a merged record), or null. Takes the number as typed (spaces and hyphens allowed). */
export async function patientIdByUhid(db, uhid) {
  const wanted = parseUhid(uhid) ?? NO_SUCH_UHID;
  const [row] = await db.$queryRaw`SELECT coalesce(p.merged_into_id, p.id)::text AS id FROM patient p WHERE p.uhid = ${wanted}`;
  return row?.id ?? null;
}
