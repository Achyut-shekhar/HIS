// GET /patients/:id: open one record. The full detail, one ACCESS row per user
// per 15 minutes, nothing logged for a miss, and permissions before any lookup.
// PATCH /patients/:id: correct the registration details. Version checks,
// revision rows with the old values, the rules, merged records, permissions,
// and the ACCESS row the answer writes.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, ageOn, hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { asSystem, Browser, createClock, createTestContext, createUnit, loginAs, ownerClient } from "#test/helpers.js";
import { mergeRecords } from "#test/merge-fixtures.js";
import { randomToken, syntheticPatient } from "../../seed/synthetic.js";
import { EDITABLE_COLUMNS } from "./demographics.policy.js";
import { updatePatient } from "./demographics.repo.js";

const URL = "/api/v1/patients";

let ctx;
let owner;
let clerk;
beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  clerk = await loginAs(ctx, { roles: ["front_office"] });
});
afterAll(async () => {
  await owner.end();
  await ctx.close();
});

const rows = async (sql, params) => (await owner.query(sql, params)).rows;
const accessRows = (id) => rows("SELECT user_id, request_id FROM audit_event WHERE table_name = 'patient' AND row_id = $1 AND action = 'ACCESS'", [id]);
const accessCount = async () => (await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS'"))[0].n;

async function registered(over = {}) {
  const res = await clerk.browser.post(URL, { patient: syntheticPatient(over) }, { "Idempotency-Key": randomUUID() });
  if (res.status !== 201) throw new Error(`registration answered ${res.status} ${res.body?.code}`);
  return res.body.patient;
}

function expectProblem(res, status, code) {
  expect(res.headers["content-type"]).toMatch(/^application\/problem\+json/);
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body).toMatchObject({ status, code });
}

