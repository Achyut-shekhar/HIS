// Radiology fixtures (slice 12): RADIOLOGY services with PROVISIONAL study definitions and cash prices, the radiology staff logged in, a
// machine per test that needs its own calendar, and visits with paid imaging orders to book. Each test file makes its own world (random
// service and machine codes), so files of one worker never share a machine's bookings.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { defineLabTest } from "#modules/lab/index.js";
import { defineStudy } from "#modules/radiology/index.js";
import { approvedTariffs, asSystem, createService, loginAs, ownerExec } from "./helpers.js";
import { collectItems, labWorld, releaseTest, save, verifyTest } from "./lab-fixtures.js";
import { consultVisit, doctorIn } from "./opd-fixtures.js";

export const R = "/api/v1/radiology";
export const O = "/api/v1/opd";
export const key = () => ({ "Idempotency-Key": randomUUID() });
export const today = () => hospitalDate(new Date());
const PRICE = 20_000;
export const QUESTION = "Persistent pain for two weeks, rule out a structural cause";

/** An instant in hospital time (+05:30) on the hospital date `date`: stamp("2026-12-18", "10:20"). */
export const stamp = (date, hhmm, seconds = "00") => `${date}T${hhmm}:${seconds}+05:30`;

const DEFINITIONS = {
  xray: { modality: "XRAY", slotMinutes: 10, usesContrast: false },
  usg: { modality: "ULTRASOUND", slotMinutes: 20, usesContrast: false },
  ct: { modality: "CT", slotMinutes: 20, usesContrast: false },
  mri: { modality: "MRI", slotMinutes: 40, usesContrast: false },
  ctc: { modality: "CT", slotMinutes: 20, usesContrast: true },
};
const TEMPLATE = { technique: "As per the protocol.", findings: "", impression: "" };

/**
 * The radiology world on top of an OPD world `o`: { services (key -> service), desk, radiographer, radiographer2, radiologist, radiologist2,
 * superintendent, nurse, doctor2, lw (a lab world with a kidney function test `kft`, for the contrast cases) }.
 */
export async function radWorld(ctx, o, { lab = true } = {}) {
  const [{ id: departmentId }] = (await ownerExec("SELECT id::text AS id FROM department WHERE code = 'RADIOLOGY'")).rows;
  const services = {};
  for (const k of Object.keys(DEFINITIONS)) services[k] = await createService(ctx.prisma, { category: "INVESTIGATION", departmentId, name: `Imaging ${k}` });
  await approvedTariffs(ctx, Object.values(services).map((s) => ({ priceListCode: "CASH", serviceCode: s.code, amountPaise: PRICE })));
  const effectiveFrom = today();
  for (const k of Object.keys(DEFINITIONS)) await asSystem(ctx.prisma, (tx) => defineStudy(tx, { serviceId: services[k].id, effectiveFrom, template: TEMPLATE, preparation: null, ...DEFINITIONS[k] }));
  const login = (roles) => loginAs(ctx, { roles });
  const world = {
    services,
    departmentId,
    desk: await login(["radiology_desk"]),
    radiographer: await login(["radiographer"]),
    radiographer2: await login(["radiographer"]),
    radiologist: await login(["radiologist"]),
    radiologist2: await login(["radiologist"]),
    superintendent: await login(["medical_superintendent"]),
    nurse: await login(["opd_nurse"]),
    doctor2: await doctorIn(ctx, o.department.id),
  };
  if (lab) {
    world.lw = await labWorld(ctx, o, { only: ["esr"] });
    const kft = await createService(ctx.prisma, { category: "INVESTIGATION", departmentId: world.lw.departmentId, name: "Kidney function (creatinine)" });
    await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: kft.code, amountPaise: PRICE }]);
    const adult = { sex: "ANY", ageMinDays: 6575, ageMaxDays: null, low: "0.60", high: "1.30" };
    await asSystem(ctx.prisma, (tx) =>
      defineLabTest(tx, { serviceId: kft.id, effectiveFrom, container: "PLAIN", needsPathologist: true, parameters: [{ code: "CREAT", name: "Creatinine", unit: "mg/dL", decimals: 2, ranges: [adult] }] }),
    );
    world.lw.services.kft = kft;
  }
  return world;
}

