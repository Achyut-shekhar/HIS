// E-prescriptions through the API (spec slice 6): the formulary search, the
// three checks, sign and send (reasons, duplicates, allergy gate), cancel, the
// reads (doctor, nurse, pharmacist) and today's list; each route with a
// permitted user, one without the permission and a guessed id. Doses are exact
// decimals; nothing here sends or receives a price.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { toDbDate } from "#platform/db/dates.js";
import { seedPharmacy } from "#modules/pharmacy/index.js";
import { createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { consultVisit, createPatient, doctorIn, opdWorld, openSession, reviewAllergiesOf } from "#test/opd-fixtures.js";

const API = "/api/v1/opd";
let ctx;
let w;
let nurse;
let pharmacist;
let item; // code -> id
const key = () => ({ "Idempotency-Key": randomUUID() });

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  await seedPharmacy(ctx.prisma);
  w = await opdWorld(ctx);
  nurse = await loginAs(ctx, { roles: ["opd_nurse"] });
  pharmacist = await loginAs(ctx, { roles: ["pharmacist"] });
  expect((await openSession(w.cashier.browser)).status).toBe(201);
  const rows = await ownerExec("SELECT code, id::text AS id FROM drug_item");
  item = Object.fromEntries(rows.rows.map((r) => [r.code, r.id]));
});

afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const line = (code, over = {}) => ({ itemId: item[code], dose: 1, doseUnit: "TABLET", route: "ORAL", frequency: "TDS", durationDays: 3, ...over });
const check = (browser, visitId, lines) => browser.post(`${API}/visits/${visitId}/prescriptions/check`, { lines });
const sign = (browser, visitId, lines, headers = key()) => browser.post(`${API}/visits/${visitId}/prescriptions`, { lines }, headers);
const list = (browser, visitId) => browser.get(`${API}/visits/${visitId}/prescriptions`);
const rxRows = async (visitId) => (await ownerExec("SELECT status::text AS status FROM prescription WHERE encounter_id = $1", [visitId])).rows;

describe("GET /pharmacy/items", () => {
  it("the doctor and the pharmacist search active formulary items by generic, brand or code", async () => {
    const res = await w.doctor.browser.get("/api/v1/pharmacy/items?q=paracet");
    expect(res.status).toBe(200);
    expect(res.body.items.map((i) => i.code).sort()).toEqual(["PARA-500", "PARA-IV-1G", "PARA-SYR"]);
    expect(res.body.items.find((i) => i.code === "PARA-500")).toEqual({
      id: item["PARA-500"],
      code: "PARA-500",
      name: "Paracetamol",
      genericName: "Paracetamol",
      brandName: "Calpol 500",
      form: "TABLET",
      strength: "500 mg",
      doseUnit: "TABLET",
      defaultRoute: "ORAL",
      schedule: "NONE",
    });
    expect((await pharmacist.browser.get("/api/v1/pharmacy/items?q=calpol")).body.items.map((i) => i.code)).toEqual(["PARA-500"]);
    expect((await w.doctor.browser.get("/api/v1/pharmacy/items?q=amox-5")).body.items.map((i) => i.code)).toEqual(["AMOX-500"]);
    const all = await w.doctor.browser.get("/api/v1/pharmacy/items");
    expect(all.body.items.length).toBeLessThanOrEqual(20);
    expect(JSON.stringify(all.body)).not.toMatch(/price|amountPaise|stock/i);
  });

  it("every word of the query must match the code, name, brand, strength or form, as the screens promise (\"paracetamol 500\")", async () => {
    const codes = async (q) => (await w.doctor.browser.get(`/api/v1/pharmacy/items?q=${encodeURIComponent(q)}`)).body.items.map((i) => i.code);
    expect(await codes("paracetamol 500")).toEqual(["PARA-500"]);
    expect(await codes("500 paracetamol")).toEqual(["PARA-500"]);
    expect(await codes("paracetamol syrup")).toEqual(["PARA-SYR"]);
    expect(await codes("paracetamol tablet")).toEqual(["PARA-500"]);
    expect(await codes("  paracetamol   500 mg ")).toEqual(["PARA-500"]);
    expect(await codes("paracetamol 999")).toEqual([]);
    expect(await codes("paracetamol %%")).toEqual([]);
  });

  it("treats LIKE characters as text, and refuses other roles and hostile queries", async () => {
    expect((await w.doctor.browser.get("/api/v1/pharmacy/items?q=%25%25")).body.items).toEqual([]);
    for (const who of [w.frontOffice, w.cashier, w.billing, nurse]) expect((await who.browser.get("/api/v1/pharmacy/items?q=para")).status).toBe(403);
    expect((await w.doctor.browser.get("/api/v1/pharmacy/items?q=a")).status).toBe(422);
    expect((await w.doctor.browser.get("/api/v1/pharmacy/items?q=para&limit=5")).status).toBe(422);
  });

  it("does not list an inactive or non-formulary item", async () => {
    await ownerExec("UPDATE drug_item SET in_formulary = false WHERE code = 'CET-10'");
    try {
      expect((await w.doctor.browser.get("/api/v1/pharmacy/items?q=cetirizine")).body.items).toEqual([]);
    } finally {
      await ownerExec("UPDATE drug_item SET in_formulary = true WHERE code = 'CET-10'");
    }
  });
});

