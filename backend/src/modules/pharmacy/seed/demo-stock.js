// Demo stock for his_dev (spec slice 8, section 6): one goods receipt, entered by the demo pharmacist through
// the real service, with a batch for every formulary item except metformin (no stock: the dispense form shows a
// bounce), paracetamol in two batches of different expiry (first-expiry-first-out) and cetirizine in one more
// batch that expires within 180 days (the near-expiry list). Prices are made-up values. Only the demo seed
// (demo-seed.js) calls this, after the formulary seed.
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { fingerprint } from "#platform/idempotency/index.js";
import { createGoodsReceipt, GOODS_RECEIPT_SCOPE } from "../features/stock/stock.service.js";

const NO_STOCK = "MET-500";
// The inpatient drugs of slice 20: a database seeded before them has stock for the rest but none for these (a second receipt gives it).
export const INPATIENT_STOCK_CODES = Object.freeze(["PARA-IV-1G", "CEFTRI-1G", "ONDAN-4INJ", "INSULIN-R", "HEPARIN-5K", "KCL-15", "MORPH-10"]);

/** Returns { skipped: true } when a goods receipt exists and every inpatient drug already has a batch, else { skipped: false, lines }. */
export async function seedDemoStock(prisma, { now = () => new Date() } = {}) {
  const seeded = (await prisma.goodsReceipt.count()) > 0;
  // On a database seeded earlier: only the inpatient drugs that have no batch yet (a second receipt, so a first one is never repeated).
  const unstocked = seeded ? await prisma.drugItem.findMany({ where: { kind: "DRUG", code: { in: [...INPATIENT_STOCK_CODES] }, batches: { none: {} } }, select: { code: true } }) : [];
  if (seeded && unstocked.length === 0) return { skipped: true };
  const today = hospitalDate(now());
  const user = await prisma.user.findUnique({ where: { username: "neha.negi" }, select: { id: true } });
  const vendor = await prisma.vendor.findFirst({ orderBy: { name: "asc" }, select: { id: true } });
  const wanted = seeded ? { kind: "DRUG", code: { in: unstocked.map((u) => u.code) } } : { kind: "DRUG" }; // the OPD store holds medicines only
  const items = await prisma.drugItem.findMany({ where: wanted, orderBy: { code: "asc" }, select: { id: true, code: true, form: true } });
  if (!user || !vendor || items.length === 0) throw new Error("seedDemoStock: the demo pharmacist, vendors and formulary must be seeded first");
  const lines = [];
  items.forEach((item, n) => {
    if (item.code === NO_STOCK) return;
    const liquid = ["SYRUP", "SUSPENSION", "INJECTION", "CREAM", "OINTMENT", "DROPS", "INHALER", "OTHER"].includes(item.form);
    const packSize = liquid ? 1 : 10;
    const mrpPackPaise = liquid ? 6500 + 500 * (n % 5) : 2500 + 700 * (n % 7);
    const base = { itemId: item.id, packSize, mrpPackPaise, costPackPaise: Math.floor((mrpPackPaise * 7) / 10) };
    lines.push({ ...base, batchNo: `${item.code}-2412`, expiryDate: addDays(today, 700), quantity: liquid ? 30 : 300 });
    if (item.code === "PARA-500") lines.push({ ...base, batchNo: "PARA-500-2406", expiryDate: addDays(today, 240), quantity: 40 });
    if (item.code === "CET-10") lines.push({ ...base, batchNo: "CET-10-2403", expiryDate: addDays(today, 120), quantity: 30 });
  });
  const body = { vendorId: vendor.id, invoiceNo: seeded ? "DPD/2026/0418" : "DPD/2026/0417", invoiceDate: today, lines };
  const idem = { key: randomUUID(), scope: GOODS_RECEIPT_SCOPE, requestHash: fingerprint(GOODS_RECEIPT_SCOPE, body) };
  await createGoodsReceipt({ prisma, ctx: { userId: user.id, sessionId: null, requestId: null }, idem, body, today });
  return { skipped: false, lines: lines.length };
}
