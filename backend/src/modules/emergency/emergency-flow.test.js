// The emergency department through the API (slice 14): arrivals (known, new, unknown), one open case per patient, the board,
// triage, taking and taking over, the note, medicines given, dispositions, hand-over, the freeze, and who may call what.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPatient } from "#test/opd-fixtures.js";
import { ownerExec } from "#test/helpers.js";
import { pharmacyWorld } from "#test/pharmacy-fixtures.js";
import { createTestContext, resetRateLimits } from "#test/helpers.js";
import { arrive, caseOf, E, edWorld, key, signNote, takeCase, triageCase } from "#test/emergency-fixtures.js";

let ctx;
let w;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await edWorld(ctx);
});
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

describe("arrival", () => {
  it("registers an unknown patient with a server-built name, the visit number and the CONS-EMERG charge, asking for no payment", async () => {
    const c = await arrive(w, { kind: "UNKNOWN", sex: "MALE", ageYears: 35 });
    expect(c).toMatchObject({ version: 0, state: "WAITING_FOR_TRIAGE", visitNo: expect.stringMatching(/^\d{10}$/) });
    expect(c.patient).toMatchObject({ fullName: "Unknown male, about 35", isUnknown: true, sex: "MALE", ageYears: 35 });
    const detail = await caseOf(w.desk.browser, c.encounterId);
    expect(detail.dues).toMatchObject({ duesPaise: w.consEmergPaise, status: "OUTSTANDING", payerKind: "CASH" });
    expect(detail.doctor).toBeNull();
  });

  it("registers a new patient, and an existing one; a second open case is refused with a link to the first", async () => {
    const fresh = await arrive(w, { kind: "NEW", fullName: "Meera Rawat", sex: "FEMALE", birth: { kind: "AGE", years: 29, months: 0, days: 0 }, mobile: null });
    expect(fresh.patient).toMatchObject({ fullName: "Meera Rawat", isUnknown: false });
    const known = await createPatient(ctx.prisma);
    const c = await arrive(w, { kind: "EXISTING", patientId: known.id });
    const again = await w.desk.browser.post(`${E}/cases`, { patient: { kind: "EXISTING", patientId: known.id }, arrivalMode: "AMBULANCE" }, key());
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "ed_case_open_exists", encounterId: c.encounterId });
  });

  it("replays the same key to the same case", async () => {
    const headers = key();
    const body = { patient: { kind: "UNKNOWN", sex: "FEMALE", ageYears: 0 }, arrivalMode: "POLICE" };
    const a = await w.desk.browser.post(`${E}/cases`, body, headers);
    const b = await w.desk.browser.post(`${E}/cases`, body, headers);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body.case.encounterId).toBe(a.body.case.encounterId);
    expect(a.body.case.patient.fullName).toBe("Unknown female, under 1 year");
  });
});

const caseOfDoctor = (c) => caseOf(w.doctor.browser, c.encounterId);

