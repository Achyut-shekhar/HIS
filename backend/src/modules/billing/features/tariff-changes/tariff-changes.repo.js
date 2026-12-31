// SQL of tariff changes: the reads the line checks need (set-based: one query
// each for the codes, the pending catalogue creations, every row of every key,
// and the pending lines), the change's own writes, and the apply handler's
// reads and writes. Every value is bound as a parameter by the tagged
// templates; there is no unsafe raw SQL here. Money comes back as text
// (amount_paise::text) for fromDbPaise, dates as YYYY-MM-DD text.
import { Prisma } from "@prisma/client";
import { toDbDate } from "#platform/db/dates.js";
import { toDbPaise } from "#platform/db/money.js";
import { keyArrays, NO_DOCTOR } from "../../internal/keys.js";

/** The approval kind of a tariff change (its approval_request.kind). */
export const KIND = "billing.tariff_change";

/** Price lists with these codes: [{ id, code, name, active }]. */
export function priceListsByCode(db, codes) {
  return db.$queryRaw`SELECT id::text AS id, code, name, active FROM price_list WHERE code = ANY(${codes}::text[])`;
}

/** Services with these codes: [{ id, code, name, active, doctorPricing }]. */
export function servicesByCode(db, codes) {
  return db.$queryRaw`
    SELECT id::text AS id, code, name, active, doctor_pricing AS "doctorPricing"
      FROM billable_service WHERE code = ANY(${codes}::text[])`;
}

/** For codes no service has: the PENDING catalogue changes that would create them, [{ code, approvalRequestId }], oldest first. */
export function pendingServiceCreates(db, codes) {
  return db.$queryRaw`
    SELECT l.code, r.id::text AS "approvalRequestId"
      FROM catalogue_change_line l
      JOIN approval_request r ON r.kind = 'billing.catalogue_change' AND r.subject_id = l.catalogue_change_id
     WHERE l.op = 'SERVICE_CREATE' AND l.code = ANY(${codes}::text[]) AND r.status = 'PENDING'
     ORDER BY r.created_at, r.id`;
}

// The keys of a query, unnested: k(list_id, service_id, doctor_id), NO_DOCTOR for none.
const keysTable = (keys) => {
  const { lists, services, doctors } = keyArrays(keys);
  return Prisma.sql`unnest(${lists}::uuid[], ${services}::uuid[], ${doctors}::uuid[]) AS k(list_id, service_id, doctor_id)`;
};
const NIL = Prisma.sql`${NO_DOCTOR}::uuid`;

/**
 * Every tariff row of `keys` ([{ priceListId, serviceId, doctorId }]), void
 * rows included: [{ id, priceListId, serviceId, doctorId, amountPaise,
 * validFrom, validTo }]. With `lock`, the rows are locked FOR UPDATE until
 * the transaction ends (the apply handler).
 */
export async function rowsOfKeys(db, keys, { lock = false } = {}) {
  if (keys.length === 0) return [];
  const forUpdate = lock ? Prisma.sql`FOR UPDATE OF t` : Prisma.empty;
  return db.$queryRaw`
    SELECT t.id::text AS id, t.price_list_id::text AS "priceListId", t.service_id::text AS "serviceId", t.doctor_id::text AS "doctorId",
           t.amount_paise::text AS "amountPaise", t.valid_from::text AS "validFrom", t.valid_to::text AS "validTo"
      FROM tariff t
      JOIN ${keysTable(keys)}
        ON t.price_list_id = k.list_id AND t.service_id = k.service_id AND coalesce(t.doctor_id, ${NIL}) = k.doctor_id
     ORDER BY t.valid_from, t.id
     ${forUpdate}`;
}

/**
 * Lines of PENDING tariff changes effective on or after `today` for any of
 * `keys`: [{ priceListId, serviceId, doctorId, approvalRequestId }], oldest
 * request first. A request whose date has passed can never be approved, so it
 * blocks nothing.
 */
export async function pendingLinesOfKeys(db, keys, { today }) {
  if (keys.length === 0) return [];
  return db.$queryRaw`
    SELECT l.price_list_id::text AS "priceListId", l.service_id::text AS "serviceId", l.doctor_id::text AS "doctorId",
           r.id::text AS "approvalRequestId"
      FROM tariff_change_line l
      JOIN ${keysTable(keys)}
        ON l.price_list_id = k.list_id AND l.service_id = k.service_id AND coalesce(l.doctor_id, ${NIL}) = k.doctor_id
      JOIN tariff_change c ON c.id = l.tariff_change_id
      JOIN approval_request r ON r.kind = ${KIND} AND r.subject_id = c.id
     WHERE r.status = 'PENDING' AND c.effective_from >= ${today}::date
     ORDER BY r.created_at, r.id`;
}

