// Indents, issues and transfers (tables pharmacy_indent, pharmacy_indent_line, pharmacy_issue, pharmacy_issue_row; slice 29, E6 and E7). Quantities are UNITS. Raw SQL; ids and dates as text.
// The database's own rules (HIS38, HIS17) back every check the services make.
import { Prisma } from "@prisma/client";

const ITEM_NAME = Prisma.sql`trim(concat_ws(' ', coalesce(g.name, i.brand_name), i.strength))`;

/** Kinds of unit that raise indents (every unit that works with stock except the offices and the store itself). */
export const INDENT_UNIT_KINDS = Object.freeze(["WARD", "ICU", "OPD", "EMERGENCY", "OT", "LAB", "RADIOLOGY", "PHARMACY"]);

/** The units an indent may be raised for: active, of a kind that works with stock, not the unit that holds the main store. ids = null for every unit. */
export function indentUnits(db, ids) {
  const only = ids === null ? Prisma.empty : Prisma.sql`AND u.id = ANY(${ids}::uuid[])`;
  return db.$queryRaw`
    SELECT u.id::text AS id, u.code, u.name, u.kind::text AS kind, (s.id IS NOT NULL) AS "holdsStock", s.kind::text AS "storeKind"
      FROM unit u LEFT JOIN pharmacy_store s ON s.unit_id = u.id AND s.active
     WHERE u.active AND u.kind::text = ANY(${INDENT_UNIT_KINDS}::text[]) AND s.kind IS DISTINCT FROM 'MAIN' ${only}
     ORDER BY u.name, u.id`;
}

/** One such unit with its store, or null. */
export async function indentUnitById(db, id) {
  const [r] = await indentUnits(db, [id]);
  return r ?? null;
}

/** The main store: { id } or null. */
export async function mainStore(db) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM pharmacy_store WHERE kind = 'MAIN' AND active ORDER BY code LIMIT 1`;
  return r ?? null;
}
/** The in-transit store: { id } or null. */
export async function transitStore(db) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM pharmacy_store WHERE kind = 'TRANSIT' AND active ORDER BY code LIMIT 1`;
  return r ?? null;
}
/** The active store sitting on a unit that receives transfers (PHARMACY or OT): { id, code, kind, unitId } or null. */
export async function transferStoreOfUnit(db, unitId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, code, kind::text AS kind, unit_id::text AS "unitId" FROM pharmacy_store WHERE unit_id = ${unitId}::uuid AND active AND kind IN ('PHARMACY', 'OT')`;
  return r ?? null;
}
/** The store of a unit (any kind): { id, kind } or null. */
export async function storeOfUnit(db, unitId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, code, kind::text AS kind FROM pharmacy_store WHERE unit_id = ${unitId}::uuid AND active`;
  return r ?? null;
}

