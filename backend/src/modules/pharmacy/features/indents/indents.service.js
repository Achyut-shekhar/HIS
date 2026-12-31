// Indents (slice 29, E6, workflows Pharmacy and stores step 2): a unit asks the main store for items. A grant for a unit covers that unit's indents; a hospital-wide grant covers every unit;
// an indent or unit outside the grant is a 404. The usual use of each line is the unit's average monthly use over 90 hospital days (a store: what left it by dispense, ward dispense and OT use;
// any other unit: what it was issued); a line above 1.5 times it, or with no use, is highlighted for the requester and the store keeper (informs; never blocks).
// Lock order: the Idempotency-Key, the indent row, then the numbering counter last.
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { MAX_LINES, highlightReason, issueCeiling, mayCancelIndent, mayIssueAgainst, planIssue, usableUnits, usualMonthlyUse } from "@his/shared/stores-rules";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { coveredUnits, covers, holdsAll, nextDocNumber } from "../../internal/doc-scope.js";
import { PAGE_SIZE } from "../store-setup/limits-constants.js";
import { decodeCursor, encodeCursor } from "../store-setup/cursor.js";
import * as repo from "./indents.repo.js";

export const INDENT_SCOPE = "pharmacy.indent_raise";
const LOCK_TIMEOUT = "5s";

const unitNotFound = () => problems.notFound();
const lineAnswer = (l) => ({
  id: l.id,
  item: l.item,
  requested: l.requested,
  issued: l.issued,
  closedReason: l.closeReason,
  units90: l.units90,
  usualMonthlyUse: usualMonthlyUse(l.units90),
  highlight: highlightReason(l.requested, l.units90),
});
const summaryOf = (n) => ({ id: n.id, number: n.number, status: n.status, unit: n.unit, raisedAt: n.createdAt, raisedBy: n.raisedBy, lineCount: n.lineCount, highlightedCount: n.highlightedCount });

/** One indent as the screens show it (Indent). */
export async function indentDetail(db, row, { caller }) {
  const lines = (await repo.linesOf(db, [row.id])).get(row.id);
  return {
    ...summaryOf(row),
    version: row.version,
    note: row.note,
    lines: lines.map(lineAnswer),
    youCan: {
      cancel: mayCancelIndent({ status: row.status, issuedUnits: row.issuedUnits }) && row.createdById === caller?.userId && covers(caller, "pharmacy.indent.create", row.unit.id),
      issue: mayIssueAgainst(row.status) && holdsAll(caller, "pharmacy.issue"),
    },
  };
}

/** Whether the caller may see this indent: a unit's people their own unit's, the store keeper and the materials manager (indent.read hospital-wide) all. */
const mayRead = (caller, unitId) => covers(caller, "pharmacy.indent.read", unitId) || holdsAll(caller, "pharmacy.issue");

/** GET /pharmacy/indent-units -> { units }: the units the caller may raise indents for. */
export async function indentUnits({ prisma, caller }) {
  return { units: await repo.indentUnits(prisma, coveredUnits(caller, "pharmacy.indent.create")) };
}

/** Item facts for a set of lines: 404 unknown, 422 item_inactive, 409 non_formulary_not_approved (the item is a medicine outside the formulary with no approved use in the last 30 days). */
async function checkItems(db, itemIds) {
  const facts = await repo.itemFacts(db, itemIds);
  if (itemIds.some((id) => !facts.has(id))) throw problems.notFound();
  const inactive = itemIds.filter((id) => !facts.get(id).active);
  if (inactive.length > 0) throw new HttpProblem(422, PROBLEM.ITEM_INACTIVE, "An item on this indent is inactive", { itemIds: inactive });
  const nonFormulary = itemIds.flatMap((id, i) => (facts.get(id).kind === "DRUG" && !facts.get(id).inFormulary ? [i] : []));
  if (nonFormulary.length > 0) {
    const recent = await repo.itemsWithRecentApprovedUse(db, nonFormulary.map((i) => itemIds[i]));
    const lacking = nonFormulary.filter((i) => !recent.has(itemIds[i]));
    if (lacking.length > 0) {
      throw new HttpProblem(409, PROBLEM.NON_FORMULARY_NOT_APPROVED, "A non-formulary medicine needs an approved use in the last 30 days", { lines: lacking, itemIds: lacking.map((i) => itemIds[i]) });
    }
  }
}

async function unitOrThrow(db, caller, unitId) {
  const unit = await repo.indentUnitById(db, unitId);
  if (!unit || !covers(caller, "pharmacy.indent.create", unit.id)) throw unitNotFound();
  return unit;
}

/** POST /pharmacy/indents/usual-use -> { lines: [{ itemId, units90, usualMonthlyUse, highlight }] }. Saves nothing. 404 unit outside the grant. */
export async function usualUseOf({ prisma, caller, body }) {
  const unit = await unitOrThrow(prisma, caller, body.unitId);
  const use = await repo.usualUse(prisma, { unitId: unit.id, itemIds: body.lines.map((l) => l.itemId) });
  return {
    lines: body.lines.map((l) => {
      const units90 = use.get(l.itemId) ?? 0;
      return { itemId: l.itemId, units90, usualMonthlyUse: usualMonthlyUse(units90), highlight: highlightReason(l.units, units90) };
    }),
  };
}

