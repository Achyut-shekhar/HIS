import { Prisma } from "@prisma/client";

// SQL of patient merge (slice 15). Every value is bound by the tagged templates. `db` is a transaction or the client unless it says tx.
// Ids come back as lower-case text; instants as Dates.

const PATIENT_COLUMNS = Prisma.raw(`p.id::text AS id, p.uhid, p.full_name AS "fullName", p.sex::text AS sex, p.birth_date::text AS "birthDate",
  p.birth_date_estimated AS "birthDateEstimated", p.is_unknown AS "isUnknown", p.mobile, p.status::text AS status,
  p.merged_into_id::text AS "mergedIntoId", p.version, p.created_at AS "registeredAt"`); // a constant list of columns, never user text

/** The two patient rows (any status), keyed by id. */
export async function patientRows(db, ids) {
  const rows = await db.$queryRaw`SELECT ${PATIENT_COLUMNS} FROM patient p WHERE p.id = ANY(${ids}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r]));
}

/** Locks the patient rows in id order (the one fixed order, so two merges can never wait on each other) and returns them keyed by id. tx only. */
export async function lockPatientRows(tx, ids) {
  const rows = await tx.$queryRaw`SELECT ${PATIENT_COLUMNS} FROM patient p WHERE p.id = ANY(${ids}::uuid[]) ORDER BY p.id FOR UPDATE`;
  return new Map(rows.map((r) => [r.id, r]));
}

/** Active identifiers { kind, value } of one record, oldest first. */
export async function activeIdentifiers(db, id) {
  return db.$queryRaw`
    SELECT i.kind::text AS kind, i.value FROM patient_identifier i
     WHERE i.patient_id = ${id}::uuid AND i.revoked_at IS NULL ORDER BY i.created_at, i.id`;
}

/** Counts of a record's family: OPD visits, emergency cases and ACTIVE allergies. */
export async function familyCounts(db, id) {
  const [row] = await db.$queryRaw`
    SELECT (SELECT count(*)::int FROM encounter e WHERE e.patient_id = ANY(patient_family_ids(${id}::uuid)) AND e.type = 'OPD') AS visits,
           (SELECT count(*)::int FROM encounter e WHERE e.patient_id = ANY(patient_family_ids(${id}::uuid)) AND e.type = 'EMERGENCY') AS "emergencyCases",
           (SELECT count(*)::int FROM patient_allergy a WHERE a.patient_id = ANY(patient_family_ids(${id}::uuid)) AND a.status = 'ACTIVE') AS allergies`;
  return row;
}

// ---- Clash facts

/** Waiting (PENDING) merge or reversal requests that involve either record, except `exceptRequestId`: their ids. */
export async function pendingRequestIds(db, ids, exceptRequestId = null) {
  const rows = await db.$queryRaw`
    SELECT r.id::text AS id, r.created_at FROM approval_request r JOIN patient_merge_proposal p ON p.id = r.subject_id
     WHERE r.kind = 'patients.merge' AND r.status = 'PENDING' AND (p.survivor_id = ANY(${ids}::uuid[]) OR p.merged_id = ANY(${ids}::uuid[]))
       AND r.id IS DISTINCT FROM ${exceptRequestId}::uuid
    UNION ALL
    SELECT r.id::text, r.created_at FROM approval_request r JOIN patient_unmerge_proposal u ON u.id = r.subject_id JOIN patient_merge m ON m.id = u.merge_id
     WHERE r.kind = 'patients.unmerge' AND r.status = 'PENDING' AND (m.survivor_id = ANY(${ids}::uuid[]) OR m.merged_id = ANY(${ids}::uuid[]))
       AND r.id IS DISTINCT FROM ${exceptRequestId}::uuid
    ORDER BY 2, 1`;
  return rows.map((r) => r.id);
}

/** Emergency cases not yet handed over (departed_at null) of each record's family. */
export async function openEdCases(db, id) {
  const [row] = await db.$queryRaw`
    SELECT count(*)::int AS n FROM ed_case c WHERE c.patient_id = ANY(patient_family_ids(${id}::uuid)) AND c.departed_at IS NULL`;
  return row.n;
}

/** Live portal admissions (started, bed allotted or in the ward) in the patient's family. */
export async function liveAdmissions(db, id) {
  const [row] = await db.$queryRaw`
    SELECT count(*)::int AS n FROM admission a WHERE a.patient_id = ANY(patient_family_ids(${id}::uuid)) AND a.status NOT IN ('CANCELLED', 'ENDED')`;
  return row.n;
}

/** Service dates on which both families have an uncancelled OPD visit with the same doctor: [{ serviceDate, visits }]. */
export async function sameDoctorSameDay(db, a, b) {
  return db.$queryRaw`
    SELECT x.service_date::text AS "serviceDate", count(*)::int AS visits
      FROM encounter x JOIN encounter y ON y.doctor_staff_id = x.doctor_staff_id AND y.service_date = x.service_date
     WHERE x.patient_id = ANY(patient_family_ids(${a}::uuid)) AND y.patient_id = ANY(patient_family_ids(${b}::uuid))
       AND x.type = 'OPD' AND y.type = 'OPD' AND x.status <> 'CANCELLED' AND y.status <> 'CANCELLED'
     GROUP BY x.service_date ORDER BY x.service_date`;
}

/** The dates on which both families hold a BOOKED appointment (one that can still be cancelled) with one doctor: [{ date }] (slice 18). */
export async function sameDoctorSameDayAppointments(db, a, b) {
  return db.$queryRaw`
    SELECT DISTINCT x.date::text AS date
      FROM opd_appointment x JOIN opd_appointment y ON y.doctor_staff_id = x.doctor_staff_id AND y.date = x.date
     WHERE x.patient_id = ANY(patient_family_ids(${a}::uuid)) AND y.patient_id = ANY(patient_family_ids(${b}::uuid))
       AND x.status = 'BOOKED' AND y.status = 'BOOKED'
     ORDER BY 1`;
}

/** Whether a record's family has an admission request still REQUESTED. */
export async function hasRequestedAdmission(db, id) {
  const [row] = await db.$queryRaw`
    SELECT EXISTS (SELECT 1 FROM admission_request q WHERE q.patient_id = ANY(patient_family_ids(${id}::uuid)) AND q.status = 'REQUESTED') AS yes`;
  return row.yes;
}

/** Kinds of identifier both records hold as active with different values. */
export async function identifierKindClashes(db, a, b) {
  const rows = await db.$queryRaw`
    SELECT DISTINCT x.kind::text AS kind FROM patient_identifier x JOIN patient_identifier y ON y.kind = x.kind AND y.value <> x.value
     WHERE x.patient_id = ${a}::uuid AND y.patient_id = ${b}::uuid AND x.revoked_at IS NULL AND y.revoked_at IS NULL ORDER BY 1`;
  return rows.map((r) => r.kind);
}

/** Whether the front office decided that these two are not the same person (either direction). */
export async function notSamePersonDecided(db, a, b) {
  const [row] = await db.$queryRaw`
    SELECT EXISTS (SELECT 1 FROM patient_duplicate_decision d
                    WHERE (d.patient_id = ${a}::uuid AND d.candidate_id = ${b}::uuid) OR (d.patient_id = ${b}::uuid AND d.candidate_id = ${a}::uuid)) AS yes`;
  return row.yes;
}

/** Visits of one record created in the last `hours` hours. */
export async function recentVisits(db, id, hours) {
  const [row] = await db.$queryRaw`
    SELECT count(*)::int AS n FROM encounter e WHERE e.patient_id = ${id}::uuid AND e.created_at > now() - make_interval(hours => ${hours}::int)`;
  return row.n;
}

// ---- Proposals (the subjects of the approval requests)

export async function insertMergeProposal(tx, p) {
  const [row] = await tx.$queryRaw`
    INSERT INTO patient_merge_proposal (survivor_id, merged_id, survivor_version, merged_version, reason, acknowledged_warnings)
    VALUES (${p.survivorId}::uuid, ${p.mergedId}::uuid, ${p.survivorVersion}::int, ${p.mergedVersion}::int, ${p.reason}, ${p.acknowledgedWarnings}::text[])
    RETURNING id::text AS id`;
  return row;
}

export async function mergeProposal(db, id) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, survivor_id::text AS "survivorId", merged_id::text AS "mergedId", survivor_version AS "survivorVersion",
           merged_version AS "mergedVersion", reason, acknowledged_warnings AS "acknowledgedWarnings"
      FROM patient_merge_proposal WHERE id = ${id}::uuid`;
  return row ?? null;
}

