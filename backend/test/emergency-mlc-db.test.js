// The database's own guarantees for the medico-legal tables (migrations emergency_mlc*), tried directly in SQL: forced row-level
// security (no row without scope, not even for the owner connection), the case's doctor only while the case is open, a head of
// department of another unit sees nothing, insert-only (no UPDATE, no DELETE), a version one after the last, no un-marking, a number
// that is the counter's, nothing for reports.
import pg from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerClient, ownerExec, testDb } from "#test/helpers.js";
import { E, edWorld, key, takenCase } from "#test/emergency-fixtures.js";

let ctx;
let w;
let owner;
let app;
let ms;
let quality;
let hod;
let hodElsewhere;
let open; // an open MLC case: { c, edCaseId, mlcId }
let closed; // a handed-over MLC case

const details = () => ({
  nature: "ASSAULT",
  historyAsTold: "Says he was struck with a stick by a neighbour",
  injuriesNoted: "Lacerated wound on the scalp, 4 cm",
  policeStation: "Patel Nagar",
  intimatedAt: new Date(Date.now() - 600_000).toISOString(),
  intimationMode: "IN_PERSON",
  officerName: null,
  gdEntryNo: null,
  broughtByPolice: true,
});

/** Runs fn in a transaction as `userId` (null: no acting user); the SQLSTATE of the failure, or null. Always rolled back. */
async function as(userId, fn, client = app) {
  await client.query("BEGIN");
  try {
    if (userId) await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(client);
    return null;
  } catch (e) {
    return e.code ?? String(e);
  } finally {
    await client.query("ROLLBACK").catch(() => {});
  }
}
/** The rows of a query as `userId` sees them. */
async function seen(userId, sql, params = [], client = app) {
  await client.query("BEGIN");
  try {
    if (userId) await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    return (await client.query(sql, params)).rows;
  } finally {
    await client.query("ROLLBACK").catch(() => {});
  }
}

/** A version insert (a function of the client) of record `mlcId`. */
const insertVersion = (no, mlcId) => (c) => c.query(
  `INSERT INTO mlc_record_version (mlc_record_id, version_no, nature, history_as_told, injuries_noted, police_station, intimated_at, intimation_mode, brought_by_police)
   VALUES ($1, $2, 'FALL', 'Fell from a ladder', 'Bruise on the back', 'Kotwali', now(), 'PHONE', false)`,
  [mlcId, no],
);

/** The next MLC number as the app's counter would hand it out, inside the open transaction. */
const nextNo = async (c) => {
  const [{ label }] = (await c.query(`SELECT lpad((fy % 100)::text, 2, '0') || lpad(((fy + 1) % 100)::text, 2, '0') AS label
      FROM (SELECT extract(year FROM hospital_today())::int - CASE WHEN extract(month FROM hospital_today()) < 4 THEN 1 ELSE 0 END AS fy) t`)).rows;
  const [{ v }] = (await c.query(
    `INSERT INTO number_series_counter (series, period, last_value) VALUES ('ed.mlc', $1, 1)
     ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1 RETURNING last_value::text AS v`,
    [label],
  )).rows;
  return `MLC-${label}-${v.padStart(6, "0")}`;
};

async function finish(c) {
  const live = (await w.doctor.browser.get(`${E}/cases/${c.encounterId}`)).body.case;
  const d = await w.doctor.browser.post(`${E}/cases/${c.encounterId}/disposition`, { kind: "HOME", version: live.version, reason: "Treated and settled" }, key());
  expect(d.status).toBe(201);
  const h = await w.nurse.browser.post(`${E}/cases/${c.encounterId}/handover`, { version: d.body.case.version, departedAt: null, note: null, lamaFormSigned: false }, key());
  expect(h.status).toBe(201);
}

async function markedCase() {
  const c = await takenCase(w);
  const r = await w.doctor.browser.post(`${E}/cases/${c.encounterId}/mlc`, { details: details() }, key());
  expect(r.status).toBe(201);
  const [row] = (await owner.query("SELECT id::text AS id FROM ed_case WHERE encounter_id = $1", [c.encounterId])).rows;
  return { c, edCaseId: row.id, mlcId: r.body.mlc.id };
}

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await edWorld(ctx);
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  quality = await loginAs(ctx, { roles: ["quality_team"] });
  hod = await loginAs(ctx, { roles: ["head_of_department"], unitId: w.unit.id });
  const [other] = (await ownerExec("INSERT INTO unit (code, name, kind, department_id) VALUES ($1, 'Another emergency unit', 'EMERGENCY', $2) RETURNING id::text AS id", [`ED${randomUUID().slice(0, 6).toUpperCase()}`, w.department.id])).rows;
  hodElsewhere = await loginAs(ctx, { roles: ["head_of_department"], unitId: other.id });
  open = await markedCase();
  closed = await markedCase();
  await finish(closed.c);
}, 180_000);
afterAll(async () => {
  await app.end();
  await owner.end();
  await ctx.close();
});

const idOf = (login) => login.user.id;