describe("GET /patients/:id", () => {
  it("returns the full detail: identifiers, registeredBy, the full mobile", async () => {
    const mrn = `OLD/${randomToken().toUpperCase()}`;
    const relative = { relation: "FATHER", name: `${randomToken()} Prasad` };
    const created = await registered({ legacyMrn: mrn, relative, addressLine: "House 4, Lane 2" });
    const reader = await loginAs(ctx, { roles: ["doctor"] });
    const res = await reader.browser.get(`${URL}/${created.id}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.patient).toEqual(created);
    expect(res.body.patient).toMatchObject({
      identifiers: [{ id: expect.any(String), kind: "LEGACY_MRN", value: mrn }],
      relative,
      addressLine: "House 4, Lane 2",
      registeredBy: { displayName: `Test ${clerk.user.username}` },
      version: 0,
    });
    expect(res.body.patient.mobile).toMatch(/^6\d{9}$/);
  });

  it("writes one ACCESS row per user, with the request id; a second open within 15 minutes writes none", async () => {
    const created = await registered();
    const reader = await loginAs(ctx, { roles: ["cashier"] });
    const first = await reader.browser.get(`${URL}/${created.id}`);
    expect(first.status).toBe(200);
    expect(await accessRows(created.id)).toEqual([{ user_id: reader.user.id, request_id: first.headers["x-request-id"] ?? expect.any(String) }]);
    expect((await reader.browser.get(`${URL}/${created.id}`)).status).toBe(200);
    expect(await accessRows(created.id)).toHaveLength(1);
    const other = await loginAs(ctx, { roles: ["pharmacist"] });
    await other.browser.get(`${URL}/${created.id}`);
    expect((await accessRows(created.id)).map((r) => r.user_id).sort()).toEqual([reader.user.id, other.user.id].sort());
  });

  it("an upper-case id opens the same record and logs the lower-case id", async () => {
    const created = await registered();
    const res = await clerk.browser.get(`${URL}/${created.id.toUpperCase()}`);
    expect(res.status).toBe(200);
    expect(res.body.patient.id).toBe(created.id);
    expect(await accessRows(created.id)).toHaveLength(1);
  });

  it("a random UUID is 404 and logs nothing; 'nope' is 422", async () => {
    const before = await accessCount();
    const id = randomUUID();
    expectProblem(await clerk.browser.get(`${URL}/${id}`), 404, "not_found");
    expect(await accessRows(id)).toEqual([]);
    const bad = await clerk.browser.get(`${URL}/nope`);
    expectProblem(bad, 422, "validation_failed");
    expect(bad.body.errors).toEqual([{ field: "id", message: "Not a valid patient id" }]);
    expect(await accessCount()).toBe(before);
  });

  it("403 for it_admin and for a unit-only grant, before any lookup: nothing is logged", async () => {
    const created = await registered();
    const admin = await loginAs(ctx, { roles: ["it_admin"] });
    expectProblem(await admin.browser.get(`${URL}/${created.id}`), 403, "forbidden");
    const unit = await createUnit(ctx.prisma);
    const unitClerk = await loginAs(ctx, { roles: ["front_office"], unitId: unit.id });
    expectProblem(await unitClerk.browser.get(`${URL}/${created.id}`), 403, "forbidden");
    expectProblem(await admin.browser.get(`${URL}/nope`), 403, "forbidden"); // permission before validation
    expect(await accessRows(created.id)).toEqual([]);
  });

  it("401 without a session", async () => {
    const created = await registered();
    expectProblem(await new Browser(ctx.app).get(`${URL}/${created.id}`), 401, "auth_required");
  });

  it("a MERGED record is returned (200) with the record it was merged into", async () => {
    const survivor = await registered();
    const loser = await registered();
    await mergeRecords(owner, survivor.id, loser.id);
    const res = await clerk.browser.get(`${URL}/${loser.id}`);
    expect(res.status).toBe(200);
    expect(res.body.patient).toMatchObject({ id: loser.id, status: "MERGED", mergedInto: { id: survivor.id, uhid: survivor.uhid } });
  });

  it("never shows a revoked identifier", async () => {
    const mrn = `REV-${randomToken().toUpperCase()}`;
    const created = await registered({ legacyMrn: mrn });
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await owner.query("UPDATE patient_identifier SET revoked_at = now(), revoked_reason = 'Entered on the wrong patient' WHERE patient_id = $1", [created.id]);
    await owner.query("COMMIT");
    const res = await clerk.browser.get(`${URL}/${created.id}`);
    expect(res.body.patient.identifiers).toEqual([]);
  });
});

const merge = (loserId, survivorId) => mergeRecords(owner, survivorId, loserId);

const revisions = (id) =>
  rows("SELECT from_version, changed_fields, previous, reason::text AS reason, note, created_by_id FROM patient_revision WHERE patient_id = $1 ORDER BY from_version", [id]);
const stored = async (id) => (await rows("SELECT full_name, mobile, version, name_key, his_name_key(full_name) AS expected_key FROM patient WHERE id = $1", [id]))[0];

describe("PATCH /patients/:id", () => {
  const patch = (who, id, body) => who.browser.patch(`${URL}/${id}`, body);
  const edit = (changes, over = {}) => ({ version: 0, reason: "SPELLING_CORRECTION", changes, ...over });

  describe("success", () => {
    it("200 with version + 1; a revision row holds the old value, the reason, fromVersion and the clerk", async () => {
      const created = await registered();
      const fullName = `${randomToken()} ${randomToken()}`;
      const res = await patch(clerk, created.id, edit({ fullName }));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.patient).toEqual({ ...created, fullName, version: 1 });
      expect(await revisions(created.id)).toEqual([
        { from_version: 0, changed_fields: ["full_name"], previous: { full_name: created.fullName }, reason: "SPELLING_CORRECTION", note: null, created_by_id: clerk.user.id },
      ]);
      const row = await stored(created.id);
      expect(row).toMatchObject({ full_name: fullName, version: 1 });
      expect(row.name_key).toBe(row.expected_key);
    });

    it("the audit_event UPDATE lists full_name and name_key, never the values", async () => {
      const created = await registered();
      const fullName = `${randomToken()} ${randomToken()}`;
      expect((await patch(clerk, created.id, edit({ fullName }))).status).toBe(200);
      const audit = await rows(
        "SELECT changed_fields, user_id, row_to_json(a)::text AS raw FROM audit_event a WHERE table_name = 'patient' AND row_id = $1 AND action = 'UPDATE'",
        [created.id],
      );
      expect(audit).toHaveLength(1);
      expect(audit[0].user_id).toBe(clerk.user.id);
      expect([...audit[0].changed_fields].sort()).toEqual(["full_name", "name_key"]); // bookkeeping (version, stamps) is not listed
      for (const word of [...created.fullName.split(" "), ...fullName.split(" ")]) expect(audit[0].raw).not.toContain(word);
    });

    it("search finds the new spelling and no longer the old one", async () => {
      const created = await registered();
      const fullName = `${randomToken()} ${randomToken()}`;
      expect((await patch(clerk, created.id, edit({ fullName }))).status).toBe(200);
      const birth = { kind: "DATE", date: created.birthDate };
      const found = await clerk.browser.post(`${URL}/search`, { by: "name", name: fullName, birth });
      expect(found.body.data.map((p) => p.id)).toEqual([created.id]);
      const old = await clerk.browser.post(`${URL}/search`, { by: "name", name: created.fullName, birth });
      expect(old.body.data.map((p) => p.id)).not.toContain(created.id);
    });

    it("several fields at once; an age becomes an estimated date; previous holds only the changed columns", async () => {
      const created = await registered({ cityOrVillage: "Dehradun" });
      const res = await patch(
        clerk,
        created.id,
        edit(
          { birth: { kind: "AGE", years: 40 }, relative: { relation: "HUSBAND", name: `${randomToken()} Rawat` }, cityOrVillage: "Rishikesh", pinCode: "249201" },
          { reason: "DOCUMENT_SEEN" },
        ),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const today = hospitalDate();
      expect(ageOn(res.body.patient.birthDate, today).years).toBe(40);
      expect(res.body.patient).toMatchObject({ birthDateEstimated: true, cityOrVillage: "Rishikesh", pinCode: "249201", version: 1 });
      const [rev] = await revisions(created.id);
      expect(rev.changed_fields).toEqual(["birth_date", "birth_date_estimated", "relative_relation", "relative_name", "city_or_village", "pin_code"]);
      expect(rev.previous).toEqual({
        birth_date: created.birthDate,
        birth_date_estimated: false,
        relative_relation: null,
        relative_name: null,
        city_or_village: "Dehradun",
        pin_code: null,
      });
      expect(rev.reason).toBe("DOCUMENT_SEEN");
    });

    it("mobile, relativePhone and email: set, updated and cleared with null", async () => {
      const created = await registered({ relativePhone: "9876500001", email: "First@Example.com" });
      expect(created).toMatchObject({ relativePhone: "9876500001", email: "first@example.com" });
      const res = await patch(clerk, created.id, edit({ mobile: null, relativePhone: null, email: null }, { reason: "CONTACT_UPDATE" }));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.patient).toMatchObject({ mobile: null, mobileLast4: null, relativePhone: null, email: null, version: 1 });
      expect((await revisions(created.id))[0]).toMatchObject({
        changed_fields: ["mobile", "relative_phone", "email"],
        previous: { mobile: created.mobile, relative_phone: "9876500001", email: "first@example.com" },
      });
    });

    it("a change that alters nothing is 200 with the record as it is: no revision, no new version, no audit UPDATE", async () => {
      const created = await registered();
      const res = await patch(clerk, created.id, edit({ fullName: created.fullName, sex: created.sex, birth: { kind: "DATE", date: created.birthDate } }));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.patient).toEqual(created);
      expect(await revisions(created.id)).toEqual([]);
      expect(await rows("SELECT 1 FROM audit_event WHERE table_name = 'patient' AND row_id = $1 AND action = 'UPDATE'", [created.id])).toEqual([]);
    });

    it("OTHER needs a note; with one, the note is kept", async () => {
      const created = await registered();
      const noNote = await patch(clerk, created.id, edit({ pinCode: "248001" }, { reason: "OTHER" }));
      expectProblem(noNote, 422, "validation_failed");
      expect(noNote.body.errors).toEqual([{ field: "note", message: "Add a note when the reason is Other" }]);
      const res = await patch(clerk, created.id, edit({ pinCode: "248001" }, { reason: "OTHER", note: "  Patient   moved house " }));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect((await revisions(created.id))[0]).toMatchObject({ reason: "OTHER", note: "Patient moved house" });
    });

    it("an edit is logged as an ACCESS (the answer shows the whole record), also when nothing changed", async () => {
      const created = await registered();
      const editor = await loginAs(ctx, { roles: ["front_office"] });
      expect((await patch(editor, created.id, edit({ addressLine: "House 9" }, { reason: "CONTACT_UPDATE" }))).status).toBe(200);
      expect((await accessRows(created.id)).map((r) => r.user_id)).toEqual([editor.user.id]);
      const other = await loginAs(ctx, { roles: ["front_office"] });
      expect((await patch(other, created.id, edit({ addressLine: "House 9" }, { version: 1, reason: "CONTACT_UPDATE" }))).status).toBe(200);
      expect((await accessRows(created.id)).map((r) => r.user_id).sort()).toEqual([editor.user.id, other.user.id].sort());
    });

    it("edits chain: each takes the version the last one gave", async () => {
      const created = await registered();
      expect((await patch(clerk, created.id, edit({ addressLine: "A1" }, { version: 0 }))).body.patient.version).toBe(1);
      expect((await patch(clerk, created.id, edit({ addressLine: "B2" }, { version: 1 }))).body.patient.version).toBe(2);
      expect((await revisions(created.id)).map((r) => [r.from_version, r.previous])).toEqual([
        [0, { address_line: null }],
        [1, { address_line: "A1" }],
      ]);
    });
  });

  describe("failures", () => {
    it("a stale version is 409 conflict, and the row is unchanged", async () => {
      const created = await registered();
      const first = `${randomToken()} ${randomToken()}`;
      expect((await patch(clerk, created.id, edit({ fullName: first }))).status).toBe(200);
      const res = await patch(clerk, created.id, edit({ fullName: `${randomToken()} ${randomToken()}` }));
      expectProblem(res, 409, "conflict");
      expect(res.body.title).toBe("This record was changed by someone else; reload and try again");
      expect(await stored(created.id)).toMatchObject({ full_name: first, version: 1 });
      expect(await revisions(created.id)).toHaveLength(1);
    });

    it("two parallel PATCHes on one version: exactly one 200 and one 409 (5 rounds)", async () => {
      const other = await loginAs(ctx, { roles: ["front_office"] });
      for (let round = 0; round < 5; round++) {
        const created = await registered();
        const names = [`${randomToken()} ${randomToken()}`, `${randomToken()} ${randomToken()}`];
        const [x, y] = await Promise.all([patch(clerk, created.id, edit({ fullName: names[0] })), patch(other, created.id, edit({ fullName: names[1] }))]);
        expect([x.status, y.status].sort(), JSON.stringify([x.body, y.body])).toEqual([200, 409]);
        const winner = x.status === 200 ? names[0] : names[1];
        expect(await stored(created.id)).toMatchObject({ full_name: winner, version: 1 });
        expect(await revisions(created.id)).toHaveLength(1);
      }
    });

    it("uhid, status or nameKey in the body is 422, at the top or inside changes; nothing changes", async () => {
      const created = await registered();
      for (const body of [
        edit({ uhid: "48219937010" }),
        edit({ status: "MERGED" }),
        edit({ nameKey: "x" }),
        { ...edit({ pinCode: "248001" }), uhid: "48219937010" },
        { ...edit({ pinCode: "248001" }), status: "MERGED" },
        edit({}),
        { reason: "ENTRY_ERROR", changes: { pinCode: "248001" } },
        edit({ pinCode: "248001" }, { version: -1 }),
      ]) {
        expectProblem(await patch(clerk, created.id, body), 422, "validation_failed");
      }
      expect(await stored(created.id)).toMatchObject({ version: 0 });
    });

    it("clearing a minor's guardian is 422 on changes.relative; so is making an adult without one a child", async () => {
      const minor = await registered({ birth: { kind: "AGE", years: 10 }, relative: { relation: "MOTHER", name: `${randomToken()} Devi` } });
      const res = await patch(clerk, minor.id, edit({ relative: null }));
      expectProblem(res, 422, "validation_failed");
      expect(res.body.errors).toEqual([{ field: "changes.relative", message: "A child needs a parent or guardian" }]);
      expect(await stored(minor.id)).toMatchObject({ version: 0 });
      const adult = await registered();
      const young = await patch(clerk, adult.id, edit({ birth: { kind: "AGE", years: 12 } }));
      expect(young.body.errors).toEqual([{ field: "changes.relative", message: "A child needs a parent or guardian" }]);
      const withFather = await patch(clerk, adult.id, edit({ birth: { kind: "AGE", years: 12 }, relative: { relation: "FATHER", name: `${randomToken()} Lal` } }));
      expect(withFather.status, JSON.stringify(withFather.body)).toBe(200);
    });

    it("a future date of birth is 422 on changes.birth.date", async () => {
      const created = await registered();
      const res = await patch(clerk, created.id, edit({ birth: { kind: "DATE", date: addDays(hospitalDate(), 1) } }));
      expectProblem(res, 422, "validation_failed");
      expect(res.body.errors).toEqual([{ field: "changes.birth.date", message: "Date of birth cannot be in the future" }]);
    });

    it("an edit committed between the read and the write is 409, never a lost update", async () => {
      const created = await registered();
      const holder = await ownerClient();
      try {
        // Another writer has changed the row but not committed: the PATCH reads
        // version 0, passes the version check, then waits on the row.
        await holder.query("BEGIN");
        await holder.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
        await holder.query("UPDATE patient SET address_line = 'Changed elsewhere', version = version + 1 WHERE id = $1", [created.id]);
        const pending = patch(clerk, created.id, edit({ addressLine: "Mine" }, { reason: "CONTACT_UPDATE" }));
        const deadline = Date.now() + 2_500;
        // pg_locks is cluster-wide: count only a wait on this holder, not one in another database.
        const waitingOnHolder = "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'transactionid' AND NOT granted AND $1 = ANY(pg_blocking_pids(pid))";
        while ((await rows(waitingOnHolder, [holder.processID]))[0].n === 0) {
          if (Date.now() > deadline) throw new Error("the PATCH never waited on the row");
          await new Promise((r) => setTimeout(r, 20));
        }
        await holder.query("COMMIT");
        const res = await pending;
        expectProblem(res, 409, "conflict");
        expect(res.body.title).toBe("This record was changed by someone else; reload and try again");
      } finally {
        await holder.end();
      }
      expect(await rows("SELECT address_line, version FROM patient WHERE id = $1", [created.id])).toEqual([{ address_line: "Changed elsewhere", version: 1 }]);
      expect(await revisions(created.id)).toEqual([]);
    });

    it("a MERGED record is 409 patient_merged: edit the surviving record", async () => {
      const survivor = await registered();
      const loser = await registered();
      await merge(loser.id, survivor.id);
      const res = await patch(clerk, loser.id, edit({ addressLine: "Somewhere" }));
      expectProblem(res, 409, "patient_merged");
      expect(res.body.mergedInto).toEqual({ id: survivor.id, uhid: survivor.uhid });
      expect(await revisions(loser.id)).toEqual([]);
    });

    it("a random UUID is 404; 'nope' is 422; neither logs an ACCESS", async () => {
      const before = await accessCount();
      expectProblem(await patch(clerk, randomUUID(), edit({ addressLine: "X Y" })), 404, "not_found");
      const bad = await patch(clerk, "nope", edit({ addressLine: "X Y" }));
      expectProblem(bad, 422, "validation_failed");
      expect(bad.body.errors).toEqual([{ field: "id", message: "Not a valid patient id" }]);
      expect(await accessCount()).toBe(before);
    });

    it.each([["cashier"], ["doctor"], ["pharmacist"], ["it_admin"]])("403 for %s (no update permission), before validation; nothing changes", async (role) => {
      const created = await registered();
      const who = await loginAs(ctx, { roles: [role] });
      expectProblem(await patch(who, created.id, edit({ addressLine: "X Y" })), 403, "forbidden");
      expectProblem(await patch(who, created.id, { nonsense: true }), 403, "forbidden");
      expect(await stored(created.id)).toMatchObject({ version: 0 });
      expect(await accessRows(created.id)).toEqual([]);
    });

    it("403 for update without read: the answer shows the whole record", async () => {
      const created = await registered();
      const code = `t_update_only_${randomUUID().slice(0, 8)}`;
      await asSystem(ctx.prisma, async (tx) => {
        const role = await tx.role.create({ data: { code, name: "Test: update only" }, select: { id: true } });
        await tx.rolePermission.create({ data: { roleId: role.id, permission: "patients.patient.update" }, select: { roleId: true } });
      });
      const who = await loginAs(ctx, { roles: [code] });
      expectProblem(await patch(who, created.id, edit({ addressLine: "X Y" })), 403, "forbidden");
      expect(await stored(created.id)).toMatchObject({ version: 0 });
    });

    it("403 for a front-office grant on one unit only", async () => {
      const created = await registered();
      const unit = await createUnit(ctx.prisma);
      const who = await loginAs(ctx, { roles: ["front_office"], unitId: unit.id });
      expectProblem(await patch(who, created.id, edit({ addressLine: "X Y" })), 403, "forbidden");
    });

    it("401 without a session; 403 without the CSRF token", async () => {
      const created = await registered();
      const anonymous = new Browser(ctx.app);
      await anonymous.get("/api/v1/auth/csrf");
      expectProblem(await anonymous.patch(`${URL}/${created.id}`, edit({ addressLine: "X Y" })), 401, "auth_required");
      const noCsrf = clerk.browser.clone();
      for (const [k, c] of noCsrf.cookies) if (c.name === "__Host-his_csrf") noCsrf.cookies.delete(k);
      expectProblem(await noCsrf.patch(`${URL}/${created.id}`, edit({ addressLine: "X Y" })), 403, "csrf_failed");
      expect(await stored(created.id)).toMatchObject({ version: 0 });
    });

    it("waits at most 3 s for a row another transaction holds, then 503 try_again", async () => {
      const created = await registered();
      const holder = await ownerClient();
      try {
        await holder.query("BEGIN");
        await holder.query("SELECT 1 FROM patient WHERE id = $1 FOR UPDATE", [created.id]);
        const started = Date.now();
        const res = await patch(clerk, created.id, edit({ addressLine: "Held" }));
        const waited = Date.now() - started;
        expectProblem(res, 503, "try_again");
        expect(waited).toBeGreaterThanOrEqual(2_900);
        expect(waited).toBeLessThan(4_900);
        await holder.query("ROLLBACK");
      } finally {
        await holder.end();
      }
      expect(await stored(created.id)).toMatchObject({ version: 0 });
      expect((await patch(clerk, created.id, edit({ addressLine: "Held" }))).status).toBe(200);
    });
  });

  describe("the write itself", () => {
    it("updates only an ACTIVE row at the given version (the guard against a merge or edit in between)", async () => {
      const created = await registered();
      const survivor = await registered();
      const write = (version) => asSystem(ctx.prisma, (tx) => updatePatient(tx, { id: created.id, version, data: { addressLine: "Guarded" } }));
      expect(await write(1)).toBe(0);
      await merge(created.id, survivor.id);
      expect(await write(0)).toBe(0);
      expect(await stored(created.id)).toMatchObject({ version: 0 });
    });

    it("EDITABLE_COLUMNS are exactly his_app's UPDATE grant on patient, less version", async () => {
      const granted = await rows(
        "SELECT column_name FROM information_schema.column_privileges WHERE table_name = 'patient' AND grantee = 'his_app' AND privilege_type = 'UPDATE'",
      );
      // is_unknown is his_app's too (identify clears it), though no edit may set it; status and merged_into_id are the merge's (slice 15: only an approved merge or reversal may write them, HIS22).
      expect(granted.map((r) => r.column_name).sort()).toEqual([...EDITABLE_COLUMNS.map((c) => c.column), "version", "is_unknown", "status", "merged_into_id", "deceased_at", "deceased_source", "deceased_source_id"].sort());
    });
  });
});

describe("PATCH /patients/:id: a birth date after the day of registration", () => {
  let later;
  beforeAll(async () => {
    // The app's today is 10 days ahead of the database's, as if the record were
    // registered 10 days ago (registration day comes from created_at, the real clock).
    later = await createTestContext({ clock: createClock(Date.now() + 10 * 86_400_000) });
  });
  afterAll(() => later.close());

  it("is 422 on the birth field, before the database's CHECK", async () => {
    const created = await registered();
    const editor = await loginAs(later, { roles: ["front_office"] });
    const registeredOn = hospitalDate();
    const res = await editor.browser.patch(`${URL}/${created.id}`, {
      version: 0,
      reason: "ENTRY_ERROR",
      changes: { birth: { kind: "DATE", date: addDays(registeredOn, 5) }, relative: { relation: "MOTHER", name: `${randomToken()} Devi` } },
    });
    expectProblem(res, 422, "validation_failed");
    expect(res.body.errors).toEqual([{ field: "changes.birth.date", message: "Date of birth cannot be after the day the patient was registered" }]);
    const ok = await editor.browser.patch(`${URL}/${created.id}`, {
      version: 0,
      reason: "ENTRY_ERROR",
      changes: { birth: { kind: "DATE", date: registeredOn }, relative: { relation: "MOTHER", name: `${randomToken()} Devi` } },
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });
});
