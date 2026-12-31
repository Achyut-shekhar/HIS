// OPD fixtures (slice 3): a department with its consultations priced through
// the real maker-checker path, panels, an eligible doctor, the three staff
// roles logged in, and synthetic patients. Names are made up; never real
// people.
import { randomInt, randomUUID } from "node:crypto";
import { makeUhid } from "@his/shared/uhid";
import { toDbDate } from "#platform/db/dates.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import {
  approvedTariffs,
  asSystem,
  Browser,
  cashPriceListId,
  createDoctor,
  createPriceList,
  createService,
  loginAs,
} from "./helpers.js";

const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const word = () => {
  let s = "";
  for (let i = 0; i < 7; i++) s += LETTERS[randomInt(26)];
  return s[0].toUpperCase() + s.slice(1);
};

/** A synthetic ACTIVE patient, written as the system user: { id, uhid, fullName }. */
export function createPatient(prisma, over = {}) {
  return withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
    tx.patient.create({
      data: {
        uhid: makeUhid(randomInt),
        fullName: `${word()} ${word()}`,
        sex: "FEMALE",
        birthDate: toDbDate("1986-05-17"),
        birthDateEstimated: false,
        ...over,
      },
      select: { id: true, uhid: true, fullName: true },
    }),
  );
}

/** A new active department: { id, code, name }. */
export function createOpdDepartment(prisma) {
  const code = `OPD${randomUUID().slice(0, 6).toUpperCase()}`;
  return asSystem(prisma, (tx) => tx.department.create({ data: { code, name: `Opd ${word()}` }, select: { id: true, code: true, name: true } }));
}

/** A doctor of `departmentId` logged in through the context's app: { userId, staffId, employeeNo, browser }. */
export async function doctorIn(ctx, departmentId, over = {}) {
  const doctor = await createDoctor(ctx.prisma, { departmentId, fullName: `Dr ${word()}`, ...over });
  const browser = new Browser(ctx.app);
  const res = await browser.login(doctor.username, doctor.password);
  if (res.status !== 200) throw new Error(`doctorIn: login answered ${res.status}`);
  return { ...doctor, browser };
}

/**
 * A department with consultations, priced on CASH and on two panels (one that
 * falls back to cash), one priced at zero and one unpriced; an eligible doctor;
 * front office, cashier and a billing executive logged in.
 * { department, services: { paid, panelOnly, free, unpriced }, panel, fallbackPanel,
 *   cashId, doctor, frontOffice, cashier, billing, cashPaise, panelPaise }
 */
export async function opdWorld(ctx, { cashPaise = 50_000, panelPaise = 80_000 } = {}) {
  const { prisma } = ctx;
  const department = await createOpdDepartment(prisma);
  const consultation = (name) => createService(prisma, { category: "CONSULTATION", departmentId: department.id, name });
  const paid = await consultation("Consultation new");
  const panelOnly = await consultation("Consultation panel only");
  const free = await consultation("Free follow-up");
  const unpriced = await consultation("Consultation unpriced");
  const panel = await createPriceList(prisma, { payerType: "TPA", fallbackToCash: false });
  const fallbackPanel = await createPriceList(prisma, { payerType: "CORPORATE", fallbackToCash: true });
  await approvedTariffs(ctx, [
    { priceListCode: "CASH", serviceCode: paid.code, amountPaise: cashPaise },
    { priceListCode: panel.code, serviceCode: paid.code, amountPaise: panelPaise },
    { priceListCode: panel.code, serviceCode: panelOnly.code, amountPaise: panelPaise },
    { priceListCode: "CASH", serviceCode: free.code, amountPaise: 0 },
    { priceListCode: panel.code, serviceCode: free.code, amountPaise: 0 },
  ]);
  const [doctor, frontOffice, cashier, billing] = [
    await doctorIn(ctx, department.id),
    await loginAs(ctx, { roles: ["front_office"] }),
    await loginAs(ctx, { roles: ["cashier"] }),
    await loginAs(ctx, { roles: ["billing_executive"] }),
  ];
  return {
    department,
    services: { paid, panelOnly, free, unpriced },
    panel,
    fallbackPanel,
    cashId: await cashPriceListId(prisma),
    doctor,
    frontOffice,
    cashier,
    billing,
    cashPaise,
    panelPaise,
  };
}

/** The body of a new visit: a cash visit for the world's priced consultation unless overridden. */
export const visitBody = (w, over = {}) => ({
  departmentId: w.department.id,
  doctorStaffId: w.doctor.staffId,
  serviceId: w.services.paid.id,
  visitType: "NEW",
  payer: { kind: "CASH" },
  ...over,
});

/** POST /opd/patients/:id/visits as `browser` with a fresh key (or `key`). */
export const postVisit = (browser, patientId, body, key = randomUUID()) =>
  browser.post(`/api/v1/opd/patients/${patientId}/visits`, body, { "Idempotency-Key": key });

/** POST /billing/cashier-sessions as `browser`. */
export const openSession = (browser, body = { counterName: "Counter 1", openingFloatPaise: 100_000 }, key = randomUUID()) =>
  browser.post("/api/v1/billing/cashier-sessions", body, { "Idempotency-Key": key });

