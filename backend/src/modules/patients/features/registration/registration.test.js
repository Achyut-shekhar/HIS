// POST /patients against the real test database: the happy path, access,
// idempotency keys and replays, the rules, the server-enforced duplicate gate,
// the registration lock, and the lookup limit. Every patient is synthetic;
// planted duplicate pairs carry two random words, so tests never become each
// other's candidates.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hospitalDate } from "@his/shared/dates";
import { isValidUhid } from "@his/shared/uhid";
import { withTx } from "#platform/db/tx.js";
import { asSystem, Browser, createClock, createStaffUser, createTestContext, createUnit, loginAs, ownerClient, probeModule, resetRateLimits } from "#test/helpers.js";
import { mergeRecords } from "#test/merge-fixtures.js";
import { createPatientsModule } from "../../index.js";
import { randomToken, syntheticMobile, syntheticPatient } from "../../seed/synthetic.js";
import { uhidTaken } from "./registration.repo.js";
import { createPatientRecord, toDraft } from "./registration.service.js";

const URL = "/api/v1/patients";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const post = (who, body, key = randomUUID(), headers = {}) =>
  who.browser.post(URL, body, key === null ? headers : { "Idempotency-Key": key, ...headers });
const register = (who, patient, opts = {}) => post(who, opts.review ? { patient, duplicateReview: opts.review } : { patient }, opts.key, opts.headers);

function expectProblem(res, status, code) {
  expect(res.headers["content-type"], JSON.stringify(res.body)).toMatch(/^application\/problem\+json/);
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body).toMatchObject({ status, code });
}

/** Two registrations of one person: the second respells the first name (Laxmi/Lakshmi fold together). */
function plantedPair(over = {}) {
  const t1 = randomToken();
  const t2 = randomToken();
  const a = syntheticPatient({ fullName: `Laxmi ${t1} ${t2}`, sex: "FEMALE", ...over });
  return { a, b: { ...a, fullName: `Lakshmi ${t1} ${t2}` } };
}

let owner;
beforeAll(async () => {
  owner = await ownerClient();
});
afterAll(async () => {
  await owner.end();
});

const rows = async (sql, params) => (await owner.query(sql, params)).rows;
const patientsNamed = (fullName) => rows("SELECT id, uhid FROM patient WHERE full_name = $1", [fullName]);
const keyRows = (key) => rows("SELECT * FROM idempotency_key WHERE key = $1", [key]);
const lookupRows = (userId) =>
  rows("SELECT detail, detail::text AS raw, session_id FROM security_event WHERE kind = 'record_lookup' AND user_id = $1 ORDER BY occurred_at", [userId]);