export async function insertUnmergeProposal(tx, { mergeId, reason }) {
  const [row] = await tx.$queryRaw`INSERT INTO patient_unmerge_proposal (merge_id, reason) VALUES (${mergeId}::uuid, ${reason}) RETURNING id::text AS id`;
  return row;
}

export async function unmergeProposal(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, merge_id::text AS "mergeId", reason FROM patient_unmerge_proposal WHERE id = ${id}::uuid`;
  return row ?? null;
}

// ---- Merges

const MERGE_ROW = Prisma.raw(`m.id::text AS id, m.survivor_id::text AS "survivorId", m.merged_id::text AS "mergedId", m.reason, m.merge_request_id::text AS "mergeRequestId",
  m.merged_at AS "mergedAt", m.reversal_request_id::text AS "reversalRequestId", m.reversed_at AS "reversedAt", m.reversal_reason AS "reversalReason",
  m.version, s.uhid AS "survivorUhid", s.full_name AS "survivorName", g.uhid AS "mergedUhid", g.full_name AS "mergedName",
  rq.created_by_id AS "proposedByUser", rq.decided_by_id AS "approvedByUser",
  his_user_staff_id(rq.created_by_id)::text AS "proposedByStaff", his_user_staff_name(rq.created_by_id) AS "proposedByName",
  his_user_staff_id(rq.decided_by_id)::text AS "approvedByStaff", his_user_staff_name(rq.decided_by_id) AS "approvedByName",
  EXISTS (SELECT 1 FROM approval_request ur JOIN patient_unmerge_proposal up ON up.id = ur.subject_id
           WHERE ur.kind = 'patients.unmerge' AND ur.status = 'PENDING' AND up.merge_id = m.id) AS "reversalPending"`);
const MERGE_FROM = Prisma.raw(`patient_merge m JOIN patient s ON s.id = m.survivor_id JOIN patient g ON g.id = m.merged_id JOIN approval_request rq ON rq.id = m.merge_request_id`);

export async function mergeById(db, id) {
  const rows = await db.$queryRaw`SELECT ${MERGE_ROW} FROM ${MERGE_FROM} WHERE m.id = ${id}::uuid`;
  return rows[0] ?? null;
}

/** The merge row, locked. tx only. */
export async function lockMerge(tx, id) {
  const rows = await tx.$queryRaw`SELECT m.id::text AS id, m.survivor_id::text AS "survivorId", m.merged_id::text AS "mergedId", m.reversed_at AS "reversedAt" FROM patient_merge m WHERE m.id = ${id}::uuid FOR UPDATE`;
  return rows[0] ?? null;
}

/** Newest first, keyset on (merged_at, id): `after` is { at: exact UTC text, id }. */
export async function searchMerges(db, { status = null, after = null, limit }) {
  const statusSql = status === "REVERSED" ? Prisma.sql`AND m.reversed_at IS NOT NULL` : status === "MERGED" ? Prisma.sql`AND m.reversed_at IS NULL` : Prisma.empty;
  const afterSql = after ? Prisma.sql`AND (m.merged_at, m.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : Prisma.empty;
  return db.$queryRaw`
    SELECT ${MERGE_ROW}, to_char(m.merged_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "mergedAtExact"
      FROM ${MERGE_FROM} WHERE true ${statusSql} ${afterSql}
     ORDER BY m.merged_at DESC, m.id DESC LIMIT ${limit}::int`;
}

export async function insertMerge(tx, { survivorId, mergedId, reason, requestId }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO patient_merge (survivor_id, merged_id, reason, merge_request_id)
    VALUES (${survivorId}::uuid, ${mergedId}::uuid, ${reason}, ${requestId}::uuid) RETURNING id::text AS id`;
  return row;
}

export async function markReversed(tx, { mergeId, requestId, reason }) {
  return tx.$executeRaw`
    UPDATE patient_merge SET reversal_request_id = ${requestId}::uuid, reversal_reason = ${reason}, reversed_at = now(), version = version + 1
     WHERE id = ${mergeId}::uuid AND reversed_at IS NULL`;
}

/** Counts of what a merge moved, from its log. */
export async function movedCounts(db, mergeId, mergedId) {
  const [row] = await db.$queryRaw`
    SELECT count(*) FILTER (WHERE table_name = 'patient_identifier')::int AS identifiers,
           count(*) FILTER (WHERE table_name = 'patient_allergy')::int AS allergies,
           count(*) FILTER (WHERE table_name = 'patient' AND column_name = 'merged_into_id' AND row_id <> ${mergedId}::uuid)::int AS flattened,
           bool_or(table_name = 'patient_allergy_state') IS TRUE AS "allergyStateChanged"
      FROM patient_merge_moved_row WHERE merge_id = ${mergeId}::uuid`;
  return row;
}

/** The merge's log, newest first. tx only (the apply of a reversal). */
export async function movedRowsNewestFirst(tx, mergeId) {
  return tx.$queryRaw`
    SELECT table_name AS "tableName", row_id::text AS "rowId", column_name AS "columnName", from_value AS "fromValue", to_value AS "toValue"
      FROM patient_merge_moved_row WHERE merge_id = ${mergeId}::uuid ORDER BY seq DESC`;
}

export async function logMove(tx, { mergeId, tableName, rowId, columnName, fromValue, toValue }) {
  await tx.$executeRaw`
    INSERT INTO patient_merge_moved_row (merge_id, table_name, row_id, column_name, from_value, to_value)
    VALUES (${mergeId}::uuid, ${tableName}, ${rowId}::uuid, ${columnName}, ${fromValue}, ${toValue})`;
}

/** The reversal of a merge, as the detail shows it: { requestId, reason, proposedBy*, approvedBy*, reversedAt } or null. */
export async function reversalOf(db, mergeId) {
  const [row] = await db.$queryRaw`
    SELECT m.reversal_request_id::text AS "requestId", m.reversal_reason AS reason, m.reversed_at AS "reversedAt",
           his_user_staff_id(rq.created_by_id)::text AS "proposedByStaff", his_user_staff_name(rq.created_by_id) AS "proposedByName", rq.created_by_id::text AS "proposedByUser",
           his_user_staff_id(rq.decided_by_id)::text AS "approvedByStaff", his_user_staff_name(rq.decided_by_id) AS "approvedByName", rq.decided_by_id::text AS "approvedByUser"
      FROM patient_merge m JOIN approval_request rq ON rq.id = m.reversal_request_id WHERE m.id = ${mergeId}::uuid`;
  return row ?? null;
}

export async function acknowledgedOf(db, mergeRequestId) {
  const [row] = await db.$queryRaw`
    SELECT p.acknowledged_warnings AS warnings FROM approval_request r JOIN patient_merge_proposal p ON p.id = r.subject_id WHERE r.id = ${mergeRequestId}::uuid`;
  return row?.warnings ?? [];
}

// ---- The moves (apply). tx only.

export async function childrenOf(tx, id) {
  return (await tx.$queryRaw`SELECT p.id::text AS id FROM patient p WHERE p.merged_into_id = ${id}::uuid ORDER BY p.created_at, p.id FOR UPDATE`).map((r) => r.id);
}

/** Points a MERGED record at `to`, only while it points at `from` (a flattening, or its undoing). */
export async function repointChild(tx, { id, from, to }) {
  return tx.$executeRaw`UPDATE patient SET merged_into_id = ${to}::uuid WHERE id = ${id}::uuid AND status = 'MERGED' AND merged_into_id = ${from}::uuid`;
}

/** Logs, then moves, every identifier (all of them, revoked too) of `from` to `to`; the number moved. */
export async function moveIdentifiers(tx, { mergeId, from, to }) {
  await tx.$executeRaw`
    INSERT INTO patient_merge_moved_row (merge_id, table_name, row_id, column_name, from_value, to_value)
    SELECT ${mergeId}::uuid, 'patient_identifier', t.id, 'patient_id', t.patient_id::text, ${to} FROM patient_identifier t WHERE t.patient_id = ${from}::uuid ORDER BY t.created_at, t.id`;
  return tx.$executeRaw`UPDATE patient_identifier SET patient_id = ${to}::uuid WHERE patient_id = ${from}::uuid`;
}

/** Logs, then moves, every allergy (any status) of `from` to `to`; the number moved. */
export async function moveAllergies(tx, { mergeId, from, to }) {
  await tx.$executeRaw`
    INSERT INTO patient_merge_moved_row (merge_id, table_name, row_id, column_name, from_value, to_value)
    SELECT ${mergeId}::uuid, 'patient_allergy', t.id, 'patient_id', t.patient_id::text, ${to} FROM patient_allergy t WHERE t.patient_id = ${from}::uuid ORDER BY t.created_at, t.id`;
  return tx.$executeRaw`UPDATE patient_allergy SET patient_id = ${to}::uuid WHERE patient_id = ${from}::uuid`;
}

/** Moves one logged row back (only when it is still where the merge put it). */
export async function moveRowBack(tx, { table, rowId, from, to }) {
  if (table === "patient_identifier") return tx.$executeRaw`UPDATE patient_identifier SET patient_id = ${from}::uuid WHERE id = ${rowId}::uuid AND patient_id = ${to}::uuid`;
  if (table === "patient_allergy") return tx.$executeRaw`UPDATE patient_allergy SET patient_id = ${from}::uuid WHERE id = ${rowId}::uuid AND patient_id = ${to}::uuid`;
  throw new TypeError("moveRowBack: a table patient merge moves");
}

export async function activeAllergyCount(tx, id) {
  const [row] = await tx.$queryRaw`SELECT count(*)::int AS n FROM patient_allergy a WHERE a.patient_id = ${id}::uuid AND a.status = 'ACTIVE'`;
  return row.n;
}

/**
 * True when the survivor of merge `mergeId` has an ACTIVE allergy created after the merge, or an allergy state written after it that is not the
 * state the merge left (the logged one, else UNKNOWN: a merge that logged nothing left an unknown state alone). Compared in SQL: full microseconds.
 */
export async function allergiesChangedSince(db, mergeId) {
  const [row] = await db.$queryRaw`
    SELECT (EXISTS (SELECT 1 FROM patient_allergy a WHERE a.patient_id = m.survivor_id AND a.status = 'ACTIVE' AND a.created_at > m.merged_at)
         OR EXISTS (SELECT 1 FROM patient_allergy_state s
                     WHERE s.patient_id = m.survivor_id AND s.updated_at > m.merged_at
                       AND s.state::text IS DISTINCT FROM coalesce((SELECT l.to_value FROM patient_merge_moved_row l
                                                                      WHERE l.merge_id = m.id AND l.table_name = 'patient_allergy_state' ORDER BY l.seq DESC LIMIT 1), 'UNKNOWN'))) AS changed
      FROM patient_merge m WHERE m.id = ${mergeId}::uuid`;
  return row?.changed === true;
}

export async function allergyState(tx, id) {
  const [row] = await tx.$queryRaw`SELECT state::text AS state, version FROM patient_allergy_state WHERE patient_id = ${id}::uuid`;
  return row ?? null;
}

export async function setAllergyState(tx, { id, state, existing }) {
  if (existing) {
    await tx.$executeRaw`UPDATE patient_allergy_state SET state = ${state}::patient_allergy_state_kind, version = version + 1 WHERE patient_id = ${id}::uuid`;
  } else {
    await tx.$executeRaw`INSERT INTO patient_allergy_state (patient_id, state) VALUES (${id}::uuid, ${state}::patient_allergy_state_kind)`;
  }
}

/** The merged record becomes MERGED (one update: the pointer and the status are one CHECK) or ACTIVE again. */
export async function setMerged(tx, { id, survivorId }) {
  return tx.$executeRaw`UPDATE patient SET status = 'MERGED', merged_into_id = ${survivorId}::uuid WHERE id = ${id}::uuid AND status = 'ACTIVE'`;
}
export async function setActive(tx, { id }) {
  return tx.$executeRaw`UPDATE patient SET status = 'ACTIVE', merged_into_id = NULL WHERE id = ${id}::uuid AND status = 'MERGED'`;
}

/** Slice 25 (E10): the kept record carries the deceased mark of the record merged into it (when it has none of its own). The rows changed (0 or 1). */
export function carryDeceased(tx, { from, to }) {
  return tx.$executeRaw`
    UPDATE patient s SET deceased_at = m.deceased_at, deceased_source = m.deceased_source, deceased_source_id = m.deceased_source_id, version = s.version + 1
      FROM patient m WHERE s.id = ${to}::uuid AND m.id = ${from}::uuid AND s.deceased_at IS NULL AND m.deceased_at IS NOT NULL`;
}

/** The reversal of a merge takes the carried mark away from the kept record again (it is the same death as the reactivated record's). The rows changed (0 or 1). */
export function uncarryDeceased(tx, { from, to }) {
  return tx.$executeRaw`
    UPDATE patient s SET deceased_at = NULL, deceased_source = NULL, deceased_source_id = NULL, version = s.version + 1
      FROM patient m WHERE s.id = ${to}::uuid AND m.id = ${from}::uuid AND s.deceased_source_id IS NOT DISTINCT FROM m.deceased_source_id AND s.deceased_at IS NOT NULL`;
}

/** Whether the patient is marked deceased. */
export async function isDeceased(tx, id) {
  const [r] = await tx.$queryRaw`SELECT deceased_at IS NOT NULL AS deceased FROM patient WHERE id = ${id}::uuid`;
  return r?.deceased === true;
}

/** A reactivated record whose mark came from an inpatient death that has been voided since loses the mark (SEV-4). The rows changed (0 or 1). */
export function clearVoidedDeathMark(tx, { id }) {
  return tx.$executeRaw`
    UPDATE patient SET deceased_at = NULL, deceased_source = NULL, deceased_source_id = NULL, version = version + 1
     WHERE id = ${id}::uuid AND deceased_source = 'INPATIENT_DEATH'
       AND EXISTS (SELECT 1 FROM ip_end_record r WHERE r.id = deceased_source_id AND r.status = 'VOIDED')`;
}