/** A new machine of `modality` (a code of its own), added by the desk. */
export async function newMachine(rw, modality = "XRAY", over = {}) {
  const code = `T${randomUUID().slice(0, 8).toUpperCase()}`;
  const res = await rw.desk.browser.post(`${R}/machines`, { code, name: `Machine ${code}`, modality, ...over }, key());
  if (res.status !== 201) throw new Error(`newMachine -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.machine;
}

/**
 * A new patient's consulting visit with one imaging order `k` (a clinical question unless `note` says otherwise), paid at the cashier unless
 * `pay` is false. { visit, patient, item: { id, version }, doctor }.
 */
export async function orderImaging(ctx, o, rw, k, { pay = true, urgent = false, note = QUESTION, doctor = o.doctor, patient: existing = null, patientOver = {} } = {}) {
  const { visit, patient } = await consultVisit(ctx, o, { doctor, patientOver, patient: existing });
  const body = { items: [{ serviceId: rw.services[k].id, priority: urgent ? "URGENT" : "ROUTINE", ...(note === null ? {} : { note }) }] };
  const placed = await doctor.browser.post(`${O}/visits/${visit.id}/orders`, body, key());
  if (placed.status !== 201) throw new Error(`orderImaging: orders -> ${placed.status} ${JSON.stringify(placed.body)}`);
  const i = placed.body.items.find((x) => x.service.id === rw.services[k].id);
  if (pay) {
    const res = await o.cashier.browser.post(`${O}/visits/${visit.id}/order-payment`, { orderItemIds: [i.id], mode: "CASH", reference: null, expectedAmountPaise: PRICE }, key());
    if (res.status !== 201) throw new Error(`orderImaging: payment -> ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { visit, patient, doctor, item: { id: i.id, version: i.version } };
}

/** POST /bookings as the desk (the response, not thrown). */
export const bookItem = (rw, itemId, machineId, startsAt, headers = key()) => rw.desk.browser.post(`${R}/bookings`, { orderItemId: itemId, machineId, startsAt }, headers);

/** Booked at `startsAt` on `machine`: the booking (throws unless 201). */
export async function booked(rw, t, machine, startsAt) {
  const res = await bookItem(rw, t.item.id, machine.id, startsAt);
  if (res.status !== 201) throw new Error(`booked -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.booking;
}

const studyPost = (browser, bookingId, step, body) => browser.post(`${R}/studies/${bookingId}/${step}`, body);
export const checkInStudy = (browser, b, version = b.version) => studyPost(browser, b.id, "check-in", { version, idChecked: true });
export const consentStudy = (browser, b, version = b.version) => studyPost(browser, b.id, "consent", { version });
export const startStudy = (browser, b, version = b.version) => studyPost(browser, b.id, "start", { version });
export const finishStudy = (browser, b, version = b.version) => studyPost(browser, b.id, "finish", { version });

async function ok(res, what) {
  if (res.status !== 200) throw new Error(`${what} -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.booking;
}

/** The booking taken to `upTo`: "checked_in", "started" or "finished" by the radiographer (a contrast study needs `creatinine` first). */
export async function toStage(rw, b, upTo) {
  let cur = await ok(await checkInStudy(rw.radiographer.browser, b), "check-in");
  if (upTo === "checked_in") return cur;
  cur = await ok(await startStudy(rw.radiographer.browser, cur), "start");
  if (upTo === "started") return cur;
  return ok(await finishStudy(rw.radiographer.browser, cur), "finish");
}

export const reportText = (over = {}) => ({ technique: "As per the protocol.", findings: "No acute abnormality is seen.", impression: "Normal study.", critical: false, ...over });
export const saveReportDraft = (browser, bookingId, version, text = reportText()) => browser.put(`${R}/studies/${bookingId}/report-draft`, { version, ...text });
export const releaseReport = (browser, bookingId, version, headers = key()) => browser.post(`${R}/studies/${bookingId}/release`, { version }, headers);
export const amendReport = (browser, bookingId, version, reason, text = reportText(), headers = key()) => browser.post(`${R}/studies/${bookingId}/amend`, { version, reason, ...text }, headers);

/** A finished study with a draft saved at version 1, then released by the radiologist: { booking, released }. */
export async function toReleased(rw, o, ctx, k, text = reportText(), over = {}) {
  const machine = over.machine ?? (await newMachine(rw, DEFINITIONS[k].modality));
  const t = await orderImaging(ctx, o, rw, k, over);
  const b = await toStage(rw, await booked(rw, t, machine, stamp(today(), over.at ?? "09:00")), "finished");
  const saved = await saveReportDraft(rw.radiologist.browser, b.id, 0, text);
  if (saved.status !== 200) throw new Error(`toReleased: draft -> ${saved.status} ${JSON.stringify(saved.body)}`);
  const released = await releaseReport(rw.radiologist.browser, b.id, saved.body.draft.version);
  if (released.status !== 201) throw new Error(`toReleased: release -> ${released.status} ${JSON.stringify(released.body)}`);
  return { ...t, booking: b, machine, released: released.body };
}

/** The patient's kidney function released by the lab with `value` as creatinine (the lab's own services, over HTTP). */
export async function releaseCreatinine(ctx, o, rw, patient, value = "1.0", { doctor = o.doctor } = {}) {
  const lw = rw.lw;
  const t = await orderImagingLike(ctx, o, lw, "kft", patient, doctor);
  const [sample] = await collectItems(lw.phlebotomist.browser, t.visit, [{ container: "PLAIN", orderItemIds: [t.item.id] }]);
  const rec = await lw.tech.browser.post(`/api/v1/lab/samples/receive`, { sampleNo: sample.sampleNo });
  if (rec.status !== 200) throw new Error(`releaseCreatinine: receive -> ${rec.status}`);
  const saved = await save(lw.tech.browser, t.item, [{ parameter: "CREAT", value }]);
  if (saved.status !== 200) throw new Error(`releaseCreatinine: result -> ${saved.status} ${JSON.stringify(saved.body)}`);
  const v = await verifyTest(lw.tech.browser, t.item, saved.body.test.version);
  if (v.status !== 200) throw new Error(`releaseCreatinine: verify -> ${v.status}`);
  const rel = await releaseTest(lw.pathologist.browser, t.item, v.body.test.version);
  if (rel.status !== 201) throw new Error(`releaseCreatinine: release -> ${rel.status} ${JSON.stringify(rel.body)}`);
  return { ...t, version: rel.body.test.version };
}

async function orderImagingLike(ctx, o, lw, k, patient, doctor) {
  const { visit } = await consultVisit(ctx, o, { doctor, patient });
  const placed = await doctor.browser.post(`${O}/visits/${visit.id}/orders`, { items: [{ serviceId: lw.services[k].id, priority: "ROUTINE" }] }, key());
  if (placed.status !== 201) throw new Error(`releaseCreatinine: order -> ${placed.status} ${JSON.stringify(placed.body)}`);
  const i = placed.body.items.find((x) => x.service.id === lw.services[k].id);
  const paid = await o.cashier.browser.post(`${O}/visits/${visit.id}/order-payment`, { orderItemIds: [i.id], mode: "CASH", reference: null, expectedAmountPaise: PRICE }, key());
  if (paid.status !== 201) throw new Error(`releaseCreatinine: payment -> ${paid.status}`);
  return { visit, item: { id: i.id, version: i.version } };
}