describe("POST /patients", () => {
  let ctx;
  let clerk;
  let clerk2;
  beforeAll(async () => {
    ctx = await createTestContext();
    clerk = await loginAs(ctx, { roles: ["front_office"] });
    clerk2 = await loginAs(ctx, { roles: ["front_office"] });
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetRateLimits(ctx.prisma));

  describe("happy path", () => {
    it("201 with Location and the detail; the UHID is 11 digits with a valid check digit", async () => {
      const p = syntheticPatient({ addressLine: "  12  Rajpur Road ", cityOrVillage: "Dehradun", pinCode: "248001" });
      const res = await register(clerk, p);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const d = res.body.patient;
      expect(res.headers.location).toBe(`${URL}/${d.id}`);
      expect(res.headers["idempotent-replayed"]).toBeUndefined();
      expect(d.id).toMatch(UUID);
      expect(d.uhid).toMatch(/^[1-9]\d{10}$/);
      expect(isValidUhid(d.uhid)).toBe(true);
      expect(d).toMatchObject({
        status: "ACTIVE",
        mergedInto: null,
        fullName: p.fullName,
        sex: p.sex,
        birthDate: p.birth.date,
        birthDateEstimated: false,
        relative: null,
        mobile: p.mobile,
        mobileLast4: p.mobile.slice(-4),
        addressLine: "12 Rajpur Road",
        cityOrVillage: "Dehradun",
        pinCode: "248001",
        identifiers: [],
        version: 0,
        registeredBy: { displayName: `Test ${clerk.user.username}` },
      });
      expect(new Date(d.registeredAt).toISOString()).toBe(d.registeredAt);
    });

    it("the database derives name_key and stamps the clerk; the audit row lists field names, never values", async () => {
      const p = syntheticPatient();
      const res = await register(clerk, p);
      const [row] = await rows("SELECT name_key, his_name_key(full_name) AS expected, created_by_id FROM patient WHERE id = $1", [res.body.patient.id]);
      expect(row.name_key).toBe(row.expected);
      expect(row.name_key).not.toBe("");
      expect(row.created_by_id).toBe(clerk.user.id);
      const audit = await rows(
        "SELECT changed_fields, user_id, row_to_json(a)::text AS raw FROM audit_event a WHERE table_name = 'patient' AND row_id = $1 AND action = 'INSERT'",
        [res.body.patient.id],
      );
      expect(audit).toHaveLength(1);
      expect(audit[0].user_id).toBe(clerk.user.id);
      expect(audit[0].changed_fields).toEqual(expect.arrayContaining(["full_name", "mobile", "birth_date", "uhid"]));
      for (const word of p.fullName.split(" ")) expect(audit[0].raw).not.toContain(word);
      expect(audit[0].raw).not.toContain(p.mobile);
      expect(audit[0].raw).not.toContain(res.body.patient.uhid);
    });

    it("an old hospital number is stored normalised and shown as an identifier", async () => {
      const mrn = `ab/${randomToken().toLowerCase()}-7`;
      const res = await register(clerk, syntheticPatient({ legacyMrn: ` ${mrn.slice(0, 4)} ${mrn.slice(4)} ` }));
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.patient.identifiers).toEqual([{ id: expect.stringMatching(UUID), kind: "LEGACY_MRN", value: mrn.toUpperCase() }]);
      const stored = await rows("SELECT value FROM patient_identifier WHERE patient_id = $1", [res.body.patient.id]);
      expect(stored).toEqual([{ value: mrn.toUpperCase() }]);
    });

    it("no mobile, relative, relativePhone and email are stored as given", async () => {
      const relative = { relation: "HUSBAND", name: `${randomToken()} Kumar` };
      const relativePhone = syntheticMobile();
      const email = `  ${randomToken().toUpperCase()}@Example.COM  `;
      const res = await register(clerk, syntheticPatient({ mobile: null, noMobile: true, relative, relativePhone: `+91 ${relativePhone}`, email, sex: "FEMALE" }));
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.patient).toMatchObject({ mobile: null, mobileLast4: null, relative, relativePhone, email: email.trim().toLowerCase() });
    });
  });

  describe("access", () => {
    it("401 without a session; 403 without the CSRF token; nothing is created", async () => {
      const p = syntheticPatient();
      const anonymous = new Browser(ctx.app);
      await anonymous.get("/api/v1/auth/csrf");
      expectProblem(await anonymous.post(URL, { patient: p }, { "Idempotency-Key": randomUUID() }), 401, "auth_required");
      const noCsrf = clerk.browser.clone();
      for (const [k, c] of noCsrf.cookies) if (c.name === "__Host-his_csrf") noCsrf.cookies.delete(k);
      expectProblem(await noCsrf.post(URL, { patient: p }, { "Idempotency-Key": randomUUID() }), 403, "csrf_failed");
      expect(await patientsNamed(p.fullName)).toEqual([]);
    });

    it.each([["cashier"], ["doctor"], ["pharmacist"], ["it_admin"]])("403 for %s (no register permission)", async (role) => {
      const who = await loginAs(ctx, { roles: [role] });
      const p = syntheticPatient();
      expectProblem(await register(who, p), 403, "forbidden");
      expect(await patientsNamed(p.fullName)).toEqual([]);
    });

    it("403 for a front-office grant on one unit only: patients need it hospital-wide", async () => {
      const unit = await createUnit(ctx.prisma);
      const who = await loginAs(ctx, { roles: ["front_office"], unitId: unit.id });
      const p = syntheticPatient();
      const res = await register(who, p);
      expectProblem(res, 403, "forbidden");
      expect(res.body.title).toMatch(/hospital-wide/);
      expect(await patientsNamed(p.fullName)).toEqual([]);
    });

    it("register alone is not enough: the 409 shows other patients, so read is required too", async () => {
      const code = `t_reg_${randomToken().toLowerCase()}`;
      await asSystem(ctx.prisma, async (tx) => {
        const role = await tx.role.create({ data: { code, name: "Register only (test)", isSystem: false }, select: { id: true } });
        await tx.$executeRaw`INSERT INTO role_permission (role_id, permission) VALUES (${role.id}::uuid, 'patients.patient.register')`;
      });
      const who = await loginAs(ctx, { roles: [code] });
      const p = syntheticPatient();
      expectProblem(await register(who, p), 403, "forbidden");
      expect(await patientsNamed(p.fullName)).toEqual([]);
    });

    it.each([
      ["register held for one unit, read hospital-wide", "cashier", "front_office"],
      ["read held for one unit, register hospital-wide", "REGISTER_ONLY", "front_office"],
    ])("403 when one of the two is held only for a unit: %s", async (_, hospitalWideRole, unitRole) => {
      let wideCode = hospitalWideRole;
      if (wideCode === "REGISTER_ONLY") {
        wideCode = `t_reg_${randomToken().toLowerCase()}`;
        await asSystem(ctx.prisma, async (tx) => {
          const role = await tx.role.create({ data: { code: wideCode, name: "Register only (test)", isSystem: false }, select: { id: true } });
          await tx.$executeRaw`INSERT INTO role_permission (role_id, permission) VALUES (${role.id}::uuid, 'patients.patient.register')`;
        });
      }
      const unit = await createUnit(ctx.prisma);
      const user = await createStaffUser(ctx.prisma, { roles: [wideCode] });
      await asSystem(ctx.prisma, async (tx) => {
        const role = await tx.role.findUniqueOrThrow({ where: { code: unitRole }, select: { id: true } });
        await tx.userRole.create({ data: { userId: user.id, roleId: role.id, unitId: unit.id }, select: { id: true } });
      });
      const browser = new Browser(ctx.app);
      expect((await browser.login(user.username, user.password)).status).toBe(200);
      const p = syntheticPatient();
      const res = await browser.post(URL, { patient: p }, { "Idempotency-Key": randomUUID() });
      expectProblem(res, 403, "forbidden");
      expect(res.body.title).toMatch(/hospital-wide/);
      expect(await patientsNamed(p.fullName)).toEqual([]);
    });

    it("permission comes before the body: a forbidden user learns nothing from validation", async () => {
      const who = await loginAs(ctx, { roles: ["cashier"] });
      expectProblem(await post(who, { nonsense: true }), 403, "forbidden");
    });
  });

  describe("keys and replays", () => {
    it("400 idempotency_key_required with no key, or a key that is not a UUID", async () => {
      const p = syntheticPatient();
      expectProblem(await register(clerk, p, { key: null }), 400, "idempotency_key_required");
      expectProblem(await register(clerk, p, { key: "abc" }), 400, "idempotency_key_required");
      expect(await patientsNamed(p.fullName)).toEqual([]);
    });

    it("a replay answers 201 with the same patient and Idempotent-Replayed; one patient row, one key row", async () => {
      const p = syntheticPatient();
      const key = randomUUID();
      const first = await register(clerk, p, { key });
      const second = await register(clerk, p, { key });
      expect(second.status).toBe(201);
      expect(second.headers["idempotent-replayed"]).toBe("true");
      expect(second.headers.location).toBe(first.headers.location);
      expect(second.body.patient.id).toBe(first.body.patient.id);
      expect(second.body.patient.uhid).toBe(first.body.patient.uhid);
      expect(await patientsNamed(p.fullName)).toHaveLength(1);
      const keys = await keyRows(key);
      expect(keys).toHaveLength(1);
      expect(keys[0]).toMatchObject({ scope: "patients.register", response_status: 201, resource_id: first.body.patient.id, created_by_id: clerk.user.id });
    });

    it("a replay is a read of the record as it is now, so it is logged as an ACCESS", async () => {
      const p = syntheticPatient();
      const key = randomUUID();
      const first = await register(clerk, p, { key });
      const access = () => rows("SELECT user_id FROM audit_event WHERE table_name = 'patient' AND row_id = $1 AND action = 'ACCESS'", [first.body.patient.id]);
      expect(await access()).toEqual([]);
      await register(clerk, p, { key });
      expect(await access()).toEqual([{ user_id: clerk.user.id }]);
    });

    it("5 parallel requests with one key register one patient, and all answer with it", async () => {
      const p = syntheticPatient();
      const key = randomUUID();
      const results = await Promise.all(Array.from({ length: 5 }, () => register(clerk, p, { key })));
      expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
      expect(new Set(results.map((r) => r.body.patient.id)).size).toBe(1);
      expect(results.filter((r) => r.headers["idempotent-replayed"] !== "true")).toHaveLength(1);
      expect(await patientsNamed(p.fullName)).toHaveLength(1);
    });

    it("the same key with a changed body is 422 idempotency_key_reused, naming the first patient", async () => {
      const p = syntheticPatient();
      const key = randomUUID();
      const first = await register(clerk, p, { key });
      const changed = { ...p, fullName: `${p.fullName} ${randomToken()}` };
      const res = await register(clerk, changed, { key });
      expectProblem(res, 422, "idempotency_key_reused");
      expect(res.body.resourceId).toBe(first.body.patient.id);
      expect(await patientsNamed(changed.fullName)).toEqual([]);
    });

    it("another user's same key is their own request: it registers their own patient", async () => {
      const key = randomUUID();
      const a = await register(clerk, syntheticPatient(), { key });
      const b = await register(clerk2, syntheticPatient(), { key });
      expect(b.status, JSON.stringify(b.body)).toBe(201);
      expect(b.headers["idempotent-replayed"]).toBeUndefined();
      expect(b.body.patient.id).not.toBe(a.body.patient.id);
      expect((await keyRows(key)).map((r) => r.created_by_id).sort()).toEqual([clerk.user.id, clerk2.user.id].sort());
    });
  });

  describe("rules", () => {
    it("a future date of birth is 422 on patient.birth.date", async () => {
      const res = await register(clerk, syntheticPatient({ birth: { kind: "DATE", date: "2099-01-01" } }));
      expectProblem(res, 422, "validation_failed");
      expect(res.body.errors).toEqual([{ field: "patient.birth.date", message: "Date of birth cannot be in the future" }]);
    });

    it("a minor without a parent or guardian is 422 on patient.relative; with a mother it registers", async () => {
      const child = syntheticPatient({ birth: { kind: "AGE", years: 9 } });
      const res = await register(clerk, child);
      expectProblem(res, 422, "validation_failed");
      expect(res.body.errors).toEqual([{ field: "patient.relative", message: "A child needs a parent or guardian" }]);
      const ok = await register(clerk, { ...child, relative: { relation: "MOTHER", name: `${randomToken()} Devi` } });
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    });

    it("neither a mobile nor 'No mobile' is 422 on patient.mobile", async () => {
      const res = await register(clerk, syntheticPatient({ mobile: null, noMobile: false }));
      expectProblem(res, 422, "validation_failed");
      expect(res.body.errors.map((e) => e.field)).toEqual(["patient.mobile"]);
    });

    it("rules are checked before the key: a rule failure needs no key and claims none", async () => {
      const res = await register(clerk, syntheticPatient({ birth: { kind: "DATE", date: "2099-01-01" } }), { key: null });
      expectProblem(res, 422, "validation_failed");
    });

    it("uhid, status and nameKey cannot be sent", async () => {
      for (const extra of [{ uhid: "48219937010" }, { status: "MERGED" }, { nameKey: "x" }]) {
        expectProblem(await register(clerk, { ...syntheticPatient(), ...extra }), 422, "validation_failed");
      }
    });
  });

  describe("the duplicate gate", () => {
    it("a LIKELY match is 409 with masked candidates, and nothing is left behind: no patient, no key, no UHID", async () => {
      const { a, b } = plantedPair();
      const first = await register(clerk, a);
      expect(first.status).toBe(201);
      const before = (await rows("SELECT count(*)::int AS n FROM patient"))[0].n;
      const key = randomUUID();
      const res = await register(clerk, b, { key });
      expectProblem(res, 409, "duplicate_review_required");
      expect(res.body.candidates).toHaveLength(1);
      const [c] = res.body.candidates;
      expect(c).toMatchObject({ band: "LIKELY", score: 100, reasons: ["same_name", "same_birth_date", "same_sex", "same_mobile"] });
      expect(c.patient).toMatchObject({ id: first.body.patient.id, uhid: first.body.patient.uhid, fullName: a.fullName, mobileLast4: a.mobile.slice(-4) });
      expect(c.patient).not.toHaveProperty("mobile");
      expect(c.patient).not.toHaveProperty("addressLine");
      expect(JSON.stringify(res.body)).not.toContain(a.mobile);
      expect(await patientsNamed(b.fullName)).toEqual([]);
      expect(await keyRows(key)).toEqual([]);
      expect((await rows("SELECT count(*)::int AS n FROM patient"))[0].n).toBe(before);
    });

    it("the resubmit with the same key, seen and a decision registers; the decision records band, score, scorer and clerk", async () => {
      const { a, b } = plantedPair();
      const first = await register(clerk, a);
      const key = randomUUID();
      const refused = await register(clerk, b, { key });
      expect(refused.status).toBe(409);
      const candidateId = first.body.patient.id;
      const review = { seen: true, decisions: [{ candidateId, reason: "DIFFERENT_RELATIVE" }] };
      const res = await register(clerk, b, { key, review });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const decisions = await rows("SELECT * FROM patient_duplicate_decision WHERE patient_id = $1", [res.body.patient.id]);
      expect(decisions).toHaveLength(1);
      expect(decisions[0]).toMatchObject({
        candidate_id: candidateId,
        band: "LIKELY",
        score: 100,
        scorer_version: 1,
        reasons: ["same_name", "same_birth_date", "same_sex", "same_mobile"],
        clerk_reason: "DIFFERENT_RELATIVE",
        note: null,
        created_by_id: clerk.user.id,
      });
    });

    it("an OTHER decision keeps its note", async () => {
      const { a, b } = plantedPair();
      const first = await register(clerk, a);
      const review = { seen: true, decisions: [{ candidateId: first.body.patient.id, reason: "OTHER", note: "  Different village  " }] };
      const res = await register(clerk, b, { review });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const [d] = await rows("SELECT clerk_reason, note FROM patient_duplicate_decision WHERE patient_id = $1", [res.body.patient.id]);
      expect(d).toEqual({ clerk_reason: "OTHER", note: "Different village" });
    });

    it("seen without a decision on a LIKELY match is still 409", async () => {
      const { a, b } = plantedPair();
      await register(clerk, a);
      const res = await register(clerk, b, { review: { seen: true, decisions: [] } });
      expectProblem(res, 409, "duplicate_review_required");
      expect(await patientsNamed(b.fullName)).toEqual([]);
    });

    it("a decision about someone outside the candidate set does not count, and is not stored", async () => {
      const { a, b } = plantedPair();
      const candidate = (await register(clerk, a)).body.patient.id;
      const stranger = (await register(clerk, syntheticPatient())).body.patient.id;
      const strangerOnly = { seen: true, decisions: [{ candidateId: stranger, reason: "TWIN" }] };
      expectProblem(await register(clerk, b, { review: strangerOnly }), 409, "duplicate_review_required");
      const both = { seen: true, decisions: [{ candidateId: stranger, reason: "TWIN" }, { candidateId: candidate, reason: "FAMILY_MEMBER" }] };
      const res = await register(clerk, b, { review: both });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const stored = await rows("SELECT candidate_id, clerk_reason FROM patient_duplicate_decision WHERE patient_id = $1", [res.body.patient.id]);
      expect(stored).toEqual([{ candidate_id: candidate, clerk_reason: "FAMILY_MEMBER" }]);
    });

    it("POSSIBLE only: the first attempt is 409; seen alone then registers, with no decision rows", async () => {
      // the same name and an estimated age, but a different phone: nothing corroborates
      const t1 = randomToken();
      const t2 = randomToken();
      const a = syntheticPatient({ fullName: `Pooja ${t1} ${t2}`, sex: "FEMALE", birth: { kind: "AGE", years: 41 } });
      const b = { ...a, fullName: `Puja ${t1} ${t2}`, mobile: syntheticMobile() };
      const first = await register(clerk, a);
      const key = randomUUID();
      const refused = await register(clerk, b, { key });
      expectProblem(refused, 409, "duplicate_review_required");
      expect(refused.body.candidates).toEqual([
        expect.objectContaining({ band: "POSSIBLE", score: 70, reasons: ["same_name", "birth_close", "same_sex"], patient: expect.objectContaining({ id: first.body.patient.id }) }),
      ]);
      const res = await register(clerk, b, { key, review: { seen: true } });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect((await rows("SELECT count(*)::int AS n FROM patient_duplicate_decision WHERE patient_id = $1", [res.body.patient.id]))[0].n).toBe(0);
    });

    it("every LIKELY match is listed and must be decided, even past 10: 11 listed; deciding 10 is still 409; deciding all 11 registers", async () => {
      const t1 = randomToken();
      const t2 = randomToken();
      const stored = syntheticPatient({ fullName: `Deepak ${t1} ${t2}`, sex: "MALE", birth: { kind: "DATE", date: "1975-07-07" } });
      // 11 records of one person, written past the gate (as an old import could have).
      const planted = [];
      for (let i = 0; i < 11; i++) planted.push((await asSystem(ctx.prisma, (tx) => createPatientRecord(tx, toDraft(stored, hospitalDate())))).id);
      const draft = { ...stored, fullName: `Dipak ${t1} ${t2}` };
      const key = randomUUID();
      const first = await register(clerk, draft, { key });
      expectProblem(first, 409, "duplicate_review_required");
      expect(first.body.candidates.map((c) => c.band)).toEqual(Array(11).fill("LIKELY"));
      const listed = first.body.candidates.map((c) => c.patient.id);
      expect([...listed].sort()).toEqual([...planted].sort());

      const decide = (list) => ({ seen: true, decisions: list.map((candidateId) => ({ candidateId, reason: "TWIN" })) });
      const tenOnly = await register(clerk, draft, { key, review: decide(listed.slice(0, 10)) });
      expectProblem(tenOnly, 409, "duplicate_review_required");
      expect(tenOnly.body.candidates).toHaveLength(11);
      expect(await patientsNamed(draft.fullName)).toEqual([]);

      const res = await register(clerk, draft, { key, review: decide(listed) });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const decided = await rows("SELECT candidate_id FROM patient_duplicate_decision WHERE patient_id = $1", [res.body.patient.id]);
      expect(decided.map((d) => d.candidate_id).sort()).toEqual([...planted].sort());
    });

    it("an old hospital number in use is 409 identifier_in_use, even with seen and a decision", async () => {
      const mrn = `MRN-${randomToken().toUpperCase()}`;
      const holder = await register(clerk, syntheticPatient({ legacyMrn: mrn }));
      expect(holder.status).toBe(201);
      const other = syntheticPatient({ legacyMrn: mrn.toLowerCase() });
      const review = { seen: true, decisions: [{ candidateId: holder.body.patient.id, reason: "DIFFERENT_BIRTH_DATE" }] };
      const res = await register(clerk, other, { review });
      expectProblem(res, 409, "identifier_in_use");
      expect(res.body.candidates[0]).toMatchObject({ band: "SAME_IDENTIFIER", score: 100, patient: { id: holder.body.patient.id } });
      expect(res.body.candidates[0].reasons[0]).toBe("same_identifier");
      expect(await patientsNamed(other.fullName)).toEqual([]);
    });

    it("after a 409 a record_lookup row lists the candidates' ids (mode duplicate_check), never what was typed", async () => {
      const who = await loginAs(ctx, { roles: ["front_office"] });
      const { a, b } = plantedPair();
      const first = await register(who, a);
      expect(await lookupRows(who.user.id)).toEqual([]); // no candidates, no lookup log
      const res = await register(who, b);
      expect(res.status).toBe(409);
      const logged = await lookupRows(who.user.id);
      expect(logged).toHaveLength(1);
      expect(logged[0].detail).toEqual({ subject: "patient", mode: "duplicate_check", results: 1, ids: [first.body.patient.id] });
      expect(logged[0].session_id).toMatch(UUID);
      for (const word of b.fullName.split(" ")) expect(logged[0].raw).not.toContain(word);
      expect(logged[0].raw).not.toContain(b.mobile);
      expect(logged[0].raw).not.toContain(b.birth.date);
    });

    it("father and son with one name and phone: found through the phone despite the age gap, POSSIBLE, and seen is enough", async () => {
      const father = syntheticPatient({ sex: "MALE", birth: { kind: "DATE", date: "1960-01-01" } });
      const fatherId = (await register(clerk, father)).body.patient.id;
      // 35 years apart: outside the name path's birth window; the mobile path finds him
      const son = { ...father, birth: { kind: "DATE", date: "1995-01-01" } };
      const key = randomUUID();
      const refused = await register(clerk, son, { key });
      expectProblem(refused, 409, "duplicate_review_required");
      expect(refused.body.candidates).toEqual([
        expect.objectContaining({ band: "POSSIBLE", score: 50, reasons: ["same_name", "birth_far", "same_sex", "same_mobile"], patient: expect.objectContaining({ id: fatherId }) }),
      ]);
      const res = await register(clerk, son, { key, review: { seen: true } });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    });

    it("different people with nothing in common register without any review", async () => {
      const res = await register(clerk, syntheticPatient());
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    });
  });

  describe("UHIDs", () => {
    it("uhidTaken sees every issued UHID, a merged patient's too; registration never reissues one", async () => {
      const a = (await register(clerk, syntheticPatient())).body.patient;
      const b = (await register(clerk, syntheticPatient())).body.patient;
      await mergeRecords(owner, b.id, a.id);
      const check = (uhid) => withTx(ctx.prisma, { userId: clerk.user.id }, (tx) => uhidTaken(tx, uhid));
      expect(await check(a.uhid)).toBe(true);
      expect(await check(b.uhid)).toBe(true);
      // the same digits with another check digit can never be stored (CHECK patient_uhid_valid)
      expect(await check(a.uhid.slice(0, 10) + String((Number(a.uhid[10]) + 1) % 10))).toBe(false);
      const all = await rows("SELECT count(*)::int AS n, count(DISTINCT uhid)::int AS d FROM patient");
      expect(all[0].d).toBe(all[0].n);
    });
  });

  describe("races and locks", () => {
    it("two counters registering the same person at once: exactly one 201 and one 409 listing it (10 rounds)", async () => {
      for (let round = 0; round < 10; round++) {
        const { a } = plantedPair();
        const [x, y] = await Promise.all([register(clerk, a), register(clerk2, a)]);
        const statuses = [x.status, y.status].sort();
        expect(statuses, JSON.stringify([x.body, y.body])).toEqual([201, 409]);
        const created = x.status === 201 ? x : y;
        const refused = x.status === 201 ? y : x;
        expect(refused.body.code).toBe("duplicate_review_required");
        expect(refused.body.candidates.map((c) => c.patient.id)).toEqual([created.body.patient.id]);
        expect(await patientsNamed(a.fullName)).toHaveLength(1);
      }
    });

    it("while another holds the registration lock, registration waits at most 3 s, then 503 try_again", async () => {
      const holder = await ownerClient();
      const p = syntheticPatient();
      try {
        await holder.query("SELECT pg_advisory_lock(hashtextextended('patients.register', 0))");
        const started = Date.now();
        const res = await register(clerk, p);
        const waited = Date.now() - started;
        expectProblem(res, 503, "try_again");
        expect(res.headers["retry-after"]).toBe("1");
        expect(waited).toBeGreaterThanOrEqual(2_900);
        expect(waited).toBeLessThan(4_900);
        await holder.query("SELECT pg_advisory_unlock(hashtextextended('patients.register', 0))");
      } finally {
        await holder.end();
      }
      expect(await patientsNamed(p.fullName)).toEqual([]);
      const retry = await register(clerk, p);
      expect(retry.status).toBe(201);
    });
  });
});

