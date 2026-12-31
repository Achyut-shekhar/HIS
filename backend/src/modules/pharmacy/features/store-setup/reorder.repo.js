// Reorder levels (table pharmacy_reorder_level, slice 29, E2) and the reads Below reorder level needs. Units, never packs.
import { Prisma } from "@prisma/client";

const NAME = Prisma.sql`trim(concat_ws(' ', coalesce(g.name, i.brand_name), i.strength))`;

/** The store's levels, by item name, at most `limit`. */
export function levelsOf(db, storeId, limit) {
  return db.$queryRaw`
    SELECT i.id::text AS "itemId", i.code AS "itemCode", ${NAME} AS "itemName", coalesce(g.essential, false) AS essential,
           r.reorder_level AS "reorderLevel", r.max_level AS "maxLevel", r.updated_at AS "setAt",
           coalesce(his_user_staff_id(coalesce(r.updated_by_id, r.created_by_id))::text, coalesce(r.updated_by_id, r.created_by_id)::text) AS "staffId",
           coalesce(his_user_staff_name(coalesce(r.updated_by_id, r.created_by_id)), (SELECT u.display_name FROM app_user u WHERE u.id = coalesce(r.updated_by_id, r.created_by_id))) AS "fullName"
      FROM pharmacy_reorder_level r JOIN drug_item i ON i.id = r.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE r.store_id = ${storeId}::uuid
     ORDER BY ${NAME}, i.code LIMIT ${limit}`;
}

/** Sets one level (a new row, or the existing one's levels with its version moved by one); returns the row's item id. */
export async function upsertLevel(tx, { storeId, itemId, reorderLevel, maxLevel }) {
  await tx.$executeRaw`
    INSERT INTO pharmacy_reorder_level (store_id, item_id, reorder_level, max_level) VALUES (${storeId}::uuid, ${itemId}::uuid, ${reorderLevel}, ${maxLevel})
    ON CONFLICT (store_id, item_id) DO UPDATE SET reorder_level = EXCLUDED.reorder_level, max_level = EXCLUDED.max_level, version = pharmacy_reorder_level.version + 1`;
}

/** One level as levelsOf shows it, or null. */
export async function levelOf(db, storeId, itemId) {
  const [row] = await db.$queryRaw`
    SELECT i.id::text AS "itemId", i.code AS "itemCode", ${NAME} AS "itemName", coalesce(g.essential, false) AS essential,
           r.reorder_level AS "reorderLevel", r.max_level AS "maxLevel", r.updated_at AS "setAt",
           coalesce(his_user_staff_id(coalesce(r.updated_by_id, r.created_by_id))::text, coalesce(r.updated_by_id, r.created_by_id)::text) AS "staffId",
           coalesce(his_user_staff_name(coalesce(r.updated_by_id, r.created_by_id)), (SELECT u.display_name FROM app_user u WHERE u.id = coalesce(r.updated_by_id, r.created_by_id))) AS "fullName"
      FROM pharmacy_reorder_level r JOIN drug_item i ON i.id = r.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE r.store_id = ${storeId}::uuid AND r.item_id = ${itemId}::uuid`;
  return row ?? null;
}

/**
 * The candidates of Below reorder level: every active item with a level in the store, and every active item with `bounceMin` or more OUT_OF_STOCK bounces in the last 30 hospital days
 * (counted only when `countBounces`: the bounces are the OPD pharmacy's). usableUnits = units in date (not expired) in the store.
 */
export function belowCandidates(db, { storeId, countBounces, bounceMin }) {
  const bounces = countBounces
    ? Prisma.sql`SELECT b.item_id, count(*)::int AS n FROM dispense_bounce b WHERE b.reason = 'OUT_OF_STOCK' AND public.hospital_date(b.created_at) > public.hospital_today() - 30 GROUP BY b.item_id`
    : Prisma.sql`SELECT NULL::uuid AS item_id, 0 AS n WHERE false`;
  return db.$queryRaw`
    WITH usable AS (
      SELECT d.item_id, sum(s.on_hand)::int AS units FROM stock_balance s JOIN drug_batch d ON d.id = s.batch_id
       WHERE s.store_id = ${storeId}::uuid AND d.expiry_date >= public.hospital_today() GROUP BY d.item_id),
    bounced AS (${bounces})
    SELECT i.id::text AS "itemId", i.code AS "itemCode", ${NAME} AS "itemName", i.kind AS "itemKind", coalesce(g.essential, false) AS essential,
           coalesce(u.units, 0) AS "usableUnits", r.reorder_level AS "reorderLevel", r.max_level AS "maxLevel", coalesce(bo.n, 0) AS "bounces30"
      FROM drug_item i
      LEFT JOIN drug_generic g ON g.id = i.generic_id
      LEFT JOIN pharmacy_reorder_level r ON r.store_id = ${storeId}::uuid AND r.item_id = i.id
      LEFT JOIN usable u ON u.item_id = i.id
      LEFT JOIN bounced bo ON bo.item_id = i.id
     WHERE i.active AND (r.id IS NOT NULL OR coalesce(bo.n, 0) >= ${bounceMin})
     ORDER BY coalesce(g.essential, false) DESC, ${NAME}, i.code`;
}