describe("triage and the board", () => {
  it("triages with vitals, sets the first triage time once, re-triages, and lists the case with its scale name", async () => {
    const c = await arrive(w);
    const vitals = { heightCm: null, weightKg: null, systolic: 88, diastolic: 56, pulse: 124, temperature: null, spo2: 91 };
    const t1 = await triageCase(w, c, "RED", { vitals, chiefComplaint: "Road accident, bleeding" });
    expect(t1).toMatchObject({ category: "RED", categoryName: "Immediate", state: "WAITING_FOR_DOCTOR", targetMinutes: 0, version: 1 });
    ctx.clock.advance(5 * 60_000); // a RED case waits for a doctor at once: any wait is over the target
    const waiting = await caseOf(w.nurse.browser, c.encounterId);
    expect(waiting).toMatchObject({ overdue: true, targetMinutes: 0 });
    expect(waiting.minutesSinceArrival).toBeGreaterThanOrEqual(4);
    expect(t1.lastVitalsId).toEqual(expect.any(String));
    const firstAt = t1.firstTriagedAt;
    const t2 = await triageCase(w, c, "YELLOW", { chiefComplaint: "Stable after fluids" });
    expect(t2.firstTriagedAt).toBe(firstAt);
    expect(t2.triage.map((t) => t.category)).toEqual(["RED", "YELLOW"]);
    expect(t2.triage[0]).toMatchObject({ scaleVersionNo: 1, triagedBy: { fullName: expect.any(String) } });
  });

  it("refuses a stale version with 409, and unknown keys, and sorts the board RED, YELLOW, GREEN, untriaged", async () => {
    const green = await arrive(w);
    const untriaged = await arrive(w);
    const red = await arrive(w);
    await triageCase(w, green, "GREEN");
    await triageCase(w, red, "RED");
    const stale = await w.nurse.browser.post(`${E}/cases/${red.encounterId}/triage`, { version: 0, category: "RED", chiefComplaint: "again", vitals: null }, key());
    expect(stale.status).toBe(409);
    const extra = await w.nurse.browser.post(`${E}/cases/${red.encounterId}/triage`, { version: 1, category: "RED", chiefComplaint: "again", vitals: null, price: 1 }, key());
    expect(extra.status).toBe(422);
    const board = await w.nurse.browser.post(`${E}/board`, {});
    expect(board.status).toBe(200);
    expect(board.body).toMatchObject({ refreshSeconds: 30 });
    const ids = board.body.cases.map((x) => x.encounterId);
    const rank = (id) => ids.indexOf(id);
    expect(rank(red.encounterId)).toBeLessThan(rank(green.encounterId));
    expect(rank(green.encounterId)).toBeLessThan(rank(untriaged.encounterId));
    const row = board.body.cases.find((x) => x.encounterId === untriaged.encounterId);
    expect(row).toMatchObject({ state: "WAITING_FOR_TRIAGE", category: null, overdue: false });
    expect(row).not.toHaveProperty("dues");
  });

  it("counts today's arrivals, open cases and dispositions", async () => {
    const res = await w.nurse.browser.get(`${E}/today`);
    expect(res.status).toBe(200);
    expect(res.body.arrivals).toBeGreaterThan(0);
    expect(res.body.open).toBeGreaterThan(0);
    expect(Object.keys(res.body.byDisposition).sort()).toEqual(["ADMIT", "DEATH", "HOME", "LAMA", "OPD", "REFERRED_OUT"]);
    const scale = await w.nurse.browser.get(`${E}/triage-scale`);
    expect(scale.body.scale.categories.map((c) => c.category)).toEqual(["RED", "YELLOW", "GREEN"]);
  });
});

describe("taking a case, the note, orders", () => {
  it("lets a doctor take a waiting case; the second doctor needs a reason to take over; the old doctor's note moves to the new one", async () => {
    const c = await arrive(w);
    await triageCase(w, c, "YELLOW");
    const taken = await takeCase(w.doctor.browser, c);
    expect(taken).toMatchObject({ state: "WITH_DOCTOR", youAreCurrentDoctor: true, doctor: { staffId: w.doctor.staffId }, version: 2 });
    expect(taken.doctorFirstSeenAt).toEqual(expect.any(String));
    const noReason = await w.doctor2.browser.post(`${E}/cases/${c.encounterId}/take`, { version: taken.version, reason: null }, {});
    expect(noReason.status).toBe(422);
    const same = await w.doctor.browser.post(`${E}/cases/${c.encounterId}/take`, { version: taken.version, reason: null }, {});
    expect(same.status).toBe(409);
    await signNote(w.doctor.browser, taken);
    const over = await takeCase(w.doctor2.browser, taken, "Shift change");
    expect(over).toMatchObject({ state: "WITH_DOCTOR", doctor: { staffId: w.doctor2.staffId }, youAreCurrentDoctor: true, noteSigned: true });
    expect(over.doctorFirstSeenAt).toBe(taken.doctorFirstSeenAt);
    expect((await caseOf(w.doctor.browser, c.encounterId)).youAreCurrentDoctor).toBe(false);
    const assignments = await ctx.prisma.$queryRaw`SELECT count(*)::int AS n FROM ed_doctor_assignment a JOIN ed_case x ON x.id = a.ed_case_id WHERE x.encounter_id = ${c.encounterId}::uuid`;
    expect(assignments[0].n).toBe(2);
  });

  it("refuses a disposition before a doctor has the case, and without a signed note", async () => {
    const c = await arrive(w);
    const early = await w.doctor.browser.post(`${E}/cases/${c.encounterId}/disposition`, { kind: "HOME", version: 0, reason: "Settled" }, key());
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("ed_not_taken");
    const taken = await takeCase(w.doctor.browser, c);
    const unsigned = await w.doctor.browser.post(`${E}/cases/${c.encounterId}/disposition`, { kind: "HOME", version: taken.version, reason: "Settled" }, key());
    expect(unsigned.status).toBe(409);
    expect(unsigned.body.code).toBe("ed_note_not_signed");
  });
});

/** A case taken by the first doctor with a signed note. */
async function withNote(patient) {
  const c = await arrive(w, patient);
  await triageCase(w, c, "YELLOW");
  const taken = await takeCase(w.doctor.browser, c);
  await signNote(w.doctor.browser, taken);
  return caseOfDoctor(c);
}

