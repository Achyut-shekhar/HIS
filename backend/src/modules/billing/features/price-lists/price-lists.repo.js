// Price list reads. Every value is bound as a parameter by the tagged templates.

const SUMMARY = (p) => ({
  id: p.id,
  code: p.code,
  name: p.name,
  payerType: p.payerType,
  fallbackToCash: p.fallbackToCash,
  active: p.active,
});

/** Every price list as PriceListSummary, the CASH list first, then by code (byte order: codes are ASCII), deactivated panels included, marked. */
export async function listPriceLists(db) {
  const rows = await db.$queryRaw`
    SELECT id::text AS id, code, name, payer_type::text AS "payerType", fallback_to_cash AS "fallbackToCash", active
      FROM price_list
     ORDER BY (payer_type = 'CASH') DESC, code COLLATE "C"`;
  return rows.map(SUMMARY);
}

/** One price list as PriceListSummary, or null. */
export async function findPriceList(db, id) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, code, name, payer_type::text AS "payerType", fallback_to_cash AS "fallbackToCash", active
      FROM price_list WHERE id = ${id}::uuid`;
  return row ? SUMMARY(row) : null;
}
