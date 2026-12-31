// Identifying an unknown emergency patient (slice 14, E4.4 and E5.8) through POST /patients/:id/identify: the duplicate search
// first, the record keeping its UHID, an IDENTIFIED revision with the old values, once only, and the "has a record already" path.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeUhid } from "@his/shared/uhid";
import { createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { createPatient } from "#test/opd-fixtures.js";
import { arrive, caseOf, E, edWorld, takeCase, triageCase } from "#test/emergency-fixtures.js";

let ctx;
let w;
let frontOffice;

const key = () => ({ "Idempotency-Key": randomUUID() });
const identify = (browser, id, body, headers = key()) => browser.post(`/api/v1/patients/${id}/identify`, body, headers);
const unknownCase = (sex = "MALE", ageYears = 35) => arrive(w, { kind: "UNKNOWN", sex, ageYears });
const versionOf = async (id) => (await w.desk.browser.get(`/api/v1/patients/${id}`)).body.patient.version;
const fields = (over = {}) => ({
  fullName: `Dinesh ${randomUUID().slice(0, 6).replace(/[0-9]/g, "k")}`,
  sex: "MALE",
  birth: { kind: "DATE", date: "1989-03-14" },
  mobile: "9876543210",
  noMobile: false,
  relative: { relation: "FATHER", name: "Mohan Singh Rana" },
  ...over,
});
const noOther = (version, over) => ({ kind: "NO_OTHER_RECORD", version, patient: fields(over) });

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await edWorld(ctx);
  frontOffice = await loginAs(ctx, { roles: ["front_office"] });
}, 120_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

