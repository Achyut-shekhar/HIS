// The deceased mark of a patient (slice 25, E10): set once by an inpatient death record or an emergency DEATH disposition, inside that event's own transaction,
// cleared only by the voiding of that death. New visits, appointments, admission requests and emergency registrations of a deceased patient are refused
// (409 patient_deceased); a database trigger on encounter, appointment, admission request and admission inserts stands behind the API's check (HIS33).
// Other modules reach this only through the patients index.
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";

export const DECEASED_SOURCES = Object.freeze(["INPATIENT_DEATH", "ED_DEATH"]);

/** The refusal every writer of something new answers for a deceased patient. Never carries a name. */
export const deceasedProblem = () => new HttpProblem(409, PROBLEM.PATIENT_DECEASED, "This patient has died: nothing new can be started for this record");

/** The mark as the answers show it, from a row with deceasedAt and deceasedSource, or null. */
export function deceasedMarkOf(row) {
  if (!row || row.deceasedAt === null || row.deceasedAt === undefined) return null;
  const at = new Date(row.deceasedAt);
  return { at: at.toISOString(), date: hospitalDate(at), source: row.deceasedSource };
}

/** { deceasedAt, deceasedSource } of the patient, or null when the patient is not marked (or unknown). */
export async function deceasedOf(db, patientId) {
  const [row] = await db.$queryRaw`SELECT deceased_at AS "deceasedAt", deceased_source AS "deceasedSource" FROM patient WHERE id = ${patientId}::uuid AND deceased_at IS NOT NULL`;
  return row ?? null;
}

/** Throws the refusal when the patient is marked deceased. */
export async function assertNotDeceased(db, patientId) {
  // FOR SHARE: a death being recorded at the same time waits for this writer (and then cancels what it wrote), or this writer waits for the death and sees the mark (SE-M4).
  const [row] = await db.$queryRaw`SELECT deceased_at IS NOT NULL AS deceased FROM patient WHERE id = ${patientId}::uuid FOR SHARE`;
  if (row?.deceased) throw deceasedProblem();
}

/**
 * Marks the patient deceased at `at` (an instant) because of the event `sourceId` (an end record for INPATIENT_DEATH, an emergency disposition for ED_DEATH), inside
 * the event's transaction. A patient already marked keeps the first mark (returns false): a second death is not a second mark. The row version moves, so a merge
 * proposed on the earlier version goes stale.
 */
export async function markPatientDeceased(tx, { patientId, at, source, sourceId }) {
  if (!DECEASED_SOURCES.includes(source)) throw new TypeError("markPatientDeceased: the source is INPATIENT_DEATH or ED_DEATH");
  const n = await tx.$executeRaw`
    UPDATE patient SET deceased_at = ${new Date(at)}::timestamptz, deceased_source = ${source}, deceased_source_id = ${sourceId}::uuid, version = version + 1
     WHERE id = ${patientId}::uuid AND deceased_at IS NULL`;
  return n === 1;
}

/** Clears the mark set by the death `sourceId` (the death void), inside its transaction. Returns whether a mark was cleared. */
export async function clearPatientDeceased(tx, { sourceId }) {
  const n = await tx.$executeRaw`
    UPDATE patient SET deceased_at = NULL, deceased_source = NULL, deceased_source_id = NULL, version = version + 1
     WHERE deceased_source_id = ${sourceId}::uuid AND status <> 'MERGED'`;
  return n >= 1;
}
