// SQL of price resolution: two queries per call, whatever the number of
// items. Every value is bound as a parameter by the tagged templates. Money
// comes back as text (amount_paise::text) for fromDbPaise.

/**
 * The asked list and the CASH list (one row when they are the same, or when
 * `priceListId` is null), and which of `serviceIds` exist, in one query:
 * [{ kind: "LIST", id, payerType, fallbackToCash } | { kind: "SERVICE", id }].
 */
export function listsAndServices(db, { priceListId, serviceIds }) {
  return db.$queryRaw`
    SELECT 'LIST' AS kind, p.id::text AS id, p.payer_type::text AS "payerType", p.fallback_to_cash AS "fallbackToCash"
      FROM price_list p
     WHERE p.id = ${priceListId}::uuid OR p.payer_type = 'CASH'
    UNION ALL
    SELECT 'SERVICE', s.id::text, NULL, NULL
      FROM billable_service s
     WHERE s.id = ANY(${serviceIds}::uuid[])`;
}

/**
 * The rows in force on `on` ([valid_from, valid_to) holds it; a cancelled
 * row, valid_to = valid_from, never does) for `serviceIds` in `listIds`:
 * [{ id, priceListId, serviceId, doctorId, amountPaise (text) }].
 */
export function rowsInForce(db, { listIds, serviceIds, on }) {
  return db.$queryRaw`
    SELECT t.id::text AS id, t.price_list_id::text AS "priceListId", t.service_id::text AS "serviceId",
           t.doctor_id::text AS "doctorId", t.amount_paise::text AS "amountPaise"
      FROM tariff t
     WHERE t.price_list_id = ANY(${listIds}::uuid[])
       AND t.service_id = ANY(${serviceIds}::uuid[])
       AND t.valid_from <= ${on}::date AND (t.valid_to IS NULL OR t.valid_to > ${on}::date)`;
}
