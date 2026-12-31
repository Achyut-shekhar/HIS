// Rate contracts and their proposed changes (tables pharmacy_rate_contract and pharmacy_rate_contract_change, slice 29, E3). Money is selected as text.
// A contract starts only by an approved CREATE and ends (valid_to) only by an approved END, decided in the same transaction (pharmacy_rate_contract_guard, HIS38).
import { Prisma } from "@prisma/client";
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";

export const KIND = "pharmacy.rate_contract";

const ITEM_NAME = Prisma.sql`trim(concat_ws(' ', coalesce(g.name, i.brand_name), i.strength))`;
const contractRow = (r) => ({
  id: r.id,
  vendor: { id: r.vendorId, name: r.vendorName },
  item: { id: r.itemId, code: r.itemCode, name: r.itemName, essential: r.essential },
  packSize: r.packSize,
  ratePackPaise: fromDbPaise(r.rate),
  validFrom: r.validFrom,
  validTo: r.validTo,
});

const CONTRACT_COLUMNS = Prisma.sql`
  c.id::text AS id, c.vendor_id::text AS "vendorId", v.name AS "vendorName", c.item_id::text AS "itemId", i.code AS "itemCode", ${ITEM_NAME} AS "itemName",
  coalesce(g.essential, false) AS essential, c.pack_size AS "packSize", c.rate_pack_paise::text AS rate, c.valid_from::text AS "validFrom", c.valid_to::text AS "validTo"`;

/** Contracts (current, starting later, ended), newest start first, at most `limit`. */
export async function contracts(db, { itemId, vendorId, limit }) {
  const rows = await db.$queryRaw`
    SELECT ${CONTRACT_COLUMNS}
      FROM pharmacy_rate_contract c JOIN vendor v ON v.id = c.vendor_id JOIN drug_item i ON i.id = c.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE (${itemId}::uuid IS NULL OR c.item_id = ${itemId}::uuid) AND (${vendorId}::uuid IS NULL OR c.vendor_id = ${vendorId}::uuid)
     ORDER BY c.valid_from DESC, v.name, c.id LIMIT ${limit}`;
  return rows.map(contractRow);
}

export async function contractById(db, id) {
  const [row] = await db.$queryRaw`
    SELECT ${CONTRACT_COLUMNS}
      FROM pharmacy_rate_contract c JOIN vendor v ON v.id = c.vendor_id JOIN drug_item i ON i.id = c.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE c.id = ${id}::uuid`;
  return row ? contractRow(row) : null;
}

