// The admission's account as billing locks and reads it for a payer change, a package and the bill (slice 27). Raw SQL: billing reads the admission and encounter
// tables, it never imports inpatient. Lock order everywhere: the admission FOR UPDATE, then its encounter FOR UPDATE.

/** The admission locked FOR UPDATE, then its encounter; null when there is none. */
export async function lockAdmission(tx, id) {
  const [a] = await tx.$queryRaw`
    SELECT a.id::text AS id, a.admission_no AS "admissionNo", a.status::text AS status, a.patient_id::text AS "patientId", a.encounter_id::text AS "encounterId",
           e.price_list_id::text AS "priceListId", e.payer_kind::text AS "payerKind", e.panel_reference AS "panelReference",
           pl.name AS "priceListName", pl.payer_type::text AS "payerType", a.version AS "admissionVersion", e.version AS "encounterVersion"
      FROM admission a JOIN encounter e ON e.id = a.encounter_id JOIN price_list pl ON pl.id = e.price_list_id
     WHERE a.id = ${id}::uuid FOR UPDATE OF a`;
  if (!a) return null;
  const [e] = await tx.$queryRaw`SELECT version FROM encounter WHERE id = ${a.encounterId}::uuid FOR UPDATE`;
  return { ...a, encounterVersion: e.version };
}

/** The admission as a Review shows it, no lock: { id, admissionNo, status, patientId, encounterId, priceListId, priceListName, payerType, patient: { fullName, uhid } }, or null. */
export async function admissionHead(db, id) {
  const [a] = await db.$queryRaw`
    SELECT a.id::text AS id, a.admission_no AS "admissionNo", a.status::text AS status, a.patient_id::text AS "patientId", a.encounter_id::text AS "encounterId",
           e.price_list_id::text AS "priceListId", pl.name AS "priceListName", pl.payer_type::text AS "payerType", p.full_name AS "fullName", p.uhid
      FROM admission a JOIN encounter e ON e.id = a.encounter_id JOIN price_list pl ON pl.id = e.price_list_id JOIN patient p ON p.id = a.patient_id
     WHERE a.id = ${id}::uuid`;
  return a ? { ...a, patient: { fullName: a.fullName, uhid: a.uhid } } : null;
}

/** Whether a charge or a charge exception was posted for the encounter, whether the admission has a bill, and whether a package is attached or waiting. */
export async function accountFacts(db, { encounterId, admissionId }) {
  const [r] = await db.$queryRaw`
    SELECT (EXISTS (SELECT 1 FROM charge c WHERE c.encounter_id = ${encounterId}::uuid)
         OR EXISTS (SELECT 1 FROM charge_exception x WHERE x.encounter_id = ${encounterId}::uuid)) AS "chargesPosted",
           EXISTS (SELECT 1 FROM ip_bill b WHERE b.admission_id = ${admissionId}::uuid) AS "billExists",
           EXISTS (SELECT 1 FROM ip_admission_package p WHERE p.admission_id = ${admissionId}::uuid AND p.status IN ('PENDING', 'ACTIVE')) AS "packageAttached"`;
  return { chargesPosted: r.chargesPosted === true, billExists: r.billExists === true, packageAttached: r.packageAttached === true };
}