const post = (browser, c, path, body, headers = key()) => browser.post(`${E}/cases/${c.encounterId}/${path}`, body, headers);

/** The doctor signs a prescription of one drug for the case: its prescription line id. */
async function prescribe(pw, c, doctor = w.doctor) {
  const res = await doctor.browser.post(`/api/v1/opd/visits/${c.encounterId}/prescriptions`, { lines: [{ itemId: pw.item["AMLO-5"], dose: 1, doseUnit: "TABLET", route: "ORAL", frequency: "BD", durationDays: 5 }] }, key());
  if (res.status !== 201) throw new Error(`prescribe -> ${res.status} ${JSON.stringify(res.body)}`);
  const rows = await ownerExec("SELECT l.id::text AS id FROM prescription_line l WHERE l.prescription_id = $1", [res.body.prescription.id]);
  return rows.rows[0].id;
}

describe("medicines given", () => {
  it("charts a signed line as given and not given, refuses another case's line, and keeps the version", async () => {
    const pw = await pharmacyWorld(ctx);
    const c = await withNote();
    const lineId = await prescribe(pw, c);
    const given = await post(w.nurse.browser, c, "medication", { outcome: "GIVEN", prescriptionLineId: lineId, givenAt: null, doseGiven: "5 mg", route: "ORAL" });
    expect(given.status).toBe(201);
    expect(given.body.case.version).toBe(c.version);
    const notGiven = await post(w.nurse.browser, c, "medication", { outcome: "NOT_GIVEN", prescriptionLineId: lineId, givenAt: null, notGivenReason: "Patient vomiting" });
    expect(notGiven.status).toBe(201);
    expect(notGiven.body.case.medication.entries.map((e) => e.outcome)).toEqual(["GIVEN", "NOT_GIVEN"]);
    expect(notGiven.body.case.medication.lines).toHaveLength(1);
    const other = await withNote();
    const wrong = await post(w.nurse.browser, other, "medication", { outcome: "GIVEN", prescriptionLineId: lineId, givenAt: null, doseGiven: "5 mg", route: "ORAL" });
    expect(wrong.status).toBe(409);
    expect(wrong.body.code).toBe("ed_line_not_signed");
    const future = await post(w.nurse.browser, c, "medication", { outcome: "GIVEN", prescriptionLineId: lineId, givenAt: new Date(ctx.clock.now().getTime() + 3_600_000).toISOString(), doseGiven: "5 mg", route: "ORAL" });
    expect(future.status).toBe(422);
  });
});