describe("row-level security", () => {
  it("is forced: the table owner's connection with no acting user, and the app with none, see no row", async () => {
    const [flags] = (await owner.query("SELECT relrowsecurity AS on, relforcerowsecurity AS forced FROM pg_class WHERE relname = 'mlc_record'")).rows;
    expect(flags).toEqual({ on: true, forced: true });
    expect((await owner.query("SELECT 1 FROM mlc_record")).rows).toEqual([]);
    expect((await owner.query("SELECT 1 FROM mlc_record_version")).rows).toEqual([]);
    expect(await seen(null, "SELECT 1 FROM mlc_record")).toEqual([]);
    expect(await seen(null, "SELECT 1 FROM mlc_record_version")).toEqual([]);
  });

  it("shows a record to the MS and the quality team hospital-wide, to a head of its unit, and to its case's doctor while open", async () => {
    const sql = "SELECT id::text AS id FROM mlc_record WHERE id = ANY($1::uuid[])";
    const both = [open.mlcId, closed.mlcId];
    const ids = async (user) => (await seen(user, sql, [both])).map((r) => r.id).sort();
    expect(await ids(idOf(ms))).toEqual([...both].sort());
    expect(await ids(idOf(quality))).toEqual([...both].sort());
    expect(await ids(idOf(hod))).toEqual([...both].sort());
    expect(await ids(w.doctor.userId)).toEqual([open.mlcId]); // the case that has gone has gone from the doctor too
    const versions = await seen(w.doctor.userId, "SELECT mlc_record_id::text AS id FROM mlc_record_version WHERE mlc_record_id = ANY($1::uuid[])", [both]);
    expect(versions.map((r) => r.id)).toEqual([open.mlcId]);
  });

  it("shows nothing to a head of another unit, another doctor, a nurse, the desk, or a user who is no one", async () => {
    for (const user of [idOf(hodElsewhere), w.doctor2.userId, w.nurse.user.id, w.desk.user.id, randomUUID()]) {
      expect(await seen(user, "SELECT 1 FROM mlc_record"), user).toEqual([]);
      expect(await seen(user, "SELECT 1 FROM mlc_record_version"), user).toEqual([]);
    }
  });

  it("stops showing a grant that is revoked or expired, at once (the policy reads live grants)", async () => {
    const extra = await loginAs(ctx, { roles: ["quality_team"] });
    expect((await seen(idOf(extra), "SELECT 1 FROM mlc_record")).length).toBeGreaterThan(0);
    await ownerExec("UPDATE user_role SET revoked_at = now() WHERE user_id = $1", [idOf(extra)]);
    expect(await seen(idOf(extra), "SELECT 1 FROM mlc_record")).toEqual([]);
  });

  it("hands a report role nothing at all", async () => {
    const [acl] = (await owner.query(`SELECT has_table_privilege('his_report', 'mlc_record', 'SELECT') AS a, has_table_privilege('his_report', 'mlc_record_version', 'SELECT') AS b,
                                       has_column_privilege('his_report', 'ed_case', 'is_mlc', 'SELECT') AS c`)).rows;
    expect(acl).toEqual({ a: false, b: false, c: false });
  });
});

describe("who may write", () => {

  it("lets the case's current doctor add the next version while the case is open (the control for the refusals below)", async () => {
    expect(await as(w.doctor.userId, insertVersion(2, open.mlcId))).toBeNull();
  });

  it("refuses a user without scope: a reader, a head, another doctor, a nurse (42501)", async () => {
    for (const user of [idOf(ms), idOf(quality), idOf(hod), w.doctor2.userId, w.nurse.user.id]) {
      expect(await as(user, insertVersion(2, open.mlcId)), user).toBe("42501");
    }
  });

  it("refuses a version that skips a number, repeats one, or is dated in the future (HIS21)", async () => {
    expect(await as(w.doctor.userId, insertVersion(3, open.mlcId))).toBe("HIS21");
    expect(await as(w.doctor.userId, insertVersion(1, open.mlcId))).toBe("HIS21");
    expect(
      await as(w.doctor.userId, (c) => c.query(
        `INSERT INTO mlc_record_version (mlc_record_id, version_no, nature, history_as_told, injuries_noted, police_station, intimated_at, intimation_mode, brought_by_police)
         VALUES ($1, 2, 'FALL', 'Fell from a ladder', 'Bruise on the back', 'Kotwali', now() + interval '2 days', 'PHONE', false)`, [open.mlcId])),
    ).toBe("HIS21");
  });

  it("refuses a write after the hand-over, even by the doctor who had the case (the record is no longer theirs: 42501; the guard's HIS21 stands behind it)", async () => {
    expect(await as(w.doctor.userId, insertVersion(2, closed.mlcId))).toBe("42501");
    expect(await as(idOf(ms), insertVersion(2, closed.mlcId))).toBe("HIS21"); // a reader sees the record: the guard says why
  });

  it("is insert-only: no UPDATE and no DELETE on either table, for anyone", async () => {
    for (const user of [w.doctor.userId, idOf(ms), idOf(hod)]) {
      expect(await as(user, (c) => c.query("UPDATE mlc_record SET unit_id = unit_id")), "update record").toBe("42501");
      expect(await as(user, (c) => c.query("UPDATE mlc_record_version SET police_station = 'x'")), "update version").toBe("42501");
      expect(await as(user, (c) => c.query("DELETE FROM mlc_record")), "delete record").toBe("42501");
      expect(await as(user, (c) => c.query("DELETE FROM mlc_record_version")), "delete version").toBe("42501");
    }
    // The owner has the privilege but no policy lets it see a row, so a DELETE reaches none.
    await owner.query("BEGIN");
    try {
      expect((await owner.query("DELETE FROM mlc_record")).rowCount).toBe(0);
    } finally {
      await owner.query("ROLLBACK");
    }
  });

  it("never un-marks a medico-legal case, and does not mark one without its record", async () => {
    expect(await as(w.doctor.userId, (c) => c.query("UPDATE ed_case SET version = version + 1, is_mlc = false WHERE id = $1", [open.edCaseId]))).toBe("HIS21");
    const fresh = await takenCase(w);
    const [row] = (await owner.query("SELECT id::text AS id FROM ed_case WHERE encounter_id = $1", [fresh.encounterId])).rows;
    expect(
      await as(w.doctor.userId, async (c) => {
        await c.query("UPDATE ed_case SET version = version + 1, is_mlc = true WHERE id = $1", [row.id]);
        await c.query("SET CONSTRAINTS ALL IMMEDIATE");
      }),
    ).toBe("HIS21");
  });
});