describe("POST /patients with an age, at the hospital's midnight", () => {
  let ctx;
  beforeAll(async () => {
    ctx = await createTestContext({ clock: createClock("2026-06-30T18:29:59Z") }); // 23:59:59 IST, 30 June
  });
  afterAll(() => ctx.close());

  it("34 years is counted back from the hospital's today, and marked estimated", async () => {
    const clerk = await loginAs(ctx, { roles: ["front_office"] });
    const before = await register(clerk, syntheticPatient({ birth: { kind: "AGE", years: 34 } }));
    expect(before.status, JSON.stringify(before.body)).toBe(201);
    expect(before.body.patient).toMatchObject({ birthDate: "1992-06-30", birthDateEstimated: true });
    ctx.clock.advance(1000); // 00:00:00 IST, 1 July
    const after = await register(clerk, syntheticPatient({ birth: { kind: "AGE", years: 34 } }));
    expect(after.status, JSON.stringify(after.body)).toBe(201);
    expect(after.body.patient).toMatchObject({ birthDate: "1992-07-01", birthDateEstimated: true });
  });
});

describe("POST /patients and the lookup limit", () => {
  const limits = { window: { points: 2, durationSec: 60 }, day: { points: 100, durationSec: 86_400 }, numberMissExtra: 2 };
  let ctx;
  beforeAll(async () => {
    ctx = await createTestContext({ modules: [createPatientsModule({ limits }), probeModule] });
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetRateLimits(ctx.prisma));

  const limitedRows = (userId) => rows("SELECT detail FROM security_event WHERE kind = 'record_lookup_limited' AND user_id = $1", [userId]);

  it("each registration takes a point; past the limit it is 429 with Retry-After, logged once, and registers nothing", async () => {
    const clerk = await loginAs(ctx, { roles: ["front_office"] });
    expect((await register(clerk, syntheticPatient())).status).toBe(201);
    expect((await register(clerk, syntheticPatient())).status).toBe(201);
    const p = syntheticPatient();
    const res = await register(clerk, p);
    expectProblem(res, 429, "rate_limited");
    expect(Number(res.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    expect(res.body.retryAfterSec).toBe(Number(res.headers["retry-after"]));
    expectProblem(await register(clerk, p), 429, "rate_limited");
    expect(await limitedRows(clerk.user.id)).toEqual([{ detail: { limiter: "patient_lookup_15m" } }]);
    expect(await patientsNamed(p.fullName)).toEqual([]);
  });

  it("another user is unaffected", async () => {
    const a = await loginAs(ctx, { roles: ["front_office"] });
    const b = await loginAs(ctx, { roles: ["front_office"] });
    for (let i = 0; i < 3; i++) await register(a, syntheticPatient());
    expect((await register(b, syntheticPatient())).status).toBe(201);
  });

  it("validation and rule failures cost no point", async () => {
    const clerk = await loginAs(ctx, { roles: ["front_office"] });
    for (let i = 0; i < 3; i++) {
      expect((await post(clerk, { patient: { fullName: "x" } })).status).toBe(422);
      expect((await register(clerk, syntheticPatient({ birth: { kind: "DATE", date: "2099-01-01" } }))).status).toBe(422);
    }
    expect((await register(clerk, syntheticPatient())).status).toBe(201);
    expect((await register(clerk, syntheticPatient())).status).toBe(201);
  });
});