/** POST /pharmacy/indents: raises an indent. 404 unit outside the grant or unknown item; 422 item_inactive; 409 non_formulary_not_approved { lines, itemIds }. Returns { status, replayed, indentId }. */
export async function raiseIndent({ prisma, ctx, idem, caller, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      if (body.lines.length > MAX_LINES) throw problems.validation([{ field: "lines", message: `At most ${MAX_LINES} lines` }]);
      const unit = await unitOrThrow(tx, caller, body.unitId);
      const itemIds = body.lines.map((l) => l.itemId);
      await checkItems(tx, itemIds);
      const use = await repo.usualUse(tx, { unitId: unit.id, itemIds });
      const number = await nextDocNumber(tx, { series: "pharmacy.indent", prefix: "IND", today }); // the counter last
      const indentId = await repo.insertIndent(tx, { number, unitId: unit.id, note: body.note });
      for (const l of body.lines) await repo.insertLine(tx, { indentId, itemId: l.itemId, requested: l.units, units90: use.get(l.itemId) ?? 0 });
      return { status: 201, resourceId: indentId };
    });
  });
  return { status: out.status, replayed: out.replayed, indentId: out.resourceId };
}

/** GET /pharmacy/indents?status=&unitId=&cursor= -> { indents, nextCursor }. */
export async function listIndents({ prisma, caller, query }) {
  let after = null;
  if (query.cursor !== undefined) {
    after = decodeCursor(query.cursor);
    if (!after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
  const mine = holdsAll(caller, "pharmacy.issue") ? null : coveredUnits(caller, "pharmacy.indent.read");
  const unitIds = mine === null ? (query.unitId ? [query.unitId] : null) : query.unitId ? mine.filter((u) => u === query.unitId) : mine;
  if (unitIds !== null && unitIds.length === 0) return { indents: [], nextCursor: null };
  const rows = await repo.listIndents(prisma, { status: query.status, unitId: null, unitIds, after, limit: PAGE_SIZE + 1 });
  const shown = rows.slice(0, PAGE_SIZE);
  const last = shown.at(-1);
  return { indents: shown.map(summaryOf), nextCursor: rows.length > PAGE_SIZE ? encodeCursor(last.createdText, last.id) : null };
}

/** GET /pharmacy/indents/:id -> { indent }; 404 unknown or outside the caller's reach. */
export async function getIndent({ prisma, caller, id }) {
  const row = await repo.indentById(prisma, id);
  if (!row || !mayRead(caller, row.unit.id)) throw problems.notFound();
  return { indent: await indentDetail(prisma, row, { caller }) };
}

/** POST /pharmacy/indents/:id/cancel: the raiser, before any issue. 404; 403 not the raiser; 409 indent_not_open, conflict (stale version). Returns { indent }. */
export async function cancelIndent({ prisma, ctx, caller, id, body }) {
  await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    const head = await repo.lockIndent(tx, id);
    if (!head || !covers(caller, "pharmacy.indent.create", head.unitId)) throw problems.notFound();
    if (head.createdById !== caller.userId) throw problems.forbidden();
    const row = await repo.indentById(tx, id);
    if (!mayCancelIndent({ status: head.status, issuedUnits: row.issuedUnits })) throw new HttpProblem(409, PROBLEM.INDENT_NOT_OPEN, "This indent can no longer be cancelled", { status: head.status });
    if (head.version !== body.version) throw problems.conflict();
    await repo.setIndentStatus(tx, { id, status: "CANCELLED", cancelReason: body.reason });
  });
  return getIndent({ prisma, caller, id });
}

/**
 * GET /pharmacy/indents/:id/issue-plan -> { indent, toStore, lines }: per line what is still requested, the main store's usable stock (in date), the most the keeper may issue, and the
 * batches earliest expiry first with the picks the system would take.
 */
export async function issuePlan({ prisma, caller, id, now }) {
  const row = await repo.indentById(prisma, id);
  if (!row) throw problems.notFound();
  const today = hospitalDate(now());
  const main = await repo.mainStore(prisma);
  if (!main) throw new Error("pharmacy: the main store is not set up (run the migrations)");
  const lines = (await repo.linesOf(prisma, [row.id])).get(row.id);
  const batches = await repo.mainBatches(prisma, { storeId: main.id, itemIds: lines.map((l) => l.item.id) });
  const store = await repo.transferStoreOfUnit(prisma, row.unit.id);
  const planLines = lines.map((l) => {
    const mine = batches.filter((b) => b.itemId === l.item.id);
    const closed = l.closeReason !== null;
    const remaining = closed ? 0 : Math.max(0, l.requested - l.issued);
    const usable = usableUnits(mine, today);
    const maxIssue = issueCeiling({ requested: l.requested, issuedSoFar: l.issued, usableStock: usable, closed });
    const picked = maxIssue > 0 ? planIssue(mine, maxIssue, today) : { ok: true, picks: [] };
    return {
      lineId: l.id,
      item: { id: l.item.id, code: l.item.code, name: l.item.name },
      requested: l.requested,
      issued: l.issued,
      remaining,
      usableStock: usable,
      maxIssue,
      closedReason: l.closeReason,
      highlight: highlightReason(l.requested, l.units90),
      batches: mine.map((b) => ({ batchId: b.batchId, batchNo: b.batchNo, expiryDate: b.expiryDate, onHand: b.onHand, expired: b.expiryDate < today })),
      suggestedPicks: picked.ok ? picked.picks.map((p) => ({ batchId: p.batchId, units: p.quantity })) : [],
    };
  });
  return { indent: await indentDetail(prisma, row, { caller }), toStore: store !== null, lines: planLines };
}
