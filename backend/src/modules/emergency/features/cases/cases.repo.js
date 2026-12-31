// Emergency cases: the unit, the patient and price list lookups of a new arrival, the case row, and the day's numbers.
// Raw SQL on the tables the module owns, and read-only lookups of the hospital's masters.

/** The active emergency unit { id, departmentId } (the first by code when there are several), or null. */
export async function emergencyUnit(db) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, department_id::text AS "departmentId" FROM unit WHERE kind = 'EMERGENCY' AND active AND department_id IS NOT NULL ORDER BY code LIMIT 1`;
  return row ?? null;
}

/** The emergency consultation (CONS-EMERG) of the department: its id, or null. */
export async function emergencyConsultationId(db, departmentId) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id FROM billable_service WHERE code = 'CONS-EMERG' AND active AND category = 'CONSULTATION' AND department_id = ${departmentId}::uuid`;
  return row?.id ?? null;
}

export async function cashListId(db) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM price_list WHERE payer_type = 'CASH'`;
  if (!row) throw new Error("The CASH price list is missing"); // the billing migration creates it
  return row.id;
}

export async function activePanelId(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM price_list WHERE id = ${id}::uuid AND payer_type <> 'CASH' AND active`;
  return row?.id ?? null;
}

export async function patientStatus(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, status::text AS status FROM patient WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** The encounter id of the patient's open (not handed over) emergency case, or null. */
export async function openCaseOf(db, patientId) {
  const [row] = await db.$queryRaw`SELECT encounter_id::text AS id FROM ed_case WHERE patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND departed_at IS NULL`;
  return row?.id ?? null;
}

export async function insertCase(tx, c) {
  await tx.$executeRaw`
    INSERT INTO ed_case (encounter_id, patient_id, unit_id, arrival_mode, brought_by_name, brought_by_phone, brought_by_relation, chief_complaint, arrived_at)
    VALUES (${c.encounterId}::uuid, ${c.patientId}::uuid, ${c.unitId}::uuid, ${c.arrivalMode}::ed_arrival_mode,
            ${c.broughtBy?.name ?? null}, ${c.broughtBy?.phone ?? null}, ${c.broughtBy?.relation ?? null}, ${c.chiefComplaint}, COALESCE(${c.arrivedAt ?? null}::timestamptz, date_trunc('minute', now())))`; // a walk-in's arrival is stamped on the minute, as the screens record whole minutes
}

/** The cases that arrived on the hospital date or are still open: { unitId, dispositionKind, open, arrivedToday }. */
export async function dayRows(db, today) {
  return db.$queryRaw`
    SELECT c.unit_id::text AS "unitId", d.kind::text AS "dispositionKind", (c.departed_at IS NULL) AS open,
           (hospital_date(c.arrived_at) = ${today}::date) AS "arrivedToday"
      FROM ed_case c LEFT JOIN ed_disposition d ON d.ed_case_id = c.id
     WHERE c.departed_at IS NULL OR hospital_date(c.arrived_at) = ${today}::date`;
}

/** The active staff the LAMA witness is chosen from: { staffId, fullName }. */
export async function servingStaff(db, limit) {
  return db.$queryRaw`SELECT id::text AS "staffId", full_name AS "fullName" FROM staff WHERE status IN ('ACTIVE', 'NOTICE') ORDER BY full_name, id LIMIT ${limit}`;
}
