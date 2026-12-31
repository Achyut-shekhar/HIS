// Pharmacy fixtures (slice 8): a pharmacist logged in, goods received through the
// real API, and signed e-prescriptions to dispense. Each test file keeps to its
// own drug items so stock from one file never changes another's counts (the
// files of one worker share a database).
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { seedPharmacy } from "#modules/pharmacy/index.js";
import { loginAs, ownerExec } from "./helpers.js";
import { consultVisit, openSession } from "./opd-fixtures.js";

export const P = "/api/v1/pharmacy";
export const key = () => ({ "Idempotency-Key": randomUUID() });
export const today = () => hospitalDate(new Date());
export const inDays = (n) => addDays(today(), n);

/** Seeds the formulary and stores, logs a pharmacist in: { pharmacist, vendorId, item (code -> id) }. */
export async function pharmacyWorld(ctx) {
  await seedPharmacy(ctx.prisma);
  const pharmacist = await loginAs(ctx, { roles: ["pharmacist"] });
  const vendors = await pharmacist.browser.get(`${P}/vendors`);
  if (vendors.status !== 200) throw new Error(`pharmacyWorld: vendors -> ${vendors.status}`);
  const rows = await ownerExec("SELECT code, id::text AS id FROM drug_item");
  return { pharmacist, vendorId: vendors.body.vendors[0].id, item: Object.fromEntries(rows.rows.map((r) => [r.code, r.id])) };
}

/** A goods receipt line: ten to a pack, Rs 25.00 a pack unless overridden. */
export const receiptLine = (w, code, batchNo, over = {}) => ({
  itemId: w.item[code],
  batchNo,
  expiryDate: inDays(400),
  packSize: 10,
  quantity: 100,
  mrpPackPaise: 2500,
  costPackPaise: 1500,
  ...over,
});

/** POST /pharmacy/goods-receipts as `browser`. */
export const receive = (browser, w, lines, over = {}, headers = key()) =>
  browser.post(`${P}/goods-receipts`, { vendorId: w.vendorId, invoiceNo: `INV-${randomUUID().slice(0, 8)}`, invoiceDate: today(), lines, ...over }, headers);

/** Receives the lines (must be accepted). */
export async function stockUp(w, lines) {
  const res = await receive(w.pharmacist.browser, w, lines);
  if (res.status !== 201) throw new Error(`stockUp -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.receipt;
}

/** On hand of an item in the OPD store, by batch number: { batchNo: onHand }. */
export async function onHand(code) {
  const r = await ownerExec(
    `SELECT b.batch_no, sb.on_hand FROM stock_balance sb JOIN drug_batch b ON b.id = sb.batch_id JOIN drug_item i ON i.id = b.item_id WHERE i.code = $1`,
    [code],
  );
  return Object.fromEntries(r.rows.map((x) => [x.batch_no, Number(x.on_hand)]));
}

/**
 * A consulting visit (new patient, doctor, open cashier session assumed) with a signed prescription of
 * `drugs` ([[code, over?]]): { visit, patient, rxId, lines (code -> prescription line id) }.
 */
export async function signedRx(ctx, w, o, drugs, visitOver = {}) {
  const { visit, patient } = await consultVisit(ctx, o, visitOver);
  const body = {
    lines: drugs.map(([code, over]) => ({ itemId: w.item[code], dose: 1, doseUnit: code.startsWith("AMOX-5") ? "CAPSULE" : "TABLET", route: "ORAL", frequency: "BD", durationDays: 5, ...over })),
  };
  const res = await o.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/prescriptions`, body, key());
  if (res.status !== 201) throw new Error(`signedRx -> ${res.status} ${JSON.stringify(res.body)}`);
  const rows = await ownerExec(
    "SELECT l.id::text AS id, i.code FROM prescription_line l JOIN drug_item i ON i.id = l.item_id WHERE l.prescription_id = $1",
    [res.body.prescription.id],
  );
  return { visit, patient, rxId: res.body.prescription.id, lines: Object.fromEntries(rows.rows.map((r) => [r.code, r.id])) };
}

/** POST /pharmacy/prescriptions/:id/dispenses; `lines` is [[code, { quantity } | { bounce }]]. */
export const dispense = (browser, rx, lines, headers = key()) =>
  browser.post(`${P}/prescriptions/${rx.rxId}/dispenses`, { lines: lines.map(([code, what]) => ({ prescriptionLineId: rx.lines[code], ...what })) }, headers);

/** POST /pharmacy/dispenses/:id/payment as the cashier. */
export const payMedicines = (browser, id, body, headers = key()) => browser.post(`${P}/dispenses/${id}/payment`, body, headers);

export { openSession };