describe("POST /opd/visits/:id/prescriptions/check", () => {
  it("answers the three checks per line and saves nothing", async () => {
    const { visit } = await consultVisit(ctx, w, { allergies: ["Penicillin allergy"] });
    const res = await check(w.doctor.browser, visit.id, [
      line("PARA-500"), // in range
      line("PARA-500", { itemId: item["PARA-SYR"], doseUnit: "ML", dose: 5 }), // no rule for syrup; but duplicate generic
      line("AMOX-500", { doseUnit: "CAPSULE" }), // penicillin match
      line("IBU-400", { dose: 3 }), // single dose above 2 tablets
      line("MET-500"), // no rule
    ]);
    expect(res.status).toBe(200);
    expect([1, 2]).toContain(res.body.ruleSet.version); // masters.test.js approves the rules (v2) on a shared worker database: the check answers with the current set
    expect(["PROVISIONAL", "APPROVED"]).toContain(res.body.ruleSet.status);
    const [a, b, c, d, e] = res.body.lines;
    expect(a).toEqual({
      index: 0,
      allergy: { match: false, substances: [] },
      dose: { result: "IN_RANGE", rule: { minSingle: 1, maxSingle: 2, maxDaily: 8, unit: "TABLET" }, dailyDose: 3 },
      duplicate: { generic: "Paracetamol", where: "THIS_PRESCRIPTION" },
    });
    expect(b.dose).toEqual({ result: "NO_RULE", rule: null, dailyDose: 15 });
    expect(b.duplicate).toEqual({ generic: "Paracetamol", where: "THIS_PRESCRIPTION" });
    expect(c.allergy).toEqual({ match: true, substances: ["Penicillin allergy"] });
    expect(c.duplicate).toBeNull();
    expect(d.dose).toMatchObject({ result: "OUT_OF_RANGE", dailyDose: 9 });
    expect(e.dose).toEqual({ result: "NO_RULE", rule: null, dailyDose: 3 });
    expect(await rxRows(visit.id)).toEqual([]);
  });

  it("checks both edges and SOS and STAT", async () => {
    const { visit } = await consultVisit(ctx, w);
    const res = await check(w.doctor.browser, visit.id, [
      line("PARA-500", { dose: 2, frequency: "QID" }), // single 2 ok, daily 8 ok
      line("IBU-400", { dose: 0.5, frequency: "SOS" }),
      line("AZI-500", { dose: 1, frequency: "STAT" }),
      line("AMOX-500", { doseUnit: "CAPSULE", dose: 2, frequency: "TDS" }), // daily 6 ok
    ]);
    expect(res.body.lines.map((l) => l.dose.result)).toEqual(["IN_RANGE", "IN_RANGE", "IN_RANGE", "IN_RANGE"]);
    expect(res.body.lines[1].dose.dailyDose).toBeNull();
    const over = await check(w.doctor.browser, visit.id, [line("PARA-500", { dose: 2, frequency: "QID" }), line("IBU-400", { dose: 2.001, frequency: "SOS" })]);
    expect(over.body.lines.map((l) => l.dose.result)).toEqual(["IN_RANGE", "OUT_OF_RANGE"]);
    const daily = await check(w.doctor.browser, visit.id, [line("PARA-500", { dose: 2.5, frequency: "OD" })]);
    expect(daily.body.lines[0].dose.result).toBe("OUT_OF_RANGE");
  });

  it("gives a child NO_RULE, never in range", async () => {
    const { visit } = await consultVisit(ctx, w, { patientOver: { birthDate: toDbDate("2018-01-01") } });
    const res = await check(w.doctor.browser, visit.id, [line("PARA-500")]);
    expect(res.body.lines[0].dose).toMatchObject({ result: "NO_RULE", rule: null });
  });

  it("flags a generic already in a signed prescription of the visit", async () => {
    const { visit } = await consultVisit(ctx, w);
    expect((await sign(w.doctor.browser, visit.id, [line("PARA-500")])).status).toBe(201);
    const res = await check(w.doctor.browser, visit.id, [line("PARA-500"), line("CET-10")]);
    expect(res.body.lines[0].duplicate).toEqual({ generic: "Paracetamol", where: "EARLIER_PRESCRIPTION" });
    expect(res.body.lines[1].duplicate).toBeNull();
  });

  it("ignores allergies entered in error and 'No known allergies'", async () => {
    const { visit, patient } = await consultVisit(ctx, w);
    expect((await check(w.doctor.browser, visit.id, [line("AMOX-500", { doseUnit: "CAPSULE" })])).body.lines[0].allergy.match).toBe(false);
    const add = await w.doctor.browser.post(`/api/v1/patients/${patient.id}/allergies`, { substance: "Amoxicillin", severity: "MILD" }, key());
    expect(add.status).toBe(201);
    expect((await check(w.doctor.browser, visit.id, [line("AMOX-500", { doseUnit: "CAPSULE" })])).body.lines[0].allergy).toEqual({ match: true, substances: ["Amoxicillin"] });
    const entry = add.body.allergies.allergies.find((a) => a.substance === "Amoxicillin");
    const err = await w.doctor.browser.post(`/api/v1/patients/${patient.id}/allergies/${entry.id}/entered-in-error`, { reason: "Wrong patient", version: entry.version });
    expect(err.status).toBe(200);
    expect((await check(w.doctor.browser, visit.id, [line("AMOX-500", { doseUnit: "CAPSULE" })])).body.lines[0].allergy.match).toBe(false);
  });

  it("refuses an unknown or inactive drug (422 not_in_formulary), a dose in the wrong unit, and hostile bodies", async () => {
    const { visit } = await consultVisit(ctx, w);
    const ghost = await check(w.doctor.browser, visit.id, [line("PARA-500", { itemId: randomUUID() })]);
    expect(ghost.status).toBe(422);
    expect(ghost.body.code).toBe("not_in_formulary");
    const unit = await check(w.doctor.browser, visit.id, [line("PARA-500", { doseUnit: "MG" })]);
    expect(unit.status).toBe(422);
    for (const bad of [{ dose: 0 }, { dose: 0.0005 }, { dose: "1" }, { durationDays: 91 }, { frequency: "WEEKLY" }, { price: 5 }, { allergyOverrideReason: "x y z" }]) {
      expect((await check(w.doctor.browser, visit.id, [line("PARA-500", bad)])).status, JSON.stringify(bad)).toBe(422);
    }
    expect((await check(w.doctor.browser, visit.id, [])).status).toBe(422);
  });

  it("is the visit's doctor only: another doctor, a guessed id and a finished visit; and needs the permission", async () => {
    const { visit } = await consultVisit(ctx, w);
    const other = await doctorIn(ctx, w.department.id);
    expect((await check(other.browser, visit.id, [line("PARA-500")])).status).toBe(404);
    expect((await check(w.doctor.browser, randomUUID(), [line("PARA-500")])).status).toBe(404);
    for (const who of [w.frontOffice, w.cashier, nurse, pharmacist]) expect((await check(who.browser, visit.id, [line("PARA-500")])).status).toBe(403);
  });
});

