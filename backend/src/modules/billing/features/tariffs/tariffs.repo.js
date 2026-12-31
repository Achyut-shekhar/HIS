// Tariff reads (spec section 4.2). Every value is bound as a parameter by the
// tagged templates. Money comes back as text (amount_paise::text) and dates
// as YYYY-MM-DD text.

/**
 * Every row of `serviceId`, newest first (by valid_from, then creation), at
 * most `limit`, each with its doctor and the approval request that approved
 * the change line it came from.
 */
export function rowsOfService(db, serviceId, { limit }) {
  return db.$queryRaw`
    SELECT t.id::text AS id, t.price_list_id::text AS "priceListId",
           t.doctor_id::text AS "doctorId", st.employee_no AS "doctorEmployeeNo", st.full_name AS "doctorFullName",
           t.amount_paise::text AS "amountPaise", t.valid_from::text AS "validFrom", t.valid_to::text AS "validTo",
           r.id::text AS "approvalRequestId"
      FROM tariff t
      LEFT JOIN staff st ON st.id = t.doctor_id
      JOIN tariff_change_line l ON l.id = t.change_line_id
      LEFT JOIN approval_request r ON r.kind = 'billing.tariff_change' AND r.subject_id = l.tariff_change_id
     WHERE t.service_id = ${serviceId}::uuid
     ORDER BY t.valid_from DESC, t.created_at DESC, t.id
     LIMIT ${limit}::int`;
}

/** The lines of PENDING tariff changes for `serviceId`, oldest request first, then by line. */
export function pendingLinesOfService(db, serviceId) {
  return db.$queryRaw`
    SELECT r.id::text AS "approvalRequestId", l.line_no AS line, l.price_list_id::text AS "priceListId",
           l.doctor_id::text AS "doctorId", st.employee_no AS "doctorEmployeeNo", st.full_name AS "doctorFullName",
           l.action::text AS action, l.amount_paise::text AS "amountPaise", c.effective_from::text AS "effectiveFrom"
      FROM tariff_change_line l
      JOIN tariff_change c ON c.id = l.tariff_change_id
      JOIN approval_request r ON r.kind = 'billing.tariff_change' AND r.subject_id = c.id
      LEFT JOIN staff st ON st.id = l.doctor_id
     WHERE l.service_id = ${serviceId}::uuid AND r.status = 'PENDING'
     ORDER BY r.created_at, r.id, l.line_no`;
}

/** Rows of `priceListId` in force on `on`, by service code, then generic before doctors (by employee number), at most `limit`. */
export function rowsInForce(db, priceListId, on, { limit }) {
  return db.$queryRaw`
    SELECT s.id::text AS "serviceId", s.code AS "serviceCode", s.name AS "serviceName",
           t.doctor_id::text AS "doctorId", st.employee_no AS "doctorEmployeeNo", st.full_name AS "doctorFullName",
           t.amount_paise::text AS "amountPaise", t.valid_from::text AS "validFrom"
      FROM tariff t
      JOIN billable_service s ON s.id = t.service_id
      LEFT JOIN staff st ON st.id = t.doctor_id
     WHERE t.price_list_id = ${priceListId}::uuid
       AND t.valid_from <= ${on}::date AND (t.valid_to IS NULL OR t.valid_to > ${on}::date)
     ORDER BY s.code COLLATE "C", (t.doctor_id IS NOT NULL), st.employee_no COLLATE "C"
     LIMIT ${limit}::int`;
}