/** The items among `ids`: Map<id, { kind, active, inFormulary }>. */
export async function itemFacts(db, ids) {
  const rows = await db.$queryRaw`SELECT id::text AS id, kind::text AS kind, active, in_formulary AS "inFormulary" FROM drug_item WHERE id = ANY(${ids}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r]));
}

/** Items (by id) with an approved non-formulary use in the last 30 hospital days, any patient: Set<itemId>. */
export async function itemsWithRecentApprovedUse(db, itemIds) {
  if (itemIds.length === 0) return new Set();
  const rows = await db.$queryRaw`
    SELECT DISTINCT item_id::text AS id FROM pharmacy_non_formulary_use
     WHERE item_id = ANY(${itemIds}::uuid[]) AND status = 'APPROVED' AND (decided_at AT TIME ZONE 'Asia/Kolkata')::date + 30 >= public.hospital_today()`;
  return new Set(rows.map((r) => r.id));
}

// ---- Usual use (E6, ST10): the units the unit used of each item in the last 90 hospital days (today and the 89 days before it).
const USUAL_LEDGER_REASONS = ["DISPENSE", "DISPENSE_CANCEL", "IP_DISPENSE", "IP_DISPENSE_CANCEL", "IP_RETURN", "OT_USE", "OT_USE_CANCEL"];
/**
 * Map<itemId, units>. A unit that holds a pharmacy or OT store used what left that store by dispense, ward dispense and OT use (net of cancels and returns; a transfer is not use);
 * any other unit used what it was issued.
 */
export async function usualUse(db, { unitId, itemIds }) {
  if (itemIds.length === 0) return new Map();
  const store = await storeOfUnit(db, unitId);
  const rows =
    store && (store.kind === "PHARMACY" || store.kind === "OT")
      ? await db.$queryRaw`
          SELECT b.item_id::text AS "itemId", greatest(0, sum(-k.quantity))::int AS units
            FROM stock_ledger k JOIN drug_batch b ON b.id = k.batch_id
           WHERE k.store_id = ${store.id}::uuid AND k.reason::text = ANY(${USUAL_LEDGER_REASONS}::text[]) AND b.item_id = ANY(${itemIds}::uuid[])
             AND public.hospital_date(k.created_at) > public.hospital_today() - 90
           GROUP BY b.item_id`
      : await db.$queryRaw`
          SELECT r.item_id::text AS "itemId", sum(r.units)::int AS units
            FROM pharmacy_issue_row r JOIN pharmacy_issue i ON i.id = r.issue_id
           WHERE i.to_unit_id = ${unitId}::uuid AND r.item_id = ANY(${itemIds}::uuid[]) AND public.hospital_date(i.created_at) > public.hospital_today() - 90
           GROUP BY r.item_id`;
  return new Map(rows.map((r) => [r.itemId, r.units]));
}

// ---- Indents
const INDENT_COLUMNS = Prisma.sql`
  n.id::text AS id, n.number, n.status, n.version, n.note, n.unit_id::text AS "unitId", u.code AS "unitCode", u.name AS "unitName", n.created_at AS "createdAt",
  to_char(n.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdText", n.created_by_id::text AS "createdById",
  (SELECT count(*)::int FROM pharmacy_indent_line l WHERE l.indent_id = n.id) AS "lineCount",
  (SELECT count(*)::int FROM pharmacy_indent_line l WHERE l.indent_id = n.id AND (l.units90 = 0 OR l.requested * 2 > l.units90)) AS "highlightedCount",
  (SELECT coalesce(sum(l.issued), 0)::int FROM pharmacy_indent_line l WHERE l.indent_id = n.id) AS "issuedUnits",
  coalesce(his_user_staff_id(n.created_by_id)::text, n.created_by_id::text) AS "raisedStaffId",
  coalesce(his_user_staff_name(n.created_by_id), ru.display_name) AS "raisedName"`;
const INDENT_FROM = Prisma.sql`FROM pharmacy_indent n JOIN unit u ON u.id = n.unit_id JOIN app_user ru ON ru.id = n.created_by_id`;

const indentRow = (r) => ({
  id: r.id,
  number: r.number,
  status: r.status,
  version: r.version,
  note: r.note,
  unit: { id: r.unitId, code: r.unitCode, name: r.unitName },
  createdAt: r.createdAt.toISOString(),
  createdText: r.createdText,
  createdById: r.createdById,
  lineCount: r.lineCount,
  highlightedCount: r.highlightedCount,
  issuedUnits: r.issuedUnits,
  raisedBy: { staffId: r.raisedStaffId, fullName: r.raisedName },
});

export async function indentById(db, id) {
  const [r] = await db.$queryRaw`SELECT ${INDENT_COLUMNS} ${INDENT_FROM} WHERE n.id = ${id}::uuid`;
  return r ? indentRow(r) : null;
}

/** A page of indents, newest first. unitIds = null for every unit; after = { at, id }. */
export async function listIndents(db, { status, unitId, unitIds, after, limit }) {
  const st = status ? Prisma.sql`AND n.status = ${status}` : Prisma.empty;
  const un = unitId ? Prisma.sql`AND n.unit_id = ${unitId}::uuid` : Prisma.empty;
  const scope = unitIds === null ? Prisma.empty : Prisma.sql`AND n.unit_id = ANY(${unitIds}::uuid[])`;
  const pg = after ? Prisma.sql`AND (n.created_at, n.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : Prisma.empty;
  const rows = await db.$queryRaw`SELECT ${INDENT_COLUMNS} ${INDENT_FROM} WHERE true ${st} ${un} ${scope} ${pg} ORDER BY n.created_at DESC, n.id DESC LIMIT ${limit}`;
  return rows.map(indentRow);
}

/** The indent row locked FOR UPDATE: { id, status, version, unitId, createdById } or null. */
export async function lockIndent(tx, id) {
  const [r] = await tx.$queryRaw`SELECT id::text AS id, status, version, unit_id::text AS "unitId", created_by_id::text AS "createdById" FROM pharmacy_indent WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

const lineRow = (r) => ({
  id: r.id,
  indentId: r.indentId,
  item: { id: r.itemId, code: r.itemCode, name: r.itemName, essential: r.essential },
  itemKind: r.itemKind,
  requested: r.requested,
  issued: r.issued,
  closeReason: r.closeReason,
  closeNote: r.closeNote,
  units90: r.units90,
});
const LINE_COLUMNS = Prisma.sql`
  l.id::text AS id, l.indent_id::text AS "indentId", l.item_id::text AS "itemId", i.code AS "itemCode", ${ITEM_NAME} AS "itemName", coalesce(g.essential, false) AS essential,
  i.kind::text AS "itemKind", l.requested, l.issued, l.close_reason AS "closeReason", l.close_note AS "closeNote", l.units90`;
const LINE_FROM = Prisma.sql`FROM pharmacy_indent_line l JOIN drug_item i ON i.id = l.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id`;

/** The lines of the indents: Map<indentId, [line]> in item-name order. */
export async function linesOf(db, indentIds) {
  const out = new Map(indentIds.map((id) => [id, []]));
  if (indentIds.length === 0) return out;
  const rows = await db.$queryRaw`SELECT ${LINE_COLUMNS} ${LINE_FROM} WHERE l.indent_id = ANY(${indentIds}::uuid[]) ORDER BY ${ITEM_NAME}, l.id`;
  for (const r of rows) out.get(r.indentId).push(lineRow(r));
  return out;
}

/** The indent's lines locked FOR UPDATE in id order. */
export async function lockLines(tx, indentId) {
  await tx.$queryRaw`SELECT id FROM pharmacy_indent_line WHERE indent_id = ${indentId}::uuid ORDER BY id FOR UPDATE`;
  return (await linesOf(tx, [indentId])).get(indentId);
}

export async function insertIndent(tx, { number, unitId, note }) {
  const [r] = await tx.$queryRaw`INSERT INTO pharmacy_indent (number, unit_id, note) VALUES (${number}, ${unitId}::uuid, ${note}) RETURNING id::text AS id`;
  return r.id;
}
export async function insertLine(tx, { indentId, itemId, requested, units90 }) {
  await tx.$executeRaw`INSERT INTO pharmacy_indent_line (indent_id, item_id, requested, units90) VALUES (${indentId}::uuid, ${itemId}::uuid, ${requested}, ${units90})`;
}
/** Moves the line: issued rises by `issuedMore`; a closing reason is set once. */
export async function updateLine(tx, { id, issuedMore, closeReason, closeNote }) {
  const n = await tx.$executeRaw`
    UPDATE pharmacy_indent_line SET issued = issued + ${issuedMore}, close_reason = coalesce(${closeReason}, close_reason), close_note = CASE WHEN ${closeReason}::text IS NULL THEN close_note ELSE ${closeNote} END
     WHERE id = ${id}::uuid`;
  if (n !== 1) throw new Error("pharmacy indent: the locked line did not change");
}
export async function setIndentStatus(tx, { id, status, cancelReason = null }) {
  const n = await tx.$executeRaw`UPDATE pharmacy_indent SET status = ${status}, cancel_reason = ${cancelReason}, version = version + 1 WHERE id = ${id}::uuid`;
  if (n !== 1) throw new Error("pharmacy indent: the locked indent did not change");
}

// ---- Issues
const ISSUE_COLUMNS = Prisma.sql`
  s.id::text AS id, s.number, s.status, s.version, s.indent_id::text AS "indentId", n.number AS "indentNumber", s.to_unit_id::text AS "toUnitId", u.code AS "toUnitCode", u.name AS "toUnitName",
  s.created_by_id::text AS "issuedUserId", s.to_store_id::text AS "toStoreId", st.code AS "toStoreCode", st.unit_id::text AS "toStoreUnitId", s.short_reason AS "shortReason", s.received_at AS "receivedAt", s.created_at AS "createdAt",
  to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdText",
  coalesce(his_user_staff_id(s.created_by_id)::text, s.created_by_id::text) AS "issuedStaffId", coalesce(his_user_staff_name(s.created_by_id), iu.display_name) AS "issuedName",
  coalesce(his_user_staff_id(s.received_by_id)::text, s.received_by_id::text) AS "receivedStaffId", coalesce(his_user_staff_name(s.received_by_id), rcu.display_name) AS "receivedName",
  (SELECT coalesce(sum(r.units), 0)::int FROM pharmacy_issue_row r WHERE r.issue_id = s.id) AS "totalUnits",
  (SELECT coalesce(sum(r.units - r.received_units), 0)::int FROM pharmacy_issue_row r WHERE r.issue_id = s.id AND r.received_units IS NOT NULL) AS "shortUnits"`;
const ISSUE_FROM = Prisma.sql`
  FROM pharmacy_issue s JOIN pharmacy_indent n ON n.id = s.indent_id JOIN unit u ON u.id = s.to_unit_id LEFT JOIN pharmacy_store st ON st.id = s.to_store_id
  JOIN app_user iu ON iu.id = s.created_by_id LEFT JOIN app_user rcu ON rcu.id = s.received_by_id`;

const issueRow = (r) => ({
  id: r.id,
  number: r.number,
  status: r.status,
  version: r.version,
  indentId: r.indentId,
  indentNumber: r.indentNumber,
  toUnit: { id: r.toUnitId, code: r.toUnitCode, name: r.toUnitName },
  toStore: r.toStoreId === null ? null : { id: r.toStoreId, code: r.toStoreCode },
  toStoreUnitId: r.toStoreUnitId,
  issuedAt: r.createdAt.toISOString(),
  createdText: r.createdText,
  issuedBy: { staffId: r.issuedStaffId, fullName: r.issuedName },
  issuedUserId: r.issuedUserId,
  totalUnits: r.totalUnits,
  shortUnits: r.shortUnits,
  short: r.shortUnits > 0,
  shortReason: r.shortReason,
  receivedAt: r.receivedAt ? r.receivedAt.toISOString() : null,
  receivedBy: r.receivedStaffId ? { staffId: r.receivedStaffId, fullName: r.receivedName ?? "" } : null,
});

export async function issueById(db, id) {
  const [r] = await db.$queryRaw`SELECT ${ISSUE_COLUMNS} ${ISSUE_FROM} WHERE s.id = ${id}::uuid`;
  return r ? issueRow(r) : null;
}

/**
 * A page of issues, newest first. visible: { all: true } or { unitIds } (an issue is seen when its unit is among them). transfersOnly: only issues to a store;
 * storeCode and `inTransitFirst` for the transfers list. after = { at, id }.
 */
export async function listIssues(db, { status, toUnitId, short, visibleUnitIds, transfersOnly, storeUnitIds, storeCode, inTransitFirst, after, limit }) {
  const st = status ? Prisma.sql`AND s.status = ${status}` : Prisma.empty;
  const un = toUnitId ? Prisma.sql`AND s.to_unit_id = ${toUnitId}::uuid` : Prisma.empty;
  const sh = short
    ? Prisma.sql`AND s.status IN ('ACKNOWLEDGED', 'RECEIVED') AND EXISTS (SELECT 1 FROM pharmacy_issue_row r WHERE r.issue_id = s.id AND r.received_units < r.units)`
    : Prisma.empty;
  const vis = visibleUnitIds === null || visibleUnitIds === undefined ? Prisma.empty : Prisma.sql`AND s.to_unit_id = ANY(${visibleUnitIds}::uuid[])`;
  const tr = transfersOnly ? Prisma.sql`AND s.to_store_id IS NOT NULL` : Prisma.empty;
  const su = storeUnitIds === null || storeUnitIds === undefined ? Prisma.empty : Prisma.sql`AND st.unit_id = ANY(${storeUnitIds}::uuid[])`;
  const sc = storeCode ? Prisma.sql`AND st.code = ${storeCode}` : Prisma.empty;
  const pg = after ? Prisma.sql`AND (s.created_at, s.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : Prisma.empty;
  const order = inTransitFirst ? Prisma.sql`ORDER BY (s.status = 'IN_TRANSIT') DESC, s.created_at DESC, s.id DESC` : Prisma.sql`ORDER BY s.created_at DESC, s.id DESC`;
  const rows = await db.$queryRaw`SELECT ${ISSUE_COLUMNS} ${ISSUE_FROM} WHERE true ${st} ${un} ${sh} ${vis} ${tr} ${su} ${sc} ${pg} ${order} LIMIT ${limit}`;
  return rows.map(issueRow);
}

/** The issue row locked FOR UPDATE: { id, status, version, toUnitId, toStoreId, indentId } or null. */
export async function lockIssue(tx, id) {
  const [r] = await tx.$queryRaw`SELECT id::text AS id, status, version, to_unit_id::text AS "toUnitId", to_store_id::text AS "toStoreId", indent_id::text AS "indentId", created_by_id::text AS "issuedUserId" FROM pharmacy_issue WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

const ROW_COLUMNS = Prisma.sql`
  r.id::text AS id, r.issue_id::text AS "issueId", r.line_id::text AS "lineId", r.item_id::text AS "itemId", i.code AS "itemCode", ${ITEM_NAME} AS "itemName", r.batch_id::text AS "batchId",
  b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate", r.units, r.received_units AS "receivedUnits", r.leg2_id::text AS "leg2Id"`;
const ROW_FROM = Prisma.sql`FROM pharmacy_issue_row r JOIN drug_item i ON i.id = r.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id JOIN drug_batch b ON b.id = r.batch_id`;

/** The rows of the issues: Map<issueId, [row]> in item-name, expiry, batch order. */
export async function rowsOf(db, issueIds) {
  const out = new Map(issueIds.map((id) => [id, []]));
  if (issueIds.length === 0) return out;
  const rows = await db.$queryRaw`SELECT ${ROW_COLUMNS} ${ROW_FROM} WHERE r.issue_id = ANY(${issueIds}::uuid[]) ORDER BY ${ITEM_NAME}, b.expiry_date, b.batch_no, r.id`;
  for (const r of rows) {
    out.get(r.issueId).push({
      id: r.id,
      lineId: r.lineId,
      item: { id: r.itemId, code: r.itemCode, name: r.itemName },
      batchId: r.batchId,
      batchNo: r.batchNo,
      expiryDate: r.expiryDate,
      units: r.units,
      receivedUnits: r.receivedUnits,
      leg2Id: r.leg2Id,
    });
  }
  return out;
}

export async function insertIssue(tx, { number, indentId, toUnitId, toStoreId, status }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO pharmacy_issue (number, indent_id, to_unit_id, to_store_id, status) VALUES (${number}, ${indentId}::uuid, ${toUnitId}::uuid, ${toStoreId}::uuid, ${status}) RETURNING id::text AS id`;
  return r.id;
}
export async function insertRow(tx, { issueId, lineId, itemId, batchId, units }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO pharmacy_issue_row (issue_id, line_id, item_id, batch_id, units) VALUES (${issueId}::uuid, ${lineId}::uuid, ${itemId}::uuid, ${batchId}::uuid, ${units}) RETURNING id::text AS id`;
  return r.id;
}
export async function setRowReceived(tx, { id, receivedUnits }) {
  const n = await tx.$executeRaw`UPDATE pharmacy_issue_row SET received_units = ${receivedUnits} WHERE id = ${id}::uuid`;
  if (n !== 1) throw new Error("pharmacy issue: the locked row did not change");
}
export async function setIssueReceived(tx, { id, status, shortReason }) {
  const n = await tx.$executeRaw`UPDATE pharmacy_issue SET status = ${status}, short_reason = ${shortReason}, version = version + 1 WHERE id = ${id}::uuid`;
  if (n !== 1) throw new Error("pharmacy issue: the locked issue did not change");
}

/** Units in transit to a store, by item, for Below reorder level: Map<itemId, units> (issues IN_TRANSIT to the store). */
export async function inTransitUnits(db, storeId) {
  const rows = await db.$queryRaw`
    SELECT r.item_id::text AS "itemId", sum(r.units)::int AS units FROM pharmacy_issue_row r JOIN pharmacy_issue i ON i.id = r.issue_id
     WHERE i.to_store_id = ${storeId}::uuid AND i.status = 'IN_TRANSIT' GROUP BY r.item_id`;
  return new Map(rows.map((r) => [r.itemId, r.units]));
}

/** The batches of the items in the main store with stock, soonest expiry first: [{ itemId, batchId, batchNo, expiryDate, onHand }] (the plan view; no lock). */
export async function mainBatches(db, { storeId, itemIds }) {
  if (itemIds.length === 0) return [];
  return db.$queryRaw`
    SELECT b.item_id::text AS "itemId", b.id::text AS "batchId", b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate", s.on_hand AS "onHand"
      FROM stock_balance s JOIN drug_batch b ON b.id = s.batch_id
     WHERE s.store_id = ${storeId}::uuid AND b.item_id = ANY(${itemIds}::uuid[]) AND s.on_hand > 0
     ORDER BY b.expiry_date, b.batch_no, b.id`;
}
