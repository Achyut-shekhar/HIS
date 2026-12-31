// Fixtures of the medical records tests (slice 26): ended stays of each kind made through the real services (LAMA, death, referral, absconding), the officer and
// superintendent logins, and small helpers. Synthetic data; every stay uses a fresh bed of ward A.
import { hospitalDate } from "@his/shared/dates";
import { randomUUID } from "node:crypto";
import { loginAs, ownerExec } from "#test/helpers.js";
import { IP, backdateArrival, cashWardPatient, careWorld, key } from "#test/ward-care-fixtures.js";

export const RECORDS = "/api/v1/records";
export const APPROVALS = "/api/v1/approvals";
export { IP, key };

export const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
export const uidOf = (login) => login.user?.id ?? login.userId;
export const staffOf = async (login) => (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [uidOf(login)]))[0].id;
export const ok = (res, status = 200) => {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
export const sync = (ctx) => ctx.clock.set(new Date());

/** The care world with a medical records officer, a second officer, the medical superintendent and the witness staff id. */
export async function recordsWorld(ctx) {
  const w = await careWorld(ctx);
  return {
    w,
    officer: await loginAs(ctx, { roles: ["medical_records"] }),
    officer2: await loginAs(ctx, { roles: ["medical_records"] }),
    ms: await loginAs(ctx, { roles: ["medical_superintendent"] }),
    witness: await staffOf(w.resident),
  };
}

const lamaBody = (witness, over = {}) => ({
  counsellingDone: true,
  counselledById: null,
  risksExplained: "Explained that leaving now risks worsening of the infection and need for ventilation.",
  reasonCategory: "FINANCIAL",
  reasonText: "Family cannot stay",
  formSignedBy: "RELATIVE",
  patientUnableToSign: false,
  signerName: "Test Relative",
  signerRelation: "SON",
  witnessStaffId: witness,
  formSignedAt: new Date().toISOString(),
  paperFormNo: null,
  ...over,
});
const referralBody = (over = {}) => ({
  reasonCategory: "NO_SPECIALIST",
  reasonText: "Needs a cardiac centre",
  receivingHospital: "Test Heart Institute",
  acceptedByName: "Dr Receiver",
  acceptedByDepartment: "Cardiology",
  acceptedByPhone: null,
  acceptanceConfirmed: false,
  acceptanceConfirmedAt: null,
  summarySentVia: "WITH_PATIENT",
  transport: "HOSPITAL_AMBULANCE",
  escort: "NURSE",
  condition: "STABLE",
  ...over,
});
const abscondBody = (over = {}) => ({
  noticedAt: new Date().toISOString(),
  lastSeenAt: new Date(Date.now() - 600_000).toISOString(),
  searchDone: "Searched the ward, canteen and gate with security.",
  msInformedAt: new Date().toISOString(),
  relativesInformed: false,
  relativeName: null,
  relativeRelation: null,
  relativeInformedAt: null,
  securityInformed: true,
  policeInformed: false,
  policeStation: null,
  policeReference: null,
  policeNotInformedReason: "Not a medico-legal case; family to inform",
  ...over,
});
const deathBody = (over = {}) => ({
  timeOfDeath: new Date().toISOString(),
  resuscitationAttempted: false,
  resuscitationNote: null,
  cause: { immediate: { text: "Septic shock", interval: "2 days" }, antecedentB: { text: "Pneumonia", interval: "5 days" }, antecedentC: null, otherConditions: null, mannerOfDeath: "NATURAL" },
  medicoLegal: false,
  medicoLegalNote: null,
  ...over,
});

/** A cash patient received in ward A (arrived `hours` earlier): the admission row. */
export async function wardStay(ctx, w, hours = 0.1) {
  const { admission } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, hours);
  sync(ctx);
  return admission;
}

/** A stay ended by LAMA (the patient left): { admission, endRecord }. */
export async function endedLama(ctx, r, over = {}) {
  const { w, witness } = r;
  const a = await wardStay(ctx, w);
  const rec = ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/lama`, lamaBody(witness, over), key()), 201).endRecord;
  ok(await w.nurseA.browser.post(`${IP}/end-records/${rec.id}/departure`, { version: rec.version }), 200);
  return { admission: a, endRecord: rec };
}

export const summarySections = {
  finalDiagnoses: ["Community-acquired pneumonia"],
  bedsideProcedures: [],
  includedResults: [],
  course: "Admitted with fever and cough, treated with antibiotics.",
  condition: "STABLE",
  conditionText: null,
  medicines: [],
  followUpDate: null,
  followUpDepartmentId: null,
  followUpDoctorId: null,
  followUpInstructions: null,
  adviceDiet: null,
  adviceActivity: null,
  adviceWarningSigns: null,
};

/** A signed discharge summary on the live stay, by the treating doctor (a referral cannot leave without one). */
export async function signSummary(w, admission) {
  const s = ok(await w.doctor.browser.post(`${IP}/admissions/${admission.id}/discharge-summary`, { sections: summarySections }, key()), 201).summary;
  ok(await w.doctor.browser.post(`${IP}/discharge-summary-versions/${s.head.id}/sign`, { version: s.head.version }), 200);
}

/** A stay ended by referral (the patient left): the referral summary signed first. */
export async function endedReferral(ctx, r, over = {}) {
  const { w } = r;
  const a = await wardStay(ctx, w);
  const rec = ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/referral-out`, referralBody(over), key()), 201).endRecord;
  await signSummary(w, a);
  ok(await w.nurseA.browser.post(`${IP}/end-records/${rec.id}/departure`, { version: rec.version }), 200);
  return { admission: a, endRecord: rec };
}