/** POST /opd/visits/:id/payment as `browser`. */
export const pay = (browser, visitId, body, key = randomUUID()) =>
  browser.post(`/api/v1/opd/visits/${visitId}/payment`, body, { "Idempotency-Key": key });

/** Records No known allergies (if UNKNOWN), reviews allergies, saves draft, and signs a visit note as `browser`. */
export async function signVisitNote(browser, visit, { code = "J06.9", complaints = "Sore throat", recorderBrowser = browser } = {}) {
  const patientId = visit.patient?.id ?? visit.patientId;
  const g1 = await recorderBrowser.get(`/api/v1/patients/${patientId}/allergies?visitId=${visit.id}`);
  if (g1.status !== 200) throw new Error(`signVisitNote GET allergies -> ${g1.status}`);
  let digest = g1.body.listDigest;
  if (g1.body.state === "UNKNOWN") {
    const nk = await recorderBrowser.post(`/api/v1/patients/${patientId}/allergies/none-known`, { version: g1.body.version });
    if (nk.status !== 200) throw new Error(`signVisitNote none-known -> ${nk.status}`);
    digest = nk.body.allergies.listDigest;
  }
  const rev = await browser.post(`/api/v1/opd/visits/${visit.id}/allergy-review`, { listDigest: digest }, { "Idempotency-Key": randomUUID() });
  if (rev.status !== 201) throw new Error(`signVisitNote allergy-review -> ${rev.status}`);
  const noteGet = await browser.get(`/api/v1/opd/visits/${visit.id}/note`);
  const draft = await browser.put(`/api/v1/opd/visits/${visit.id}/note/draft`, {
    complaints,
    history: null,
    examination: null,
    advice: null,
    diagnoses: [{ code, qualifier: null, isPrincipal: true }],
    version: noteGet.body.note?.version ?? 0,
  });
  if (draft.status !== 200) throw new Error(`signVisitNote save draft -> ${draft.status}`);
  const signed = await browser.post(`/api/v1/opd/visits/${visit.id}/note/sign`, { version: draft.body.note.version });
  if (signed.status !== 200) throw new Error(`signVisitNote sign -> ${signed.status} ${JSON.stringify(signed.body)}`);
  return signed.body.note;
}

/**
 * A new patient with a visit called in to `doctor` (the cashier needs an open
 * session), its allergy list reviewed unless `review` is false. `allergies`
 * are substances added before the review. { visit, patient, doctor }
 */
export async function consultVisit(ctx, w, { doctor = w.doctor, patientOver = {}, review = true, allergies = [], patient: existing = null } = {}) {
  const patient = existing ?? (await createPatient(ctx.prisma, patientOver));
  const created = await postVisit(w.frontOffice.browser, patient.id, visitBody(w, { doctorStaffId: doctor.staffId }));
  if (created.status !== 201) throw new Error(`consultVisit: visit -> ${created.status}`);
  let visit = created.body.visit;
  if (visit.status === "REGISTERED") {
    const paid = await pay(w.cashier.browser, visit.id, { mode: "CASH", expectedAmountPaise: w.cashPaise });
    if (paid.status !== 201) throw new Error(`consultVisit: payment -> ${paid.status}`);
    visit = paid.body.visit;
  }
  const called = await doctor.browser.post(`/api/v1/opd/visits/${visit.id}/call`, { version: visit.version });
  if (called.status !== 200) throw new Error(`consultVisit: call -> ${called.status}`);
  visit = called.body.visit;
  for (const substance of allergies) {
    const added = await doctor.browser.post(`/api/v1/patients/${patient.id}/allergies`, { substance, severity: "MODERATE" }, { "Idempotency-Key": randomUUID() });
    if (added.status !== 201) throw new Error(`consultVisit: allergy -> ${added.status}`);
  }
  if (review) await reviewAllergiesOf(doctor.browser, visit);
  return { visit, patient, doctor };
}

/** Reads the allergy list in the visit (recording No known allergies if nothing is recorded) and marks it reviewed. */
export async function reviewAllergiesOf(browser, visit) {
  const patientId = visit.patient?.id ?? visit.patientId;
  const g = await browser.get(`/api/v1/patients/${patientId}/allergies?visitId=${visit.id}`);
  let digest = g.body.listDigest;
  if (g.body.state === "UNKNOWN") {
    const nk = await browser.post(`/api/v1/patients/${patientId}/allergies/none-known`, { version: g.body.version });
    digest = nk.body.allergies.listDigest;
  }
  const rev = await browser.post(`/api/v1/opd/visits/${visit.id}/allergy-review`, { listDigest: digest }, { "Idempotency-Key": randomUUID() });
  if (rev.status !== 201) throw new Error(`reviewAllergiesOf -> ${rev.status}`);
}

/** Records the visit's outcome as the visit's own doctor `browser` (finishing needs one): no follow-up needed unless `body` says otherwise. */
export async function recordOutcome(browser, visit, body = { kind: "NONE" }) {
  const res = await browser.put(`/api/v1/opd/visits/${visit.id}/outcome`, { version: 0, ...body });
  if (res.status !== 200) throw new Error(`recordOutcome -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.outcome;
}