/** The contract row locked FOR UPDATE: { id, vendorId, itemId, validFrom, validTo } or null. */
export async function lockContract(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, vendor_id::text AS "vendorId", item_id::text AS "itemId", valid_from::text AS "validFrom", valid_to::text AS "validTo"
      FROM pharmacy_rate_contract WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

/** Another contract of the vendor and item that overlaps [from, to] (to null = open), other than `exceptId`: { id } or null. */
export async function overlapping(db, { vendorId, itemId, from, to, exceptId = null }) {
  const [r] = await db.$queryRaw`
    SELECT id::text AS id FROM pharmacy_rate_contract
     WHERE vendor_id = ${vendorId}::uuid AND item_id = ${itemId}::uuid AND (${exceptId}::uuid IS NULL OR id <> ${exceptId}::uuid)
       AND daterange(valid_from, coalesce(valid_to + 1, 'infinity'::date), '[)') && daterange(${from}::date, coalesce(${to}::date + 1, 'infinity'::date), '[)')
     LIMIT 1`;
  return r ?? null;
}

/** The current contract of a vendor and item on `date`: { id, packSize, ratePackPaise } or null (the order lines of backend 2 read it through contractOn). */
export async function contractOn(db, { vendorId, itemId, date }) {
  const [r] = await db.$queryRaw`
    SELECT id::text AS id, pack_size AS "packSize", rate_pack_paise::text AS rate FROM pharmacy_rate_contract
     WHERE vendor_id = ${vendorId}::uuid AND item_id = ${itemId}::uuid AND valid_from <= ${date}::date AND (valid_to IS NULL OR valid_to >= ${date}::date)`;
  return r ? { id: r.id, packSize: r.packSize, ratePackPaise: fromDbPaise(r.rate) } : null;
}

export async function insertChange(tx, c) {
  const [r] = await tx.$queryRaw`
    INSERT INTO pharmacy_rate_contract_change (op, contract_id, vendor_id, item_id, pack_size, rate_pack_paise, valid_from, valid_to, note)
    VALUES (${c.op}, ${c.contractId ?? null}::uuid, ${c.vendorId}::uuid, ${c.itemId}::uuid, ${c.packSize ?? null}, ${c.ratePackPaise === undefined || c.ratePackPaise === null ? null : toDbPaise(c.ratePackPaise)},
            ${c.validFrom ?? null}::date, ${c.validTo ?? null}::date, ${c.note ?? null})
    RETURNING id::text AS id`;
  return r.id;
}

const changeColumns = Prisma.sql`
  c.id::text AS id, c.op, c.contract_id::text AS "contractId", c.vendor_id::text AS "vendorId", c.item_id::text AS "itemId", c.pack_size AS "packSize", c.rate_pack_paise::text AS rate,
  c.valid_from::text AS "validFrom", c.valid_to::text AS "validTo", c.note, c.status, c.version, c.created_at AS "createdAt"`;
const changeRow = (r) => ({
  id: r.id,
  op: r.op,
  contractId: r.contractId,
  vendorId: r.vendorId,
  itemId: r.itemId,
  packSize: r.packSize,
  ratePackPaise: r.rate === null ? null : fromDbPaise(r.rate),
  validFrom: r.validFrom,
  validTo: r.validTo,
  note: r.note,
  status: r.status,
  version: r.version,
  createdAt: r.createdAt,
});

export async function changeById(db, id) {
  const [r] = await db.$queryRaw`SELECT ${changeColumns} FROM pharmacy_rate_contract_change c WHERE c.id = ${id}::uuid`;
  return r ? changeRow(r) : null;
}

export async function lockChange(tx, id) {
  const [r] = await tx.$queryRaw`SELECT id::text AS id, status FROM pharmacy_rate_contract_change WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

export function setChangeStatus(tx, { id, status }) {
  return tx.$executeRaw`UPDATE pharmacy_rate_contract_change SET status = ${status}, version = version + 1 WHERE id = ${id}::uuid AND status = 'PENDING'`;
}

export async function insertContract(tx, c) {
  const [r] = await tx.$queryRaw`
    INSERT INTO pharmacy_rate_contract (vendor_id, item_id, pack_size, rate_pack_paise, valid_from, valid_to, change_id)
    VALUES (${c.vendorId}::uuid, ${c.itemId}::uuid, ${c.packSize}, ${toDbPaise(c.ratePackPaise)}, ${c.validFrom}::date, ${c.validTo ?? null}::date, ${c.changeId}::uuid)
    RETURNING id::text AS id`;
  return r.id;
}

export function endContract(tx, { id, validTo }) {
  return tx.$executeRaw`UPDATE pharmacy_rate_contract SET valid_to = ${validTo}::date WHERE id = ${id}::uuid`;
}

/** The vendor and item are active (the stale test at the decision): { vendorActive, itemActive }. */
export async function activeOf(db, { vendorId, itemId }) {
  const [r] = await db.$queryRaw`
    SELECT coalesce((SELECT active FROM vendor WHERE id = ${vendorId}::uuid), false) AS "vendorActive", coalesce((SELECT active FROM drug_item WHERE id = ${itemId}::uuid), false) AS "itemActive"`;
  return r;
}

/** The changes waiting, with the approval request, names and proposer, oldest first. */
export async function pendingChanges(db) {
  const rows = await db.$queryRaw`
    SELECT c.id::text AS id, ar.id::text AS "approvalRequestId", c.op, c.contract_id::text AS "contractId", v.name AS "vendorName", ${ITEM_NAME} AS "itemName", ar.summary, c.created_at AS "proposedAt",
           coalesce(his_user_staff_id(c.created_by_id)::text, c.created_by_id::text) AS "staffId", coalesce(his_user_staff_name(c.created_by_id), u.display_name) AS "fullName"
      FROM pharmacy_rate_contract_change c
      JOIN approval_request ar ON ar.kind = ${KIND} AND ar.subject_id = c.id
      JOIN vendor v ON v.id = c.vendor_id JOIN drug_item i ON i.id = c.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id
      JOIN app_user u ON u.id = c.created_by_id
     WHERE c.status = 'PENDING' ORDER BY c.created_at, c.id`;
  return rows.map((r) => ({
    approvalRequestId: r.approvalRequestId,
    op: r.op,
    contractId: r.contractId,
    vendorName: r.vendorName,
    itemName: r.itemName,
    summary: r.summary,
    proposedBy: { staffId: r.staffId, fullName: r.fullName },
    proposedAt: r.proposedAt.toISOString(),
  }));
}

/** The waiting change of the same vendor and item (CREATE) or contract (END): { id, approvalRequestId } or null. */
export async function pendingFor(db, { op, vendorId, itemId, contractId }) {
  const [r] = await db.$queryRaw`
    SELECT c.id::text AS id, ar.id::text AS "approvalRequestId"
      FROM pharmacy_rate_contract_change c LEFT JOIN approval_request ar ON ar.kind = ${KIND} AND ar.subject_id = c.id
     WHERE c.status = 'PENDING' AND c.op = ${op} AND ((c.op = 'CREATE' AND c.vendor_id = ${vendorId}::uuid AND c.item_id = ${itemId}::uuid) OR (c.op = 'END' AND c.contract_id = ${contractId ?? null}::uuid))
     LIMIT 1`;
  return r ?? null;
}

/** The current contracts of other vendors for an item today: [{ vendorName, packSize, ratePackPaise }]. */
export async function othersOn(db, { itemId, exceptVendorId }) {
  const rows = await db.$queryRaw`
    SELECT v.name AS "vendorName", c.pack_size AS "packSize", c.rate_pack_paise::text AS rate FROM pharmacy_rate_contract c JOIN vendor v ON v.id = c.vendor_id
     WHERE c.item_id = ${itemId}::uuid AND c.vendor_id <> ${exceptVendorId}::uuid AND c.valid_from <= public.hospital_today() AND (c.valid_to IS NULL OR c.valid_to >= public.hospital_today()) ORDER BY v.name`;
  return rows.map((r) => ({ vendorName: r.vendorName, packSize: r.packSize, ratePackPaise: fromDbPaise(r.rate) }));
}
