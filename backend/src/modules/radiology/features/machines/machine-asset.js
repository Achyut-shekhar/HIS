// The link between a radiology machine and the biomedical asset of the facilities register (slice 32, E3). Facilities calls these inside its own transaction (through radiology's
// index.js); radiology owns the column rad_machine.asset_id and its guard (rad_machine_asset_guard, HIS41). Lock order: the caller holds the asset row first, then the machine row
// FOR UPDATE here (the same lock downtime and bookings of one machine serialise on), and takes no booking or order lock.
import { pgCode } from "#platform/db/tx.js";


/** The machine of an asset, or null: { id, code, name, modality, active }. */
export async function machineOfAssetIn(db, assetId) {
  const [row] = await db.$queryRaw`
    SELECT m.id::text AS id, m.code, m.name, m.modality::text AS modality, m.active FROM rad_machine m WHERE m.asset_id = ${assetId}::uuid`;
  return row ?? null;
}

/** Every machine that could be linked (active ones, and the one linked to `assetId` even when inactive): [{ id, code, name, modality, assetId, linkedAssetCode }] by modality then code. */
export function machineOptionsIn(db, { assetId }) {
  return db.$queryRaw`
    SELECT m.id::text AS id, m.code, m.name, m.modality::text AS modality, m.asset_id::text AS "assetId", a.code AS "linkedAssetCode"
      FROM rad_machine m LEFT JOIN fac_asset a ON a.id = m.asset_id
     WHERE m.active OR m.asset_id = ${assetId}::uuid
     ORDER BY m.modality, m.code`;
}

/**
 * Locks the machine FOR UPDATE and returns { id, version, assetId, active } or null.
 */
export async function lockMachineForLinkIn(tx, machineId) {
  const [row] = await tx.$queryRaw`SELECT m.id::text AS id, m.version, m.asset_id::text AS "assetId", m.active FROM rad_machine m WHERE m.id = ${machineId}::uuid FOR UPDATE`;
  return row ?? null;
}

/**
 * Sets (assetId) or clears (null) the asset of a machine that the caller has locked with lockMachineForLinkIn; bumps the machine's version (its guard wants that). `outOfServiceSince` is
 * the start of the asset's open breakdown when the asset is linked while it has one (else null; unlinking always clears it): the machine is out of service exactly while its asset has an open
 * breakdown (a deferred database check says so). Returns true when a row changed; false when the asset is already linked to another machine (the unique index) so the caller answers machine_linked.
 */
export async function setMachineAssetIn(tx, { machineId, assetId, outOfServiceSince = null }) {
  const since = assetId === null ? null : outOfServiceSince;
  try {
    const n = await tx.$executeRaw`UPDATE rad_machine SET asset_id = ${assetId}::uuid, out_of_service_since = ${since}::timestamptz, version = version + 1 WHERE id = ${machineId}::uuid`;
    return n === 1;
  } catch (e) {
    if (pgCode(e) === "23505") return false;
    throw e;
  }
}

/**
 * Facilities' breakdown opens (since = the breakdown's start) or closes (since = null) for the asset: the linked machine, if any, is locked FOR UPDATE (the lock bookings take FOR SHARE, so a
 * booking that is placing itself either commits first, and is listed to be moved, or waits and is refused), then out_of_service_since is set or cleared and the machine's version bumped.
 * LOCK ORDER: the caller holds the asset row FOR UPDATE first; this takes the machine row; no booking or order lock is ever taken here. Returns the machine's id, or null when the asset is no machine.
 */
export async function setMachineOutOfServiceIn(tx, { assetId, since }) {
  const [machine] = await tx.$queryRaw`SELECT m.id::text AS id FROM rad_machine m WHERE m.asset_id = ${assetId}::uuid FOR UPDATE`;
  if (!machine) return null;
  await tx.$executeRaw`UPDATE rad_machine SET out_of_service_since = ${since}::timestamptz, version = version + 1 WHERE id = ${machine.id}::uuid`;
  return machine.id;
}

/**
 * The bookings still to move off the machine of an asset after `after` (BOOKED or CHECKED_IN and not over by then): [{ bookingId, startsAt, endsAt, studyName }], by time. No patient data: the
 * biomedical engineer needs only the times. [] when the asset is no machine.
 */
export function bookingsToMoveIn(db, { assetId, after }) {
  return db.$queryRaw`
    SELECT b.id::text AS "bookingId", b.starts_at AS "startsAt", b.ends_at AS "endsAt", bs.name AS "studyName"
      FROM rad_machine m
      JOIN rad_booking b ON b.machine_id = m.id AND b.status IN ('BOOKED', 'CHECKED_IN') AND b.ends_at > ${after}::timestamptz
      JOIN clinical_order_item i ON i.id = b.order_item_id
      JOIN billable_service bs ON bs.id = i.service_id
     WHERE m.asset_id = ${assetId}::uuid
     ORDER BY b.starts_at, b.id`;
}
