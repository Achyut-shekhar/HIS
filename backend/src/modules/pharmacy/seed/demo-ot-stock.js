// The operation theatre's stock for his_dev (slice 22, O2 and O12): the consumable and implant items, added through the real formulary change
// (neha.negi proposes, mahesh.dangwal approves, like the formulary masters), and ONE goods receipt into the OT store by neha.negi with batches (the implants'
// serial numbers belong to each unit used, not to the receipt). Only the demo seed (demo-seed.js) calls this, after the formulary masters. Prices are
// made-up values. A second run adds nothing (an item whose change note is stored is kept; the receipt is kept once the OT store has one), and an
// already seeded his_dev gets exactly this.
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { formularyChangeRequest } from "@his/shared/contracts/masters";
import { OT_STORE_CODE } from "@his/shared/ot-rules";
import { fingerprint } from "#platform/idempotency/index.js";
import { seedMasterCases } from "#platform/masters/demo-seed.js";
import { formularyChangeKind, prepareFormularyChange } from "../features/masters/formulary-change.kind.js";
import { FORMULARY_CHANGE_SCOPE } from "../features/masters/masters.routes.js";
import { createGoodsReceipt, GOODS_RECEIPT_SCOPE } from "../features/stock/stock.service.js";

/** The items: code, kind, name, the unit word, the pack (units to a pack), the units received and the MRP of a pack in paise. */
export const DEMO_OT_ITEMS = Object.freeze(
  [
    { code: "SUT-PGA-20", kind: "CONSUMABLE", name: "Absorbable suture 2-0 (polyglactin)", unitWord: "piece", packSize: 12, quantity: 120, mrpPackPaise: 96_000 },
    { code: "GLV-SURG-7", kind: "CONSUMABLE", name: "Surgical gloves size 7", unitWord: "pair", packSize: 50, quantity: 500, mrpPackPaise: 25_000 },
    { code: "GAUZE-10X10", kind: "CONSUMABLE", name: "Gauze swab 10 x 10 cm", unitWord: "piece", packSize: 100, quantity: 1000, mrpPackPaise: 12_000 },
    { code: "CANN-18G", kind: "CONSUMABLE", name: "IV cannula 18G", unitWord: "piece", packSize: 10, quantity: 100, mrpPackPaise: 15_000 },
    { code: "LCP-8H", kind: "IMPLANT", name: "Locking compression plate 8-hole", unitWord: "piece", packSize: 1, quantity: 8, mrpPackPaise: 1_850_000 },
    { code: "SCR-C45-36", kind: "IMPLANT", name: "Cortical screw 4.5 mm x 36 mm", unitWord: "piece", packSize: 1, quantity: 40, mrpPackPaise: 120_000 },
  ].map((i) => Object.freeze(i)),
);
const noteOf = (item) => `OT store: ${item.name}`;
const INVOICE_NO = "DPD/2026/0420";

/** Returns { items: [{ key, outcome }], receipt: "created" | "kept" | "skipped" }. */
export async function seedDemoOtStock(prisma, { now = () => new Date() } = {}) {
  const request = (item) => formularyChangeRequest.parse({ note: noteOf(item), change: { op: "STOCK_ITEM_CREATE", code: item.code, kind: item.kind, name: item.name, unitWord: item.unitWord } });
  const items = await seedMasterCases({
    prisma,
    kindDef: formularyChangeKind,
    scope: FORMULARY_CHANGE_SCOPE,
    prepare: prepareFormularyChange,
    maker: { username: "neha.negi", codes: ["pharmacy.master.propose", "pharmacy.master.read"] },
    approver: { username: "mahesh.dangwal", codes: ["pharmacy.master.approve"] },
    cases: DEMO_OT_ITEMS.map((item) => ({ key: item.code, note: noteOf(item), decision: "approve", build: () => request(item) })),
    now,
  });
  const [store] = await prisma.$queryRaw`SELECT id::text AS id FROM pharmacy_store WHERE code = ${OT_STORE_CODE} AND active`;
  if (!store) return { items, receipt: "skipped" };
  const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM goods_receipt WHERE store_id = ${store.id}::uuid`;
  if (n > 0) return { items, receipt: "kept" };
  const today = hospitalDate(now());
  const user = await prisma.user.findUnique({ where: { username: "neha.negi" }, select: { id: true } });
  const vendor = await prisma.vendor.findFirst({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true } });
  const found = new Map((await prisma.drugItem.findMany({ where: { code: { in: DEMO_OT_ITEMS.map((i) => i.code) } }, select: { id: true, code: true } })).map((r) => [r.code, r.id]));
  if (!user || !vendor || DEMO_OT_ITEMS.some((i) => !found.has(i.code))) return { items, receipt: "skipped" };
  const lines = DEMO_OT_ITEMS.map((i) => ({
    itemId: found.get(i.code),
    batchNo: `${i.code}-2501`,
    expiryDate: addDays(today, i.kind === "IMPLANT" ? 1500 : 700),
    packSize: i.packSize,
    quantity: i.quantity,
    mrpPackPaise: i.mrpPackPaise,
    costPackPaise: Math.floor((i.mrpPackPaise * 7) / 10),
  }));
  const body = { vendorId: vendor.id, invoiceNo: INVOICE_NO, invoiceDate: today, storeCode: OT_STORE_CODE, lines };
  const idem = { key: randomUUID(), scope: GOODS_RECEIPT_SCOPE, requestHash: fingerprint(GOODS_RECEIPT_SCOPE, body) };
  await createGoodsReceipt({ prisma, ctx: { userId: user.id, sessionId: null, requestId: null }, idem, body, today });
  return { items, receipt: "created" };
}
