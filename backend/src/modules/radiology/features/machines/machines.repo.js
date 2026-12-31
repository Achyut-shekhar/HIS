// Machines and their downtime. The guards (rad_machine_guard, rad_machine_downtime_guard, rad_machine_block_guard, HIS19) and the
// exclusion constraint rad_block_no_overlap are the backstop for every rule the service checks first.


/** All machines (inactive included), by modality then code: [{ id, version, code, name, modality, active }]. */
export function listMachines(db) {
  return db.$queryRaw`SELECT m.id::text AS id, m.version, m.code, m.name, m.modality::text AS modality, m.active, m.out_of_service_since AS "outOfServiceSince" FROM rad_machine m ORDER BY m.modality, m.code`;
}

export async function machineById(db, id) {
  const [row] = await db.$queryRaw`SELECT m.id::text AS id, m.version, m.code, m.name, m.modality::text AS modality, m.active, m.out_of_service_since AS "outOfServiceSince" FROM rad_machine m WHERE m.id = ${id}::uuid`;
  return row ?? null;
}

/** The machine locked FOR UPDATE (downtime and bookings of one machine serialise on it), or null. */
export async function lockMachine(tx, id) {
  const [row] = await tx.$queryRaw`SELECT m.id::text AS id, m.version, m.code, m.name, m.modality::text AS modality, m.active, m.out_of_service_since AS "outOfServiceSince" FROM rad_machine m WHERE m.id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

export async function insertMachine(tx, { code, name, modality }) {
  const [row] = await tx.$queryRaw`INSERT INTO rad_machine (code, name, modality) VALUES (${code}, ${name}, ${modality}::rad_modality) RETURNING id::text AS id`;
  return row.id;
}

/** Changes the name and the active flag; the rows changed. */
export function updateMachine(tx, { id, version, name, active }) {
  return tx.$executeRaw`UPDATE rad_machine SET name = ${name}, active = ${active}, version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int`;
}


/** One downtime row: { id, version, machineId, startsAt, endsAt, reason, endedAt, createdByStaffId, createdByName } or null. */
export async function downtimeById(db, id) {
  const [row] = await db.$queryRaw`
    SELECT d.id::text AS id, d.version, d.machine_id::text AS "machineId", d.starts_at AS "startsAt", d.ends_at AS "endsAt", d.reason, d.ended_at AS "endedAt",
           his_user_staff_id(d.created_by_id)::text AS "createdByStaffId", his_user_staff_name(d.created_by_id) AS "createdByName"
      FROM rad_machine_downtime d WHERE d.id = ${id}::uuid`;
  return row ?? null;
}

/** The downtime locked FOR UPDATE: { id, version, machineId, endsAt, endedAt } or null. */
export async function lockDowntime(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, version, machine_id::text AS "machineId", ends_at AS "endsAt", ended_at AS "endedAt" FROM rad_machine_downtime WHERE id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/** The machine's active blocks that overlap [from, to): [{ kind, bookingId }]. */
export function overlappingBlocks(db, { machineId, from, to }) {
  return db.$queryRaw`
    SELECT k.kind::text AS kind, k.booking_id::text AS "bookingId"
      FROM rad_machine_block k
     WHERE k.machine_id = ${machineId}::uuid AND k.active AND tstzrange(k.starts_at, k.ends_at, '[)') && tstzrange(${from}::timestamptz, ${to}::timestamptz, '[)')
     ORDER BY k.starts_at, k.id`;
}

export async function insertDowntime(tx, { machineId, from, to, reason }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO rad_machine_downtime (machine_id, starts_at, ends_at, reason) VALUES (${machineId}::uuid, ${from}::timestamptz, ${to}::timestamptz, ${reason}) RETURNING id::text AS id`;
  return row.id;
}

/** Ends the downtime now (the database stamps the time); the rows changed. */
export function endDowntime(tx, { id, version }) {
  return tx.$executeRaw`
    UPDATE rad_machine_downtime SET ended_at = now(), ended_by_id = his_current_user_id(), version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int AND ended_at IS NULL`;
}