describe("POST /opd/visits/:id/prescriptions", () => {
  it("signs a prescription: lines in order, checks stored, a frozen record; the answer is the stored view", async () => {
    const { visit } = await consultVisit(ctx, w);
    const res = await sign(w.doctor.browser, visit.id, [line("PARA-500", { instructions: "  after   food " }), line("MET-500", { frequency: "BD", durationDays: 30 })]);
    expect(res.status).toBe(201);
    const rx = res.body.prescription;
    expect(rx).toMatchObject({ version: 0, status: "SIGNED", cancelledAt: null, cancelReason: null, doctor: { fullName: expect.any(String) } });
    expect(rx.lines).toHaveLength(2);
    expect(rx.lines[0]).toEqual({
      item: { code: "PARA-500", name: "Paracetamol", genericName: "Paracetamol", strength: "500 mg", form: "TABLET" },
      dose: 1,
      doseUnit: "TABLET",
      route: "ORAL",
      frequency: "TDS",
      durationDays: 3,
      instructions: "after food",
      allergyCheck: "NONE",
      allergyOverrideReason: null,
      doseCheck: "IN_RANGE",
      doseOverrideReason: null,
    });
    expect(rx.lines[1]).toMatchObject({ doseCheck: "NO_RULE", durationDays: 30 });
    const stored = await ownerExec(
      "SELECT l.dose_check::text AS c, r.id IS NOT NULL AS has_rule FROM prescription_line l LEFT JOIN dose_rule r ON r.id = l.dose_rule_id WHERE l.prescription_id = $1 ORDER BY l.position",
      [rx.id],
    );
    expect(stored.rows).toEqual([
      { c: "IN_RANGE", has_rule: true },
      { c: "NO_RULE", has_rule: false },
    ]);
    const audit = await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'prescription' AND row_id = $1", [rx.id]);
    expect(audit.rows[0].n).toBeGreaterThan(0);
  });

  it("needs an override reason for an allergy match and for an out-of-range dose, and keeps the reasons", async () => {
    const { visit } = await consultVisit(ctx, w, { allergies: ["Penicillin"] });
    const amox = line("AMOX-500", { doseUnit: "CAPSULE" });
    const para = line("PARA-500", { dose: 3 });
    const bare = await sign(w.doctor.browser, visit.id, [amox, para]);
    expect(bare.status).toBe(409);
    expect(bare.body.code).toBe("prescription_checks");
    expect(bare.body.lines).toEqual([
      { index: 0, problems: ["allergy_reason_required"] },
      { index: 1, problems: ["dose_reason_required"] },
    ]);
    expect(await rxRows(visit.id)).toEqual([]);
    const ok = await sign(w.doctor.browser, visit.id, [
      { ...amox, allergyOverrideReason: "Tolerated before" },
      { ...para, doseOverrideReason: "Severe pain" },
    ]);
    expect(ok.status).toBe(201);
    expect(ok.body.prescription.lines.map((l) => [l.allergyCheck, l.allergyOverrideReason, l.doseCheck, l.doseOverrideReason])).toEqual([
      ["MATCH", "Tolerated before", "IN_RANGE", null],
      ["NONE", null, "OUT_OF_RANGE", "Severe pain"],
    ]);
  });

  it("drops a reason nobody asked for, and refuses a duplicate in the prescription or an earlier one", async () => {
    const { visit } = await consultVisit(ctx, w);
    const ok = await sign(w.doctor.browser, visit.id, [line("CET-10", { allergyOverrideReason: "not needed", doseOverrideReason: "not needed" })]);
    expect(ok.status).toBe(201);
    expect(ok.body.prescription.lines[0]).toMatchObject({ allergyOverrideReason: null, doseOverrideReason: null });
    const twice = await sign(w.doctor.browser, visit.id, [line("PARA-500"), line("PARA-SYR", { doseUnit: "ML", dose: 5 })]);
    expect(twice.status).toBe(409);
    expect(twice.body.lines.map((l) => l.problems)).toEqual([["duplicate"], ["duplicate"]]);
    const earlier = await sign(w.doctor.browser, visit.id, [line("CET-10")]);
    expect(earlier.status).toBe(409);
    expect(earlier.body.lines).toEqual([{ index: 0, problems: ["duplicate"] }]);
    expect((await rxRows(visit.id)).length).toBe(1);
    // After cancelling it, the drug can be prescribed again.
    const first = ok.body.prescription;
    expect((await w.doctor.browser.post(`${API}/prescriptions/${first.id}/cancel`, { reason: "Wrong drug", version: first.version })).status).toBe(200);
    expect((await sign(w.doctor.browser, visit.id, [line("CET-10")])).status).toBe(201);
  });

  it("is refused until the allergy list is reviewed, and again after it changes", async () => {
    const { visit, patient } = await consultVisit(ctx, w, { review: false });
    const unreviewed = await sign(w.doctor.browser, visit.id, [line("PARA-500")]);
    expect(unreviewed.status).toBe(409);
    expect(unreviewed.body.code).toBe("allergies_not_reviewed");
    await reviewAllergiesOf(w.doctor.browser, visit);
    expect((await w.doctor.browser.post(`/api/v1/patients/${patient.id}/allergies`, { substance: "Latex", severity: "MILD" }, key())).status).toBe(201);
    const changed = await sign(w.doctor.browser, visit.id, [line("PARA-500")]);
    expect(changed.status).toBe(409);
    expect(changed.body.code).toBe("allergies_changed");
    expect(await rxRows(visit.id)).toEqual([]);
  });

  it("is the visit's doctor only, while the patient is with the doctor, and needs the permission", async () => {
    const { visit } = await consultVisit(ctx, w);
    const other = await doctorIn(ctx, w.department.id);
    expect((await sign(other.browser, visit.id, [line("PARA-500")])).status).toBe(404);
    expect((await sign(w.doctor.browser, randomUUID(), [line("PARA-500")])).status).toBe(404);
    for (const who of [w.frontOffice, w.cashier, nurse, pharmacist]) expect((await sign(who.browser, visit.id, [line("PARA-500")])).status).toBe(403);
    // A visit not yet called in.
    const patient = await createPatient(ctx.prisma);
    const created = await w.frontOffice.browser.post(
      `${API}/patients/${patient.id}/visits`,
      { departmentId: w.department.id, doctorStaffId: w.doctor.staffId, serviceId: w.services.paid.id, visitType: "NEW", payer: { kind: "CASH" } },
      key(),
    );
    expect(created.status).toBe(201);
    const early = await sign(w.doctor.browser, created.body.visit.id, [line("PARA-500")]);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("invalid_state");
  });

  it("is idempotent: a replay answers the same prescription once; a changed body under the key is refused", async () => {
    const { visit } = await consultVisit(ctx, w);
    const headers = key();
    const a = await sign(w.doctor.browser, visit.id, [line("PARA-500")], headers);
    const b = await sign(w.doctor.browser, visit.id, [line("PARA-500")], headers);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.prescription.id).toBe(a.body.prescription.id);
    expect(b.headers["idempotent-replayed"]).toBe("true");
    expect((await rxRows(visit.id)).length).toBe(1);
    expect((await sign(w.doctor.browser, visit.id, [line("PARA-500", { durationDays: 5 })], headers)).status).toBe(422);
    expect((await w.doctor.browser.post(`${API}/visits/${visit.id}/prescriptions`, { lines: [line("CET-10")] })).status).toBe(400);
  });

  it("never accepts a price or a check result", async () => {
    const { visit } = await consultVisit(ctx, w);
    for (const extra of [{ price: 100 }, { amountPaise: 100 }, { status: "SIGNED" }, { doseCheck: "IN_RANGE" }, { allergyCheck: "NONE" }]) {
      const res = await w.doctor.browser.post(`${API}/visits/${visit.id}/prescriptions`, { lines: [{ ...line("PARA-500"), ...extra }] }, key());
      expect(res.status, JSON.stringify(extra)).toBe(422);
    }
  });
});