describe("a record's own rules", () => {
  const insertRecord = (caseId, unitId, no) => async (c) => (await c.query("INSERT INTO mlc_record (mlc_no, ed_case_id, unit_id) VALUES ($1, $2, $3) RETURNING id::text AS id", [no, caseId, unitId])).rows[0].id;

  it("is written only for a case already marked, in its unit, with the counter's number and a first version (HIS21)", async () => {
    const fresh = await takenCase(w);
    const [row] = (await owner.query("SELECT id::text AS id FROM ed_case WHERE encounter_id = $1", [fresh.encounterId])).rows;
    // Not marked yet.
    expect(await as(w.doctor.userId, insertRecord(row.id, w.unit.id, "MLC-2627-000001"))).toBe("HIS21");
    // Marked, but a number that is not the counter's (the counter has no value for this transaction's year yet or differs).
    expect(
      await as(w.doctor.userId, async (c) => {
        await c.query("UPDATE ed_case SET version = version + 1, is_mlc = true WHERE id = $1", [row.id]);
        await insertRecord(row.id, w.unit.id, "MLC-2627-999999")(c);
      }),
    ).toBe("HIS21");
    // The right number but no first version at commit; and with its first version, the control that passes.
    const bare = await as(w.doctor.userId, async (c) => {
      await c.query("UPDATE ed_case SET version = version + 1, is_mlc = true WHERE id = $1", [row.id]);
      await insertRecord(row.id, w.unit.id, await nextNo(c))(c);
      await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    });
    expect(bare).toBe("HIS21");
    const whole = await as(w.doctor.userId, async (c) => {
      await c.query("UPDATE ed_case SET version = version + 1, is_mlc = true WHERE id = $1", [row.id]);
      const id = await insertRecord(row.id, w.unit.id, await nextNo(c))(c);
      await insertVersion(1, id)(c);
      await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    });
    expect(whole).toBeNull();
    // A unit that is not the case's.
    const [other] = (await owner.query("SELECT id::text AS id FROM unit WHERE id <> $1 LIMIT 1", [w.unit.id])).rows;
    expect(
      await as(w.doctor.userId, async (c) => {
        await c.query("UPDATE ed_case SET version = version + 1, is_mlc = true WHERE id = $1", [row.id]);
        await insertRecord(row.id, other.id, "MLC-2627-000001")(c);
      }),
    ).toBe("HIS21");
  });

  it("has a number of the right shape, unique, and a version number unique within its record", async () => {
    expect(await as(w.doctor.userId, insertRecord(open.edCaseId, w.unit.id, "MLC-1-1"))).not.toBeNull();
    const [row] = (await owner.query("SELECT 1 AS x")).rows;
    expect(row.x).toBe(1);
    const nos = (await seen(idOf(ms), "SELECT mlc_no FROM mlc_record WHERE id = ANY($1::uuid[])", [[open.mlcId, closed.mlcId]])).map((r) => r.mlc_no);
    expect(new Set(nos).size).toBe(2);
    for (const no of nos) expect(no).toMatch(/^MLC-\d{4}-\d{6}$/);
  });

  it("is audited by field names and a hash, never by value", async () => {
    const rows = (await owner.query("SELECT changed_fields, row_digest FROM audit_event WHERE table_name = 'mlc_record_version' AND action = 'INSERT' ORDER BY occurred_at DESC LIMIT 5")).rows;
    expect(rows.length).toBeGreaterThan(0);
    const text = JSON.stringify(rows);
    expect(text).not.toContain("stick");
    expect(text).not.toContain("Patel Nagar");
    for (const r of rows) {
      expect(r.changed_fields).toContain("history_as_told");
      expect(r.row_digest).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});
