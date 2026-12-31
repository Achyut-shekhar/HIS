// The ONLY code that reads or writes mlc_record and mlc_record_version (spec slice 14, E3: no Prisma relation reaches them, so an
// `include` can never skip the guard; mlc-isolation.test.js fails if another file names them). Every statement runs as the
// acting user inside withTx, so the database's row-level security decides what comes back: a record outside the caller's scope
// is simply not there (an empty result, never a "forbidden").
import { MLC_SEARCH_PAGE } from "@his/shared/contracts/emergency";

/** The id of the MLC record of a case, or null: also null when the caller may neither read nor write it. */
export async function mlcIdOfCase(db, edCaseId) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM mlc_record WHERE ed_case_id = ${edCaseId}::uuid`;
  return row?.id ?? null;
}

export async function insertRecord(tx, { edCaseId, unitId, mlcNo }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO mlc_record (mlc_no, ed_case_id, unit_id) VALUES (${mlcNo}, ${edCaseId}::uuid, ${unitId}::uuid) RETURNING id::text AS id`;
  return row.id;
}

export async function insertVersion(tx, { mlcRecordId, versionNo, details }) {
  await tx.$executeRaw`
    INSERT INTO mlc_record_version (mlc_record_id, version_no, nature, history_as_told, injuries_noted, police_station, intimated_at,
                                    intimation_mode, officer_name, gd_entry_no, brought_by_police)
    VALUES (${mlcRecordId}::uuid, ${versionNo}, ${details.nature}::mlc_nature, ${details.historyAsTold}, ${details.injuriesNoted},
            ${details.policeStation}, ${details.intimatedAt}::timestamptz, ${details.intimationMode}::mlc_intimation_mode,
            ${details.officerName ?? null}, ${details.gdEntryNo ?? null}, ${details.broughtByPolice})`;
}

/** The record (header) the caller can see, with its case's state columns, or null. */
export async function recordHeader(db, mlcId) {
  const [row] = await db.$queryRaw`
    SELECT r.id::text AS id, r.mlc_no AS "mlcNo", r.created_at AS "registeredAt", r.ed_case_id::text AS "edCaseId", r.unit_id::text AS "unitId",
           c.encounter_id::text AS "encounterId", c.first_triaged_at AS "firstTriagedAt", c.doctor_first_seen_at AS "doctorFirstSeenAt",
           c.disposed_at AS "disposedAt", c.departed_at AS "departedAt",
           p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", un.name AS "unitName",
           his_mlc_can_write(c.id) AS "canWrite",
           (SELECT max(v.version_no) FROM mlc_record_version v WHERE v.mlc_record_id = r.id) AS "latestVersionNo"
      FROM mlc_record r
      JOIN ed_case c ON c.id = r.ed_case_id
      JOIN patient p ON p.id = c.patient_id
      JOIN unit un ON un.id = r.unit_id
     WHERE r.id = ${mlcId}::uuid`;
  return row ?? null;
}

/** The record of a case by the case's encounter id, as above, or null. */
export async function recordIdOfEncounter(db, encounterId) {
  const [row] = await db.$queryRaw`
    SELECT r.id::text AS id FROM mlc_record r JOIN ed_case c ON c.id = r.ed_case_id WHERE c.encounter_id = ${encounterId}::uuid`;
  return row?.id ?? null;
}

/** The number of the latest version (0 when there is none). */
export async function latestVersionNo(db, mlcId) {
  const [row] = await db.$queryRaw`SELECT coalesce(max(version_no), 0)::int AS latest FROM mlc_record_version WHERE mlc_record_id = ${mlcId}::uuid`;
  return row.latest;
}

/** Every version, oldest first, with who recorded it. */
export async function versionsOf(db, mlcId) {
  return db.$queryRaw`
    SELECT v.version_no AS "versionNo", v.nature::text AS nature, v.history_as_told AS "historyAsTold", v.injuries_noted AS "injuriesNoted",
           v.police_station AS "policeStation", v.intimated_at AS "intimatedAt", v.intimation_mode::text AS "intimationMode",
           v.officer_name AS "officerName", v.gd_entry_no AS "gdEntryNo", v.brought_by_police AS "broughtByPolice",
           v.recorded_at AS "recordedAt", s.id::text AS "staffId", coalesce(s.full_name, u.display_name) AS "recordedByName"
      FROM mlc_record_version v
      JOIN app_user u ON u.id = v.recorded_by_id
      LEFT JOIN staff s ON s.id = u.staff_id
     WHERE v.mlc_record_id = ${mlcId}::uuid
     ORDER BY v.version_no`;
}

const CURSOR = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const encodeCursor = (at, id) => Buffer.from(`${at}|${id}`).toString("base64url");
/** { at, id } from a cursor this repository made, or null. */
export function decodeCursor(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(text)) return null;
  const m = CURSOR.exec(Buffer.from(text, "base64url").toString("utf8"));
  return m ? { at: m[1], id: m[2] } : null;
}

/**
 * The register page, newest first: only what the caller's row-level security lets through, and (belt and braces) the units
 * of `unitIds` when the caller's scope is not hospital-wide (null = hospital-wide). Filters: hospital dates of registration
 * `from` and `to`, the latest version's nature, whether the case is still open. Returns { rows, nextCursor }.
 */
export async function searchRecords(db, { from = null, to = null, nature = null, caseOpen = null, cursor = null, unitIds = null }) {
  const after = cursor ? decodeCursor(cursor) : null;
  const rows = await db.$queryRaw`
    SELECT r.id::text AS id, r.mlc_no AS "mlcNo", r.created_at AS "registeredAt", c.encounter_id::text AS "encounterId",
           c.first_triaged_at AS "firstTriagedAt", c.doctor_first_seen_at AS "doctorFirstSeenAt", c.disposed_at AS "disposedAt", c.departed_at AS "departedAt",
           p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", un.name AS "unitName",
           lv.nature::text AS nature, lv.police_station AS "policeStation",
           to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorAt"
      FROM mlc_record r
      JOIN ed_case c ON c.id = r.ed_case_id
      JOIN patient p ON p.id = c.patient_id
      JOIN unit un ON un.id = r.unit_id
      JOIN LATERAL (SELECT v.nature, v.police_station FROM mlc_record_version v WHERE v.mlc_record_id = r.id ORDER BY v.version_no DESC LIMIT 1) lv ON true
     WHERE (${from}::date IS NULL OR hospital_date(r.created_at) >= ${from}::date)
       AND (${to}::date IS NULL OR hospital_date(r.created_at) <= ${to}::date)
       AND (${nature}::text IS NULL OR lv.nature::text = ${nature})
       AND (${caseOpen}::boolean IS NULL OR (c.departed_at IS NULL) = ${caseOpen}::boolean)
       AND (${unitIds}::uuid[] IS NULL OR r.unit_id = ANY(${unitIds}::uuid[]))
       AND (${after?.at ?? null}::text IS NULL
            OR (to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), r.id::text) < (${after?.at ?? null}::text, ${after?.id ?? null}::text))
     ORDER BY r.created_at DESC, r.id DESC
     LIMIT ${MLC_SEARCH_PAGE + 1}`;
  const page = rows.slice(0, MLC_SEARCH_PAGE);
  const last = page.at(-1);
  return { rows: page, nextCursor: rows.length > MLC_SEARCH_PAGE && last ? encodeCursor(last.cursorAt, last.id) : null };
}