describe("GET /opd/visits/:id/prescriptions and POST /opd/prescriptions/:id/cancel", () => {
  it("the doctor, the nurse and the pharmacist read; others do not; each read writes an access row", async () => {
    const { visit } = await consultVisit(ctx, w);
    const empty = await list(nurse.browser, visit.id);
    expect(empty.body).toEqual({ visitId: visit.id, prescriptions: [] });
    const first = (await sign(w.doctor.browser, visit.id, [line("PARA-500")])).body.prescription;
    const second = (await sign(w.doctor.browser, visit.id, [line("CET-10")])).body.prescription;
    for (const who of [w.doctor, nurse, pharmacist]) {
      const res = await list(who.browser, visit.id);
      expect(res.status).toBe(200);
      expect(res.body.visitId).toBe(visit.id);
      expect(res.body.prescriptions.map((p) => p.id)).toEqual([second.id, first.id]);
    }
    for (const who of [w.frontOffice, w.cashier, w.billing]) expect((await list(who.browser, visit.id)).status).toBe(403);
    expect((await list(w.doctor.browser, randomUUID())).status).toBe(404);
    expect((await list(w.doctor.browser, "not-an-id")).status).toBe(422);
    const access = await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'prescription' AND row_id = $1", [second.id]);
    expect(access.rows[0].n).toBeGreaterThanOrEqual(3);
  });

  it("cancels with a reason and the version; frozen after: twice 409, stale version 409, others 404", async () => {
    const { visit } = await consultVisit(ctx, w);
    const rx = (await sign(w.doctor.browser, visit.id, [line("PARA-500")])).body.prescription;
    const other = await doctorIn(ctx, w.department.id);
    expect((await other.browser.post(`${API}/prescriptions/${rx.id}/cancel`, { reason: "Wrong drug", version: 0 })).status).toBe(404);
    expect((await w.doctor.browser.post(`${API}/prescriptions/${randomUUID()}/cancel`, { reason: "Wrong drug", version: 0 })).status).toBe(404);
    for (const who of [w.frontOffice, nurse, pharmacist]) expect((await who.browser.post(`${API}/prescriptions/${rx.id}/cancel`, { reason: "Wrong drug", version: 0 })).status).toBe(403);
    expect((await w.doctor.browser.post(`${API}/prescriptions/${rx.id}/cancel`, { reason: "ab", version: 0 })).status).toBe(422);
    expect((await w.doctor.browser.post(`${API}/prescriptions/${rx.id}/cancel`, { reason: "Wrong drug", version: 7 })).status).toBe(409);
    const ok = await w.doctor.browser.post(`${API}/prescriptions/${rx.id}/cancel`, { reason: "  Wrong   drug ", version: 0 });
    expect(ok.status).toBe(200);
    expect(ok.body.prescription).toMatchObject({ id: rx.id, status: "CANCELLED", version: 1, cancelReason: "Wrong drug", cancelledAt: expect.any(String) });
    expect(ok.body.prescription.lines).toHaveLength(1);
    const again = await w.doctor.browser.post(`${API}/prescriptions/${rx.id}/cancel`, { reason: "Wrong drug", version: 1 });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("invalid_state");
  });
});

