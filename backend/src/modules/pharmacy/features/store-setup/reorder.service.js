// Reorder levels and Below reorder level (slice 29, E2, ST16, ST17). Levels are set directly by pharmacy.reorder.set holders (no approval) and audited; never for TRANSIT.
import { BOUNCED_OFTEN_COUNT, belowReorder, reorderSuggestion } from "@his/shared/stores-rules";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { refuseWhileCounting } from "../../internal/blind-count.js";
import { LIST_LIMIT } from "./limits-constants.js";
import { pipelineOf } from "./pipeline.js";
import * as repo from "./reorder.repo.js";
import * as stores from "./stores.repo.js";

const notCountable = () => new HttpProblem(409, PROBLEM.STORE_NOT_COUNTABLE, "The in-transit store has no reorder levels");

async function storeOrThrow(db, code) {
  const store = await stores.storeByCode(db, code);
  if (!store) throw problems.notFound();
  if (store.kind === "TRANSIT") throw notCountable();
  return store;
}

const levelView = (r) => ({
  itemId: r.itemId,
  itemCode: r.itemCode,
  itemName: r.itemName,
  essential: r.essential,
  reorderLevel: r.reorderLevel,
  maxLevel: r.maxLevel,
  setAt: r.setAt.toISOString(),
  setBy: r.staffId === null ? null : { staffId: r.staffId, fullName: r.fullName ?? "" },
});

const mayDo = (caller, code) => caller?.permissions?.get(code)?.all === true;

/** GET /pharmacy/reorder-levels?storeCode= -> ReorderLevelsAnswer. 404 unknown store; 409 store_not_countable (TRANSIT). */
export async function reorderLevels({ prisma, caller, storeCode }) {
  const store = await storeOrThrow(prisma, storeCode);
  const rows = await repo.levelsOf(prisma, store.id, LIST_LIMIT);
  return { storeCode: store.code, levels: rows.map(levelView), youCan: { set: mayDo(caller, "pharmacy.reorder.set") } };
}

/** PUT /pharmacy/reorder-levels -> { level }. 404 unknown store or item; 409 store_not_countable; 422 item_inactive. Idempotent (the same levels again change nothing but the version). */
export async function setReorderLevel({ prisma, ctx, body }) {
  return withTx(prisma, ctx, async (tx) => {
    const store = await storeOrThrow(tx, body.storeCode);
    const item = await stores.itemById(tx, body.itemId);
    if (!item) throw problems.notFound();
    if (!item.active) throw new HttpProblem(422, PROBLEM.ITEM_INACTIVE, "This item is inactive: reorder levels are set for active items");
    await repo.upsertLevel(tx, { storeId: store.id, itemId: item.id, reorderLevel: body.reorderLevel, maxLevel: body.maxLevel });
    return { level: levelView(await repo.levelOf(tx, store.id, item.id)) };
  });
}

/** GET /pharmacy/below-reorder?storeCode= -> BelowReorderAnswer. */
export async function belowReorderList({ prisma, caller, storeCode, now }) {
  const store = await storeOrThrow(prisma, storeCode);
  await refuseWhileCounting(prisma, caller, store.id);
  const [candidates, pipe] = await Promise.all([
    repo.belowCandidates(prisma, { storeId: store.id, countBounces: store.kind === "PHARMACY", bounceMin: BOUNCED_OFTEN_COUNT }),
    pipelineOf(prisma, store),
  ]);
  const rows = [];
  for (const c of candidates) {
    const verdict = belowReorder({ usable: c.usableUnits, reorderLevel: c.reorderLevel, bounces30: c.bounces30 });
    if (!verdict.below) continue;
    const onOrderUnits = pipe.onOrder.get(c.itemId) ?? 0;
    const inTransitUnits = pipe.inTransit.get(c.itemId) ?? 0;
    rows.push({
      itemId: c.itemId,
      itemCode: c.itemCode,
      itemName: c.itemName,
      itemKind: c.itemKind,
      essential: c.essential,
      usableUnits: c.usableUnits,
      reorderLevel: c.reorderLevel,
      maxLevel: c.maxLevel,
      onOrderUnits,
      inTransitUnits,
      bounces30: c.bounces30,
      bouncedOften: verdict.bouncedOften,
      suggestedUnits: reorderSuggestion({ maxLevel: c.maxLevel, usable: c.usableUnits, onOrder: onOrderUnits, inTransit: inTransitUnits }),
    });
  }
  return { storeCode: store.code, storeKind: store.kind, rows, asOf: now().toISOString() };
}
