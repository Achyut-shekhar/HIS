// Lab fixtures (slice 11): LABORATORY services with PROVISIONAL test definitions and cash prices, the lab staff logged
// in, and visits with paid lab orders to collect. Each test file makes its own world (random service codes), so files
// of one worker never share a test's counts.
import { randomUUID } from "node:crypto";
import { defineLabTest } from "#modules/lab/index.js";
import { hospitalDate } from "@his/shared/dates";
import { approvedTariffs, asSystem, createService, loginAs, ownerExec } from "./helpers.js";
import { consultVisit } from "./opd-fixtures.js";

export const L = "/api/v1/lab";
export const O = "/api/v1/opd";
export const key = () => ({ "Idempotency-Key": randomUUID() });
export const today = () => hospitalDate(new Date());
const ADULT = 6575;
const adult = (low, high, sex = "ANY") => ({ sex, ageMinDays: ADULT, ageMaxDays: null, low, high });
const PRICE = 10_000;

/** The tests a world defines (all numeric unless said): code key -> definition. */
const DEFINITIONS = {
  // needs a pathologist; critical Hb; delta of 2 g/dL within 30 days
  cbc: { container: "EDTA", needsPathologist: true, parameters: [
    { code: "HB", name: "Haemoglobin", unit: "g/dL", decimals: 1, ranges: [adult("13.0", "17.0", "MALE"), adult("12.0", "15.5", "FEMALE")], critical: { low: "7.0", high: "20.0" }, delta: { kind: "ABSOLUTE", threshold: "2.0", windowDays: 30 } },
    { code: "PLT", name: "Platelets", unit: "x10^3/uL", decimals: 0, ranges: [adult("150", "410")], critical: { low: "20", high: "1000" } },
  ] },
  // no pathologist; PERCENT delta
  fbs: { container: "FLUORIDE", needsPathologist: false, parameters: [
    { code: "GLU", name: "Glucose, fasting", unit: "mg/dL", decimals: 0, ranges: [adult("70", "99")], critical: { low: "40", high: "500" }, delta: { kind: "PERCENT", threshold: "20", windowDays: 30 } },
  ] },
  esr: { container: "EDTA", needsPathologist: false, parameters: [{ code: "ESR", name: "ESR", unit: "mm/hr", decimals: 0, ranges: [adult("0", "20")] }] },
  tsh: { container: "PLAIN", needsPathologist: false, parameters: [{ code: "TSH", name: "TSH", unit: "mIU/L", decimals: 2, ranges: [adult("0.40", "4.00")] }] },
  // TEXT and NUMERIC parameters, no pathologist
  urine: { container: "URINE", needsPathologist: false, parameters: [
    { code: "COLOUR", name: "Colour", kind: "TEXT", decimals: 0, ranges: [] },
    { code: "PH", name: "pH", decimals: 1, ranges: [adult("4.5", "8.0")] },
  ] },
};

/**
 * The lab world on top of an OPD world `o` (opdWorld): { services (key -> service), prices, phlebotomist, tech, tech2, pathologist,
 * pathologist2, superintendent, nurse, front, definitions }. The doctor, cashier and front office are `o`'s.
 */
export async function labWorld(ctx, o, { only = Object.keys(DEFINITIONS) } = {}) {
  const [{ id: departmentId }] = (await ownerExec("SELECT id::text AS id FROM department WHERE code = 'LABORATORY'")).rows;
  const services = {};
  const lines = [];
  for (const k of only) {
    services[k] = await createService(ctx.prisma, { category: "INVESTIGATION", departmentId, name: `Lab ${k}` });
    lines.push({ priceListCode: "CASH", serviceCode: services[k].code, amountPaise: PRICE });
  }
  await approvedTariffs(ctx, lines);
  const effectiveFrom = today();
  for (const k of only) await asSystem(ctx.prisma, (tx) => defineLabTest(tx, { serviceId: services[k].id, effectiveFrom, ...DEFINITIONS[k] }));
  const login = (roles) => loginAs(ctx, { roles });
  return {
    services,
    departmentId,
    phlebotomist: await login(["phlebotomist"]),
    tech: await login(["lab_technician"]),
    tech2: await login(["lab_technician"]),
    pathologist: await login(["pathologist"]),
    pathologist2: await login(["pathologist"]),
    superintendent: await login(["medical_superintendent"]),
    nurse: await login(["opd_nurse"]),
    both: await login(["lab_technician", "pathologist"]),
  };
}

/**
 * A new patient's consulting visit with `codes` ordered by the doctor (priority per `urgent`), the ones in `pay` paid at the cashier
 * (default all). { visit, patient, items (code -> { id, version }) }.
 */
export async function orderLab(ctx, o, lw, codes, { pay: payCodes = codes, urgent = [], doctor = o.doctor, patientOver = {}, patient: existing = null } = {}) {
  const { visit, patient } = await consultVisit(ctx, o, { doctor, patientOver, patient: existing });
  const placed = await doctor.browser.post(`${O}/visits/${visit.id}/orders`, { items: codes.map((c) => ({ serviceId: lw.services[c].id, priority: urgent.includes(c) ? "URGENT" : "ROUTINE" })) }, key());
  if (placed.status !== 201) throw new Error(`orderLab: orders -> ${placed.status} ${JSON.stringify(placed.body)}`);
  const items = Object.fromEntries(codes.map((c) => {
    const i = placed.body.items.find((x) => x.service.id === lw.services[c].id);
    return [c, { id: i.id, version: i.version }];
  }));
  if (payCodes.length > 0) {
    const res = await o.cashier.browser.post(`${O}/visits/${visit.id}/order-payment`, { orderItemIds: payCodes.map((c) => items[c].id), mode: "CASH", reference: null, expectedAmountPaise: PRICE * payCodes.length }, key());
    if (res.status !== 201) throw new Error(`orderLab: payment -> ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { visit, patient, items };
}

/** POST /lab/visits/:id/collect as `browser`: the samples (throws unless 201). `containers` default: each test in its definition's container. */
export async function collectItems(browser, visit, containers, headers = key()) {
  const res = await browser.post(`${L}/visits/${visit.id}/collect`, { idChecked: true, containers }, headers);
  if (res.status !== 201) throw new Error(`collectItems -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.samples;
}

/** Collected and received by the technician: the sample as received (with its version). */
export async function toReceived(lw, visit, containers) {
  const [sample] = await collectItems(lw.phlebotomist.browser, visit, containers);
  const res = await lw.tech.browser.post(`${L}/samples/receive`, { sampleNo: sample.sampleNo });
  if (res.status !== 200) throw new Error(`toReceived -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.sample;
}

export const save = (browser, item, values, version = 0) => browser.put(`${L}/tests/${item.id}/result`, { version, values });
export const verifyTest = (browser, item, version) => browser.post(`${L}/tests/${item.id}/verify`, { version });
export const releaseTest = (browser, item, version, headers = key()) => browser.post(`${L}/tests/${item.id}/release`, { version }, headers);
export const amendTest = (browser, item, version, reason, values, headers = key()) => browser.post(`${L}/tests/${item.id}/amend`, { version, reason, values }, headers);
export const container = (k) => DEFINITIONS[k].container;
/** One container of a collect request: the container of test `k` with these items. */
export const box = (k, ...items) => ({ container: DEFINITIONS[k].container, orderItemIds: items.map((i) => i.id) });
