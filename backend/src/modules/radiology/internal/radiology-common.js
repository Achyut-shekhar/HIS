// Small helpers the radiology features share. The list, person and patient helpers are the lab's (one rule for both modules).
import { CONTRAST_STATUS_TEXT, contrastKidneyCheck } from "@his/shared/contracts/radiology";
import { latestReleasedCreatinine } from "#modules/lab/index.js";

export { decimal, decodeOffset, holdsAny, iso, LAB_PAGE as RAD_PAGE, pageOf, patientBrief, person } from "#modules/lab/index.js";

/** Printed on slips and reports (as the lab's reports); the hospital's exact name is still open. */
export const HOSPITAL_NAME = "GEIMS";
/** The gap-free counter of accession numbers, one period per financial year. */
export const ACCESSION_SERIES = "radiology.accession";
export const LOCK_TIMEOUT = "5s";
export const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;

/** The accession number "RD-2627-000001" from a financial year label and the counter's value. */
export const accessionNumber = (label, n) => `RD-${label}-${String(n).padStart(6, "0")}`;

/**
 * The contrast kidney check for a patient at `now`: { status, text, ok, creatinine: { value, at (ISO), fromUhid } | null, source } where
 * source is the lab result and report version to store on the study. Reads the lab's released creatinine through the lab module.
 */
export async function contrastCheckFor(db, patientId, now) {
  const found = await latestReleasedCreatinine(db, patientId);
  const check = contrastKidneyCheck(found ? { value: found.value, at: found.at } : null, now);
  const inWindow = check.status !== "NO_CREATININE";
  return {
    status: check.status,
    text: CONTRAST_STATUS_TEXT[check.status],
    ok: check.ok,
    // Shown whenever one is in the window (also a high one); a creatinine outside it counts as none.
    creatinine: found && inWindow ? { value: found.value, at: found.at.toISOString(), fromUhid: found.fromUhid } : null,
    source: found && check.ok ? { labResultId: found.labResultId, reportVersion: found.reportVersion, value: found.value, at: found.at } : null,
  };
}
