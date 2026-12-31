// What the API shows of a patient, built in one place so every route shows the
// same shape and nothing more.
//
// - PatientSummary: lists (search results, duplicate candidates). The mobile
//   is shown as its last 4 digits only, so a list never spreads full numbers.
// - PatientDetail: one opened record (GET /patients/:id, registration). The
//   summary plus the full mobile, address, active identifiers, version and
//   who registered it.
//
// Reads only: logging who read what (recordAccess, recordLookup) is the
// caller's job, in the same transaction.
import { fromDbDate } from "#platform/db/dates.js";
import { pendingRequestIds } from "../features/merge/merge.repo.js";
import { deceasedMarkOf } from "./deceased.js";

/** Prisma select for a PatientSummary. */
export const SUMMARY_SELECT = Object.freeze({
  id: true,
  uhid: true,
  status: true,
  mergedInto: { select: { id: true, uhid: true } },
  fullName: true,
  sex: true,
  birthDate: true,
  birthDateEstimated: true,
  isUnknown: true,
  deceasedAt: true,
  deceasedSource: true,
  mobile: true,
  relativeRelation: true,
  relativeName: true,
  cityOrVillage: true,
  pinCode: true,
});

/** Prisma select for a PatientDetail (who registered it is read separately: no relation to app_user). */
export const DETAIL_SELECT = Object.freeze({
  ...SUMMARY_SELECT,
  relativePhone: true,
  email: true,
  addressLine: true,
  version: true,
  createdAt: true,
  createdById: true,
  identifiers: {
    where: { revokedAt: null },
    select: { id: true, kind: true, value: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
});

/** A row read with SUMMARY_SELECT -> PatientSummary. */
export function toSummary(row) {
  return {
    id: row.id,
    uhid: row.uhid,
    status: row.status,
    mergedInto: row.mergedInto ? { id: row.mergedInto.id, uhid: row.mergedInto.uhid } : null,
    fullName: row.fullName,
    sex: row.sex,
    birthDate: fromDbDate(row.birthDate),
    birthDateEstimated: row.birthDateEstimated,
    isUnknown: row.isUnknown,
    deceased: deceasedMarkOf(row), // slice 25: { at, date, source } or null
    relative: row.relativeRelation ? { relation: row.relativeRelation, name: row.relativeName } : null,
    mobileLast4: row.mobile ? row.mobile.slice(-4) : null,
    cityOrVillage: row.cityOrVillage,
    pinCode: row.pinCode,
  };
}

/** A row read with DETAIL_SELECT, and the registering user ({ displayName } or null) -> PatientDetail. */
export function toDetail(row, registeredBy) {
  return {
    ...toSummary(row),
    mobile: row.mobile,
    relativePhone: row.relativePhone ?? null,
    email: row.email ?? null,
    addressLine: row.addressLine,
    identifiers: row.identifiers.map(({ id, kind, value }) => ({ id, kind, value })),
    version: row.version,
    registeredAt: row.createdAt.toISOString(),
    registeredBy: registeredBy ? { displayName: registeredBy.displayName } : null,
  };
}

/** The PatientDetail of patient `id`, or null when there is none. `db` is a transaction or the client. */
export async function loadDetail(db, id, { mergeReasons = false } = {}) {
  const row = await db.patient.findUnique({ where: { id }, select: DETAIL_SELECT });
  if (!row) return null;
  const registeredBy = await db.user.findUnique({ where: { id: row.createdById }, select: { displayName: true } });
  return { ...toDetail(row, registeredBy), ...(await mergeFields(db, row, { mergeReasons })) };
}

/**
 * What a merge adds to a record (slice 15, contract patientMergeFields): on a MERGED record, where it went and when; on a survivor, the
 * records merged into it (reversed merges are absent); and whether a merge or reversal of it waits for approval. The merge's reason is
 * shown only to a reader with patients.merge.read (`mergeReasons`). The seed grants that to the medical records officer, the medical superintendent, the front office and the emergency desk (who propose merges and reverse them), so all four read the reason; a role that must not would need the permission split (open decision).
 */
export async function mergeFields(db, row, { mergeReasons = false } = {}) {
  const [mergedInto] = row.mergedInto
    ? await db.$queryRaw`SELECT m.merged_at AS "mergedAt" FROM patient_merge m WHERE m.merged_id = ${row.id}::uuid AND m.reversed_at IS NULL ORDER BY m.merged_at DESC LIMIT 1`
    : [];
  const records = await db.$queryRaw`
    SELECT m.id::text AS "mergeId", g.id::text AS id, g.uhid, m.merged_at AS "mergedAt", m.reason
      FROM patient g
      JOIN LATERAL (SELECT x.id, x.merged_at, x.reason FROM patient_merge x WHERE x.merged_id = g.id AND x.reversed_at IS NULL ORDER BY x.merged_at DESC LIMIT 1) m ON true
     WHERE g.merged_into_id = ${row.id}::uuid
     ORDER BY m.merged_at DESC, g.uhid`;
  const pending = await pendingRequestIds(db, [row.id]);
  return {
    mergedInto: row.mergedInto ? { id: row.mergedInto.id, uhid: row.mergedInto.uhid, mergedAt: (mergedInto?.mergedAt ?? row.createdAt).toISOString() } : null,
    mergedRecords: records.map((r) => ({ mergeId: r.mergeId, id: r.id, uhid: r.uhid, mergedAt: r.mergedAt.toISOString(), reason: mergeReasons ? r.reason : null })),
    mergePending: pending.length > 0,
  };
}

/** PatientSummaries for `ids`, in the order given; ids with no patient are left out. */
export async function loadSummaries(db, ids) {
  if (ids.length === 0) return [];
  const rows = await db.patient.findMany({ where: { id: { in: ids } }, select: SUMMARY_SELECT });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.filter((id) => byId.has(id)).map((id) => toSummary(byId.get(id)));
}