describe("dispositions and hand-over", () => {
  it("takes a hand-over time in the minute of the arrival and of the disposition (the screens record whole minutes, the server stamps seconds)", async () => {
    const c = await withNote();
    const res = await post(w.doctor.browser, c, "disposition", { kind: "HOME", version: c.version, reason: "Settled, advice given" });
    expect(res.status).toBe(201);
    const caseRow = (await ownerExec("SELECT arrived_at, date_trunc('minute', arrived_at) = arrived_at AS on_minute FROM ed_case WHERE encounter_id = $1::uuid", [c.encounterId])).rows[0];
    expect(caseRow.on_minute).toBe(true); // the arrival is stamped on the minute
    const minuteOfDisposition = new Date(Math.floor(Date.parse(res.body.case.disposition.disposedAt) / 60_000) * 60_000).toISOString();
    const done = await post(w.nurse.browser, c, "handover", { version: res.body.case.version, departedAt: minuteOfDisposition, note: null, lamaFormSigned: false });
    expect(done.status).toBe(201);
    const c2 = await withNote();
    const res2 = await post(w.doctor.browser, c2, "disposition", { kind: "HOME", version: c2.version, reason: "Settled, advice given" });
    const earlier = new Date(Math.floor(Date.parse(res2.body.case.disposition.disposedAt) / 60_000) * 60_000 - 60_000).toISOString();
    const before = await post(w.nurse.browser, c2, "handover", { version: res2.body.case.version, departedAt: earlier, note: null, lamaFormSigned: false });
    expect(before.status).toBe(422); // a minute before the disposition is still refused
  });

  it("sends a case home with the dues kept (never typed), then hands it over; the case is then frozen", async () => {
    const c = await withNote();
    const typed = await post(w.doctor.browser, c, "disposition", { kind: "HOME", version: c.version, reason: "Settled", duesPaise: 0 });
    expect(typed.status).toBe(422);
    const res = await post(w.doctor.browser, c, "disposition", { kind: "HOME", version: c.version, reason: "Settled, advice given" });
    expect(res.status).toBe(201);
    expect(res.body.case).toMatchObject({ state: "DISPOSED", disposition: { kind: "HOME", duesPaise: w.consEmergPaise, duesStatus: "OUTSTANDING" } });
    const twice = await post(w.doctor.browser, c, "disposition", { kind: "HOME", version: res.body.case.version, reason: "Settled again" });
    expect(twice.body.code).toBe("ed_disposition_exists");
    const early = await post(w.nurse.browser, c, "handover", { version: 0, departedAt: null, note: null, lamaFormSigned: false });
    expect(early.status).toBe(409);
    const done = await post(w.nurse.browser, c, "handover", { version: res.body.case.version, departedAt: null, note: "Left with family", lamaFormSigned: false });
    expect(done.status).toBe(201);
    expect(done.body.case).toMatchObject({ state: "HANDED_OVER", handover: { note: "Left with family" } });
    const closed = await post(w.nurse.browser, c, "medication", { outcome: "NOT_GIVEN", prescriptionLineId: randomUUID(), givenAt: null, notGivenReason: "none" });
    expect(closed.status).toBe(409);
    expect(closed.body.code).toBe("ed_case_closed");
    const retriage = await post(w.nurse.browser, c, "triage", { version: done.body.case.version, category: "GREEN", chiefComplaint: "again", vitals: null });
    expect(retriage.body.code).toBe("ed_case_closed");
    const orders = await w.doctor.browser.post(`/api/v1/opd/visits/${c.encounterId}/orders`, { items: [] }, key());
    expect(orders.status).toBeGreaterThanOrEqual(400);
  });

  it("admits through the inpatient request (source Emergency), refers to OPD, and records LAMA, death and referral out", async () => {
    const admit = await withNote();
    const a = await post(w.doctor.browser, admit, "disposition", {
      kind: "ADMIT",
      version: admit.version,
      reason: "Needs monitoring",
      admission: { departmentId: w.o.department.id, consultantStaffId: w.o.doctor.staffId, wardType: "ICU", urgency: "URGENT", diagnosisCode: null, diagnosisText: "Chest pain, rule out MI", note: null },
    });
    expect(a.status).toBe(201);
    expect(a.body.case.disposition.admissionRequestId).toEqual(expect.any(String));
    const desk = await ownerExec("SELECT source_encounter_id::text AS e FROM admission_request WHERE id = $1", [a.body.case.disposition.admissionRequestId]);
    expect(desk.rows[0].e).toBe(admit.encounterId);

    const opd = await withNote();
    const sameDept = await post(w.doctor.browser, opd, "disposition", { kind: "OPD", version: opd.version, reason: "Review in OPD", referral: { departmentId: w.department.id, doctorStaffId: null } });
    expect(sameDept.status).toBe(422);
    const r = await post(w.doctor.browser, opd, "disposition", { kind: "OPD", version: opd.version, reason: "Review in OPD", referral: { departmentId: w.o.department.id, doctorStaffId: null } });
    expect(r.status).toBe(201);
    expect(r.body.case.disposition.opdReferralId).toEqual(expect.any(String));

    const lama = await withNote();
    const badWitness = await post(w.doctor.browser, lama, "disposition", { kind: "LAMA", version: lama.version, reason: "Wishes to leave", signedByName: "Ravi Negi", signedByRelation: "FATHER", witnessStaffId: randomUUID() });
    expect(badWitness.status).toBe(422);
    const l = await post(w.doctor.browser, lama, "disposition", { kind: "LAMA", version: lama.version, reason: "Wishes to leave", signedByName: "Ravi Negi", signedByRelation: "FATHER", witnessStaffId: w.nurse.user ? (await ownerExec("SELECT staff_id::text AS s FROM app_user WHERE id = $1", [w.nurse.user.id])).rows[0].s : w.o.doctor.staffId });
    expect(l.status).toBe(201);
    expect(l.body.case.disposition.lama).toMatchObject({ signedByName: "Ravi Negi", signedByRelation: "FATHER" });
    const noForm = await post(w.nurse.browser, lama, "handover", { version: l.body.case.version, departedAt: null, note: null, lamaFormSigned: false });
    expect(noForm.status).toBe(422);
    const form = await post(w.nurse.browser, lama, "handover", { version: l.body.case.version, departedAt: null, note: null, lamaFormSigned: true });
    expect(form.status).toBe(201);

    const death = await withNote();
    const future = await post(w.doctor.browser, death, "disposition", { kind: "DEATH", version: death.version, reason: "Arrest", deathAt: new Date(ctx.clock.now().getTime() + 3_600_000).toISOString(), deathCause: "Cardiac arrest", broughtDead: false });
    expect(future.status).toBe(422);
    const d = await post(w.doctor.browser, death, "disposition", { kind: "DEATH", version: death.version, reason: "Arrest", deathAt: new Date(Date.now() - 60_000).toISOString(), deathCause: "Cardiac arrest", broughtDead: true }); // a minute before arrival: only a patient brought dead may
    expect(d.status).toBe(201);
    expect(d.body.case.disposition.death).toMatchObject({ deathCause: "Cardiac arrest", broughtDead: true });

    const out = await withNote();
    const o2 = await post(w.doctor.browser, out, "disposition", { kind: "REFERRED_OUT", version: out.version, reason: "Needs a trauma centre", referredTo: "Government Medical College", transport: "HOSPITAL_AMBULANCE" });
    expect(o2.status).toBe(201);
    expect(o2.body.case.disposition.referredOut).toEqual({ referredTo: "Government Medical College", transport: "HOSPITAL_AMBULANCE" });
  });

  it("lets only the case's current doctor dispose of it", async () => {
    const c = await withNote();
    const res = await post(w.doctor2.browser, c, "disposition", { kind: "HOME", version: c.version, reason: "Settled" });
    expect(res.status).toBe(403);
  });
});

