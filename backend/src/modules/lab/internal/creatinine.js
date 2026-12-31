// The released serum creatinine of a patient (any record merged with it, slice 15: the database's rad_booking_guard reads the family too) from the most recently collected sample, for radiology's contrast check (spec slice 12, R3). Radiology reaches it only
// through this module's index.js. "Serum creatinine" is the parameter CREAT of any released lab report's newest version.
import { decimal } from "./lab-common.js";

/**
 * { value: "1.2" (a decimal string), at: Date (when the sample was taken: an amendment does not make an old sample new), labResultId, reportVersion, fromUhid (the UHID of the merged record it was released on, else null) } or null.
 * Only a RELEASED result counts, and only its newest report version (an amendment replaces the earlier value).
 */
export async function latestReleasedCreatinine(db, patientId) {
  const [row] = await db.$queryRaw`
    SELECT r.id::text AS "labResultId", v.version_no AS "reportVersion", rv.value_num::text AS value, s.collected_at AS at,
           CASE WHEN r.patient_id <> ${patientId}::uuid THEN mp.uhid END AS "fromUhid"
      FROM lab_report_version v
      JOIN lab_result r ON r.id = v.result_id AND r.status = 'RELEASED' AND v.version_no = r.report_version
      JOIN patient mp ON mp.id = r.patient_id
      JOIN lab_sample s ON s.id = r.sample_id AND s.collected_at IS NOT NULL
      JOIN lab_report_value rv ON rv.report_id = v.id
      JOIN lab_test_parameter p ON p.id = rv.parameter_id
     WHERE r.patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND p.code = 'CREAT' AND rv.value_num IS NOT NULL
     ORDER BY s.collected_at DESC, v.released_at DESC, v.id DESC LIMIT 1`;
  return row ? { value: decimal(row.value), at: row.at, labResultId: row.labResultId, reportVersion: row.reportVersion, fromUhid: row.fromUhid } : null;
}
