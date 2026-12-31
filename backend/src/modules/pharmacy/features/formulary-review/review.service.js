// The Formulary review (slice 29, E9, workflows Pharmacy and stores step 8): read-only, the last 90 hospital days (today and the 89 before it; 180 for "no use"), for the pharmacist
// and the medical superintendent. Four lists: medicines the pharmacy turned away as not in the formulary, approved non-formulary uses by item and the reasons given, medicines turned
// away for being out of stock, and formulary medicines with no movement out of a store (dispense, ward dispense, OT use or issue) in 180 days. Counts only: no patient, no prescriber.
import { Prisma } from "@prisma/client";
import { addDays } from "@his/shared/dates";

const ITEM_NAME = Prisma.sql`trim(concat_ws(' ', coalesce(g.name, i.brand_name), i.strength))`;
const ITEM_FROM = Prisma.sql`JOIN drug_item i ON i.id = x.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id`;
export const REVIEW_DAYS = 90;
export const NO_USE_DAYS = 180;
const LISTED = 200;

const iso = (d) => d.toISOString();

async function bounces(db, reason, from) {
  const rows = await db.$queryRaw`
    SELECT i.id::text AS "itemId", i.code AS "itemCode", ${ITEM_NAME} AS "itemName", coalesce(g.essential, false) AS essential, count(*)::int AS count, max(x.created_at) AS "lastAt"
      FROM dispense_bounce x ${ITEM_FROM}
     WHERE x.reason = ${reason}::pharmacy_bounce_reason AND public.hospital_date(x.created_at) >= ${from}::date
     GROUP BY i.id, i.code, g.name, i.brand_name, i.strength, g.essential ORDER BY count(*) DESC, ${ITEM_NAME}, i.id LIMIT ${LISTED}`;
  return rows.map((r) => ({ itemId: r.itemId, itemCode: r.itemCode, itemName: r.itemName, essential: r.essential, count: r.count, lastAt: iso(r.lastAt) }));
}

/** GET /pharmacy/formulary-review -> { from, to, notInFormulary, outOfStock, nonFormularyUses, noUse180 }. */
export async function formularyReview({ prisma, today }) {
  const from = addDays(today, -(REVIEW_DAYS - 1));
  const noUseFrom = addDays(today, -(NO_USE_DAYS - 1));
  const notInFormulary = (await bounces(prisma, "NOT_IN_FORMULARY", from)).map(({ essential: _e, ...r }) => r);
  const outOfStock = await bounces(prisma, "OUT_OF_STOCK", from);
  const uses = await prisma.$queryRaw`
    SELECT i.id::text AS "itemId", i.code AS "itemCode", ${ITEM_NAME} AS "itemName", count(*)::int AS count, array_agg(DISTINCT x.reason ORDER BY x.reason) AS reasons
      FROM pharmacy_non_formulary_use x ${ITEM_FROM}
     WHERE x.status = 'APPROVED' AND public.hospital_date(x.decided_at) >= ${from}::date
     GROUP BY i.id, i.code, g.name, i.brand_name, i.strength ORDER BY count(*) DESC, ${ITEM_NAME}, i.id LIMIT ${LISTED}`;
  const noUse = await prisma.$queryRaw`
    SELECT i.id::text AS "itemId", i.code AS "itemCode", ${ITEM_NAME} AS "itemName", coalesce(g.essential, false) AS essential,
           (SELECT max(public.hospital_date(l.created_at))::text FROM stock_ledger l JOIN drug_batch b ON b.id = l.batch_id
             WHERE b.item_id = i.id AND l.reason IN ('DISPENSE', 'IP_DISPENSE', 'OT_USE', 'ISSUE')) AS "lastUsedOn"
      FROM drug_item i JOIN drug_generic g ON g.id = i.generic_id
     WHERE i.kind = 'DRUG' AND i.active AND i.in_formulary AND g.active
       AND NOT EXISTS (SELECT 1 FROM stock_ledger l JOIN drug_batch b ON b.id = l.batch_id
                        WHERE b.item_id = i.id AND l.reason IN ('DISPENSE', 'IP_DISPENSE', 'OT_USE', 'ISSUE') AND public.hospital_date(l.created_at) >= ${noUseFrom}::date)
     ORDER BY ${ITEM_NAME}, i.id LIMIT ${LISTED}`;
  return {
    from,
    to: today,
    notInFormulary,
    outOfStock,
    nonFormularyUses: uses.map((r) => ({ itemId: r.itemId, itemCode: r.itemCode, itemName: r.itemName, count: r.count, reasons: r.reasons })),
    noUse180: noUse.map((r) => ({ itemId: r.itemId, itemCode: r.itemCode, itemName: r.itemName, essential: r.essential, lastUsedOn: r.lastUsedOn })),
  };
}