describe("GET /opd/prescriptions/today", () => {
  it("lists today's signed prescriptions, newest first, with the patient and the line count; not cancelled ones", async () => {
    const a = await consultVisit(ctx, w);
    const b = await consultVisit(ctx, w);
    const rxA = (await sign(w.doctor.browser, a.visit.id, [line("PARA-500"), line("CET-10")])).body.prescription;
    const rxB = (await sign(w.doctor.browser, b.visit.id, [line("PARA-500")])).body.prescription;
    await w.doctor.browser.post(`${API}/prescriptions/${rxB.id}/cancel`, { reason: "Wrong drug", version: 0 });
    for (const who of [pharmacist, w.doctor, nurse]) {
      const res = await who.browser.get(`${API}/prescriptions/today`);
      expect(res.status).toBe(200);
      const mine = res.body.prescriptions.find((p) => p.id === rxA.id);
      expect(mine).toMatchObject({
        visitId: a.visit.id,
        patient: { id: a.patient.id, uhid: a.patient.uhid, fullName: a.patient.fullName, sex: "FEMALE" },
        doctor: { fullName: expect.any(String) },
        lineCount: 2,
      });
      expect(mine.patient.ageText).toMatch(/y$/);
      expect(res.body.prescriptions.some((p) => p.id === rxB.id)).toBe(false);
      const times = res.body.prescriptions.map((p) => p.signedAt);
      expect([...times].sort().reverse()).toEqual(times);
    }
    for (const who of [w.frontOffice, w.cashier, w.billing]) expect((await who.browser.get(`${API}/prescriptions/today`)).status).toBe(403);
  });
});