describe("no other record", () => {
  it("keeps the UHID, gives the real name and sex, clears Unknown, and writes an IDENTIFIED revision with the old values", async () => {
    const c = await unknownCase();
    const before = (await w.desk.browser.get(`/api/v1/patients/${c.patient.id}`)).body.patient;
    expect(before.fullName).toMatch(/^Unknown male/);
    const body = noOther(before.version);
    const res = await identify(w.desk.browser, c.patient.id, body);
    expect(res.status).toBe(200);
    expect(res.body.patient).toMatchObject({ id: c.patient.id, uhid: before.uhid, fullName: body.patient.fullName, sex: "MALE", birthDateEstimated: false, version: before.version + 1 });
    const detail = await caseOf(w.desk.browser, c.encounterId);
    expect(detail.patient).toMatchObject({ isUnknown: false, fullName: body.patient.fullName, sex: "MALE" });
    const [rev] = (await ownerExec("SELECT reason::text AS reason, changed_fields AS fields, previous FROM patient_revision WHERE patient_id = $1", [c.patient.id])).rows;
    expect(rev.reason).toBe("IDENTIFIED");
    expect(rev.fields).toEqual(expect.arrayContaining(["full_name", "is_unknown", "mobile", "birth_date"]));
    expect(rev.previous.is_unknown).toBe(true);
    expect(rev.previous.full_name).toMatch(/^Unknown male/);
  });

  it("works from a Unknown-sex patient, and the front office may do it too", async () => {
    const c = await arrive(w, { kind: "UNKNOWN", sex: "UNKNOWN", ageYears: 8 });
    const res = await identify(frontOffice.browser, c.patient.id, noOther(await versionOf(c.patient.id), { sex: "FEMALE", birth: { kind: "AGE", years: 8, months: 0, days: 0 }, relative: { relation: "MOTHER", name: "Sunita Devi" } }));
    expect(res.status).toBe(200);
    expect(res.body.patient.sex).toBe("FEMALE");
  });

  it("is once only: a second identify is 409 patient_not_unknown, and so is a known patient", async () => {
    const c = await unknownCase();
    expect((await identify(w.desk.browser, c.patient.id, noOther(await versionOf(c.patient.id)))).status).toBe(200);
    const again = await identify(w.desk.browser, c.patient.id, noOther(await versionOf(c.patient.id)));
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("patient_not_unknown");
    const known = await createPatient(ctx.prisma);
    const res = await identify(w.desk.browser, known.id, noOther(await versionOf(known.id)));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("patient_not_unknown");
  });

  it("replays one key without a second revision, refuses a stale version, UNKNOWN as the new sex, unknown keys, and a missing key", async () => {
    const c = await unknownCase();
    const version = await versionOf(c.patient.id);
    const headers = key();
    const body = noOther(version);
    const a = await identify(w.desk.browser, c.patient.id, body, headers);
    const b = await identify(w.desk.browser, c.patient.id, body, headers);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(b.headers["idempotent-replayed"]).toBe("true");
    expect((await ownerExec("SELECT count(*)::int AS n FROM patient_revision WHERE patient_id = $1", [c.patient.id])).rows[0].n).toBe(1);
    const other = await unknownCase();
    expect((await identify(w.desk.browser, other.patient.id, noOther(version + 5))).status).toBe(409);
    expect((await identify(w.desk.browser, other.patient.id, noOther(await versionOf(other.patient.id), { sex: "UNKNOWN" }))).status).toBe(422);
    expect((await identify(w.desk.browser, other.patient.id, { ...noOther(await versionOf(other.patient.id)), isUnknown: true })).status).toBe(422);
    expect((await w.desk.browser.post(`/api/v1/patients/${other.patient.id}/identify`, noOther(await versionOf(other.patient.id)), {})).status).toBe(400);
  });

  it("searches for duplicates first: a likely match blocks with 409 and its candidates, and the unknown stays unknown", async () => {
    const twin = await createPatient(ctx.prisma, { fullName: "Pradeep Kumar Joshi", sex: "MALE", birthDate: new Date(Date.UTC(1990, 4, 2)), mobile: "9811122233" });
    const c = await unknownCase();
    const version = await versionOf(c.patient.id);
    const res = await identify(w.desk.browser, c.patient.id, noOther(version, { fullName: "Pradeep Kumar Joshi", birth: { kind: "DATE", date: "1990-05-02" }, mobile: "9811122233" }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("duplicate_review_required");
    expect(res.body.candidates.map((x) => x.patient.id)).toContain(twin.id);
    expect((await caseOf(w.desk.browser, c.encounterId)).patient.isUnknown).toBe(true);
    expect(await versionOf(c.patient.id)).toBe(version);
  });

  it("needs ed.patient.identify: a nurse and a doctor are refused with 403", async () => {
    const c = await unknownCase();
    const version = await versionOf(c.patient.id);
    for (const who of [w.nurse, w.doctor]) expect((await identify(who.browser, c.patient.id, noOther(version))).status).toBe(403);
    expect((await identify(w.desk.browser, randomUUID(), noOther(1))).status).toBe(404);
  });
});

describe("has a record already", () => {
  it("saves the existing UHID on the open case and changes nothing about the person", async () => {
    const c = await unknownCase();
    const known = await createPatient(ctx.prisma);
    const version = await versionOf(c.patient.id);
    const res = await identify(w.desk.browser, c.patient.id, { kind: "HAS_RECORD", version, existingUhid: known.uhid });
    expect(res.status).toBe(200);
    expect(res.body.notedUhid).toBe(known.uhid);
    expect(res.body.patient).toMatchObject({ id: c.patient.id, version });
    expect(res.body.patient.fullName).toMatch(/^Unknown male/);
    const detail = await caseOf(w.desk.browser, c.encounterId);
    expect(detail.notedUhid).toBe(known.uhid);
    expect(detail.patient.isUnknown).toBe(true);
    const again = await identify(w.desk.browser, c.patient.id, { kind: "HAS_RECORD", version, existingUhid: known.uhid });
    expect(again.status).toBe(409);
  });

  it("refuses a UHID nobody has (422), and an unknown patient's own UHID", async () => {
    const c = await unknownCase();
    const version = await versionOf(c.patient.id);
    const nobody = await identify(w.desk.browser, c.patient.id, { kind: "HAS_RECORD", version, existingUhid: makeUhid(randomInt) });
    expect(nobody.status).toBe(422);
    const own = await identify(w.desk.browser, c.patient.id, { kind: "HAS_RECORD", version, existingUhid: (await w.desk.browser.get(`/api/v1/patients/${c.patient.id}`)).body.patient.uhid });
    expect(own.status).toBe(422);
    const typo = await identify(w.desk.browser, c.patient.id, { kind: "HAS_RECORD", version, existingUhid: "12345678901" });
    expect(typo.status).toBe(422); // fails the check digit
  });

  it("needs an open case: once the case is handed over the UHID is not noted (409) and nothing changes", async () => {
    const c = await unknownCase();
    await triageCase(w, c, "GREEN");
    const taken = await takeCase(w.doctor.browser, c);
    const { signNote } = await import("#test/emergency-fixtures.js");
    await signNote(w.doctor.browser, taken);
    const live = await caseOf(w.doctor.browser, c.encounterId);
    const d = await w.doctor.browser.post(`${E}/cases/${c.encounterId}/disposition`, { kind: "HOME", version: live.version, reason: "Settled" }, key());
    await w.nurse.browser.post(`${E}/cases/${c.encounterId}/handover`, { version: d.body.case.version, departedAt: null, note: null, lamaFormSigned: false }, key());
    const known = await createPatient(ctx.prisma);
    const res = await identify(w.desk.browser, c.patient.id, { kind: "HAS_RECORD", version: await versionOf(c.patient.id), existingUhid: known.uhid });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("invalid_state");
  });
});