/** Inserts the change header: { id }. The database stamps who and when. */
export function insertChange(tx, { effectiveFrom, reason, note, source, lineCount }) {
  return tx.tariffChange.create({
    data: { effectiveFrom: toDbDate(effectiveFrom), reason, note, source, lineCount },
    select: { id: true },
  });
}

/** Inserts the change's lines (before its approval request: the lines freeze then). */
export async function insertLines(tx, changeId, lines) {
  await tx.tariffChangeLine.createMany({
    data: lines.map((l) => ({
      tariffChangeId: changeId,
      lineNo: l.lineNo,
      sourceRow: l.sourceRow ?? null,
      priceListId: l.priceListId,
      serviceId: l.serviceId,
      doctorId: l.doctorId,
      action: l.action,
      amountPaise: l.amountPaise === null ? null : toDbPaise(l.amountPaise),
      basisTariffId: l.basisTariffId,
      basisAmountPaise: l.basisAmountPaise === null ? null : toDbPaise(l.basisAmountPaise),
    })),
  });
}

/** The change header, or null: { id, effectiveFrom, reason, note, source, fileName, fileSha256, lineCount }. */
export async function findChange(db, id) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, effective_from::text AS "effectiveFrom", reason::text AS reason, note, source::text AS source,
           file_name AS "fileName", file_sha256 AS "fileSha256", line_count AS "lineCount"
      FROM tariff_change WHERE id = ${id}::uuid`;
  return row ?? null;
}

/**
 * The change's lines by line_no, each with what the checks and the screens
 * need of its list, service, doctor and basis row.
 */
export function linesOfChange(db, changeId) {
  return db.$queryRaw`
    SELECT l.line_no AS "lineNo", l.source_row AS "sourceRow",
           l.price_list_id::text AS "priceListId", p.code AS "priceListCode", p.name AS "priceListName", p.active AS "priceListActive",
           l.service_id::text AS "serviceId", s.code AS "serviceCode", s.name AS "serviceName", s.active AS "serviceActive",
           s.doctor_pricing AS "serviceDoctorPricing",
           l.doctor_id::text AS "doctorId", st.employee_no AS "doctorEmployeeNo", st.full_name AS "doctorFullName",
           l.action::text AS action, l.amount_paise::text AS "amountPaise",
           l.basis_tariff_id::text AS "basisTariffId", l.basis_amount_paise::text AS "basisAmountPaise",
           b.valid_from::text AS "basisValidFrom", l.id::text AS "lineId"
      FROM tariff_change_line l
      JOIN price_list p ON p.id = l.price_list_id
      JOIN billable_service s ON s.id = l.service_id
      LEFT JOIN staff st ON st.id = l.doctor_id
      LEFT JOIN tariff b ON b.id = l.basis_tariff_id
     WHERE l.tariff_change_id = ${changeId}::uuid
     ORDER BY l.line_no`;
}

/** The effective date of each change in `ids`: Map<changeId, YYYY-MM-DD>. */
export async function effectiveDates(db, ids) {
  if (ids.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT id::text AS id, effective_from::text AS "effectiveFrom" FROM tariff_change WHERE id = ANY(${ids}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r.effectiveFrom]));
}

/** The tariff change a billing.tariff_change request is about, or null. */
export async function changeOfRequest(db, approvalRequestId) {
  const [row] = await db.$queryRaw`
    SELECT subject_id::text AS id FROM approval_request WHERE id = ${approvalRequestId}::uuid AND kind = ${KIND}`;
  return row?.id ?? null;
}

/**
 * Ends rows, as one statement: [{ tariffId, validTo }]. Only a row still open
 * is touched; returns the count (the caller checks it). The trigger
 * tariff_before_write checks each against its approved line.
 */
export function endRows(tx, ends) {
  if (ends.length === 0) return 0;
  const ids = ends.map((e) => e.tariffId);
  const dates = ends.map((e) => e.validTo);
  return tx.$executeRaw`
    UPDATE tariff t SET valid_to = v.d
      FROM unnest(${ids}::uuid[], ${dates}::date[]) AS v(id, d)
     WHERE t.id = v.id AND t.valid_to IS NULL`;
}

/** Inserts new open-ended rows: [{ priceListId, serviceId, doctorId, amountPaise, validFrom, changeLineId }]. Returns the count. */
export async function insertRows(tx, rows) {
  if (rows.length === 0) return 0;
  const { count } = await tx.tariff.createMany({
    data: rows.map((r) => ({
      priceListId: r.priceListId,
      serviceId: r.serviceId,
      doctorId: r.doctorId,
      amountPaise: toDbPaise(r.amountPaise),
      validFrom: toDbDate(r.validFrom),
      changeLineId: r.changeLineId,
    })),
  });
  return count;
}