/** A stay ended by absconding (a nurse recorded it). */
export async function endedAbscond(ctx, r, over = {}) {
  const { w } = r;
  const a = await wardStay(ctx, w);
  const rec = ok(await w.nurseA.browser.post(`${IP}/admissions/${a.id}/absconding`, abscondBody(over), key()), 201).endRecord;
  return { admission: a, endRecord: rec };
}

/**
 * A stay ended by death: the death recorded by the doctor, relatives informed and the body left the ward (the stay ENDED). `steps` adds { certificate, handover, registrar }.
 */
export async function endedDeath(ctx, r, { certificate = false, handover = false, registrar = false, over = {} } = {}) {
  const { w, witness, officer } = r;
  const a = await wardStay(ctx, w);
  let rec = ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/death`, deathBody(over), key()), 201).endRecord;
  if (certificate) rec = ok(await w.doctor.browser.post(`${IP}/end-records/${rec.id}/certificate/sign`, { version: rec.version }, key()), 201).endRecord;
  rec = ok(await w.nurseA.browser.post(`${IP}/end-records/${rec.id}/relatives-informed`, { noRelativeKnown: false, name: "Test Relative", relation: "SON", phone: null, informedAt: new Date().toISOString(), informedById: null, note: null }, key()), 201).endRecord;
  const out = ok(await w.nurseA.browser.post(`${IP}/end-records/${rec.id}/body-left`, { version: rec.version, leftAt: new Date().toISOString(), destination: "MORTUARY", handover: null }, key()), 201);
  rec = out.endRecord;
  if (handover) {
    rec = ok(
      await w.nurseA.browser.post(
        `${IP}/end-records/${rec.id}/body-handover`,
        { version: rec.version, handover: { handedTo: "RELATIVES", relativeName: "Test Relative", relativeRelation: "SON", idProofType: "AADHAAR", idProofLast4: "1234", relativePhone: "9876543210", handedAt: new Date().toISOString(), witnessStaffId: witness } },
        key(),
      ),
      201,
    ).endRecord;
  }
  if (registrar) {
    rec = ok(await officer.browser.post(`${IP}/end-records/${rec.id}/registrar-report`, { version: rec.version, reportedOn: hospitalDate(new Date()), registrationReference: `REG-${randomUUID().slice(0, 6)}`, certificateCopySent: true }, key()), 201).endRecord;
  }
  return { admission: a, endRecord: rec };
}

/** Plants an ICD-10 code (a real code with its WHO title) the tests may use: inserted once, as the owner. */
export async function ensureIcd10(code, title) {
  await ownerExec("INSERT INTO icd10_code (code, title) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING", [code, title]);
}

/** Plants a procedure code (the local list) the tests may use. */
export async function ensureProcedure(code, title, system = "LOCAL") {
  await ownerExec("INSERT INTO procedure_code (code, title, system) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING", [code, title, system]);
}

// ---- Slice 26, reopening, retention and release
const todayText = () => hospitalDate(new Date());
const J18_9 = "J18.9";

/** Receives the file, ticks the paper, accepts every open item, codes the principal diagnosis (J18.9, planted) and closes the stay's record. Returns the closed RecordView. */
export async function closeStay(r, admission, { underlying = null } = {}) {
  await ensureIcd10(J18_9, "Pneumonia, unspecified");
  const { officer } = r;
  const R = (p) => `${RECORDS}/charts/${admission.id}${p}`;
  let c = ok(await officer.browser.post(R("/receive"), { receivedOn: todayText(), version: 0 }, {})).chart;
  c = ok(await officer.browser.put(R("/manual-items"), { paperPagesFiled: true, version: c.chart.version })).chart;
  for (const itemId of c.completeness.items.filter((i) => i.status === "missing").map((i) => i.id)) {
    c = ok(await officer.browser.post(R("/exceptions"), { itemId, reason: "Accepted as missing for this test of the record", version: c.chart.version }, key()), 201).chart;
  }
  c = ok(await officer.browser.put(R("/coding"), { principal: J18_9, secondary: [], externalCause: null, underlyingCause: underlying, procedures: [], version: c.chart.version })).chart;
  return ok(await officer.browser.post(R("/close"), { version: c.chart.version }, {})).chart;
}

/** Decides an approval request as `who`: GET the detail for its hash, then POST approve or reject. Returns the response of the decision. */
export async function decide(who, requestId, action = "approve", note = undefined) {
  const detail = (await who.browser.get(`${APPROVALS}/${requestId}`)).body.request;
  const body = action === "approve" ? { expectedPayloadHash: detail.payloadHash } : { note: note ?? "Not enough to release these copies" };
  return who.browser.post(`${APPROVALS}/${requestId}/${action}`, body);
}