describe("who may call what", () => {
  it("answers 403 to roles without the permission, and 404 for a case outside a unit-scoped grant", async () => {
    const c = await arrive(w);
    const cashier = w.cashier.browser;
    expect((await cashier.post(`${E}/board`, {})).status).toBe(403);
    expect((await w.desk.browser.post(`${E}/cases/${c.encounterId}/triage`, { version: 0, category: "RED", chiefComplaint: "abc", vitals: null }, key())).status).toBe(403);
    expect((await w.nurse.browser.post(`${E}/cases/${c.encounterId}/take`, { version: 0, reason: null }, {})).status).toBe(403);
    expect((await w.nurse.browser.get(`${E}/cases/${randomUUID()}`)).status).toBe(404);
    const { createUnit, loginAs } = await import("#test/helpers.js");
    const other = await createUnit(ctx.prisma, { kind: "WARD" });
    const stranger = await loginAs(ctx, { roles: ["emergency_nurse"], unitId: other.id });
    expect((await stranger.browser.get(`${E}/cases/${c.encounterId}`)).status).toBe(404);
    const board = await stranger.browser.post(`${E}/board`, {});
    expect(board.body.cases).toEqual([]);
  });
});

describe("idempotency and races", () => {
  it("answers 422 when a key is reused for another arrival, and replays a triage, a medication and a disposition key to the same result", async () => {
    const headers = key();
    const body = { patient: { kind: "UNKNOWN", sex: "MALE", ageYears: 40 }, arrivalMode: "WALK_IN" };
    expect((await w.desk.browser.post(`${E}/cases`, body, headers)).status).toBe(201);
    const reused = await w.desk.browser.post(`${E}/cases`, { ...body, arrivalMode: "POLICE" }, headers);
    expect(reused.status).toBe(422);
    expect(reused.body.code).toBe("idempotency_key_reused");

    const c = await arrive(w);
    const tkey = key();
    const tbody = { version: 0, category: "GREEN", chiefComplaint: "Sprained ankle", vitals: null };
    const a = await post(w.nurse.browser, c, "triage", tbody, tkey);
    const b = await post(w.nurse.browser, c, "triage", tbody, tkey);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.headers["idempotent-replayed"]).toBe("true");
    expect(b.body.case.triage).toHaveLength(1);

    const n = await withNote();
    const dkey = key();
    const dbody = { kind: "HOME", version: n.version, reason: "Settled, advice given" };
    const d1 = await post(w.doctor.browser, n, "disposition", dbody, dkey);
    const d2 = await post(w.doctor.browser, n, "disposition", dbody, dkey);
    expect([d1.status, d2.status]).toEqual([201, 201]);
    expect(d2.body.case.disposition.disposedAt).toBe(d1.body.case.disposition.disposedAt);
  });

  it("lets exactly one of two simultaneous arrivals of one patient open a case, and one of two takes win", async () => {
    const known = await createPatient(ctx.prisma);
    const results = await Promise.all([0, 1].map(() => w.desk.browser.post(`${E}/cases`, { patient: { kind: "EXISTING", patientId: known.id }, arrivalMode: "WALK_IN" }, key())));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409).body.code).toBe("ed_case_open_exists");

    const c = await arrive(w);
    const takes = await Promise.all([w.doctor.browser, w.doctor2.browser].map((br) => br.post(`${E}/cases/${c.encounterId}/take`, { version: 0, reason: "I will take it" }, {})));
    expect(takes.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});
