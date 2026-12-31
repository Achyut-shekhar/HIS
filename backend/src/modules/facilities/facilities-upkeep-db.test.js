// The database's own guarantees for preventive maintenance, calibration and breakdowns (migrations radiology_out_of_service and facilities_upkeep, SQLSTATE HIS41), tried directly in SQL as the
// app role (his_app). Each statement runs in a transaction that is rolled back; the DEFERRED checks (an asset is out of service exactly while it has an open breakdown, and so is its radiology
// machine) are fired with SET CONSTRAINTS ALL IMMEDIATE before the rollback. Fixtures are made as the owner.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, createUnit, loginAs, ownerClient, ownerExec, testDb } from "#test/helpers.js";
import { staffIdOf } from "#test/roster-fixtures.js";

const SYSTEM = "4e6f11f8-7568-4f99-a722-9781243261c1";
let ctx;
let owner;
let app;
let unit;
let staffId;
let raiser;
const rnd = () => randomUUID().slice(0, 8).toUpperCase();
let n = 0;

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  unit = await createUnit(ctx.prisma, { kind: "WARD" });
  raiser = await loginAs(ctx, { roles: [] }); // a login with a staff record: it raises the requests below, and is the "done by" staff
  staffId = await staffIdOf(raiser.user.id);
}, 120_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await ctx?.close();
});

/** Runs fn in a transaction as `userId`; the SQLSTATE of the failure, or null. Always rolled back. */
async function as(userId, fn) {
  await app.query("BEGIN");
  try {
    if (userId) await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    return null;
  } catch (e) {
    return e.code ?? String(e);
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}
/** The same, with the deferred checks fired before the rollback (what a commit would do). */
const checked = (fn) => as(SYSTEM, async (c) => {
  await fn(c);
  await c.query("SET CONSTRAINTS ALL IMMEDIATE");
});

/** An asset made as the owner: its id. `open` makes an open breakdown with it (both in one statement: the deferred check wants them together). */
async function asset({ kind = "BIOMEDICAL", calibrationEvery = 12, retired = false, open = false } = {}) {
  n += 1;
  const code = `${kind === "BIOMEDICAL" ? "BME" : "FAC"}-8${String(Date.now() % 100000).padStart(5, "0")}${n}`.slice(0, 12);
  const { rows } = await ownerExec(
    `INSERT INTO fac_asset (code, kind, name, category, make, serial_number, unit_id, place, commissioned_on, calibration_every_months)
     VALUES ($1, $2::fac_asset_kind, 'Test asset', $3, $4, $5, $6::uuid, 'Bay 1', '2024-01-01', $7) RETURNING id::text AS id`,
    [code, kind, kind === "BIOMEDICAL" ? "VENTILATOR" : "LIFT", `Mk${rnd()}`, `SN${rnd()}`, unit.id, calibrationEvery],
  );
  const id = rows[0].id;
  if (open) {
    await ownerExec(
      `WITH b AS (INSERT INTO fac_breakdown (asset_id, started_at, description) VALUES ($1::uuid, now() - interval '1 hour', 'Does not power on at all') RETURNING id)
       UPDATE fac_asset SET status = 'OUT_OF_SERVICE', version = version + 1 WHERE id = $1::uuid AND EXISTS (SELECT 1 FROM b)`,
      [id],
    );
  }
  if (retired) await ownerExec("UPDATE fac_asset SET status = 'RETIRED', retired_on = hospital_today(), retired_reason = 'Condemned after the audit', version = version + 1 WHERE id = $1::uuid", [id]);
  return id;
}
const openBreakdownOf = async (assetId) => (await ownerExec("SELECT id::text AS id, version FROM fac_breakdown WHERE asset_id = $1::uuid AND repaired_at IS NULL", [assetId])).rows[0];
const machineOf = async (assetId, since = null) => {
  const { rows } = await ownerExec("INSERT INTO rad_machine (code, name, modality, asset_id, out_of_service_since) VALUES ($1, 'Test machine', 'XRAY', $2::uuid, $3::timestamptz) RETURNING id::text AS id", [`U${rnd()}`, assetId, since]);
  return rows[0].id;
};

const pm = (assetId, doneOn = "hospital_today()", over = "") => (c) =>
  c.query(`INSERT INTO fac_pm_record (asset_id, done_on, done_by_kind, vendor_name, notes, result${over ? `, ${over.split("=")[0]}` : ""}) VALUES ($1::uuid, ${doneOn}, 'VENDOR', 'Service Co', 'Checked all points', 'OK'${over ? `, ${over.split("=")[1]}` : ""})`, [assetId]);
const cal = (assetId, { doneOn = "hospital_today()", result = "PASS", validUntil = null } = {}) => (c) =>
  c.query(`INSERT INTO fac_calibration (asset_id, done_on, agency, certificate_no, result, valid_until) VALUES ($1::uuid, ${doneOn}, 'NABL Lab', 'C-1', $2::fac_calibration_result, ${validUntil})`, [assetId, result]);
const breakdown = (assetId, { startedAt = "now()", version = 0, extra = "" } = {}) => (c) =>
  c.query(`INSERT INTO fac_breakdown (asset_id, started_at, description, version${extra ? ", " + extra.split("=")[0] : ""}) VALUES ($1::uuid, ${startedAt}, 'Does not power on at all', ${version}${extra ? ", " + extra.split("=")[1] : ""})`, [assetId]);
const goOut = (assetId) => (c) => c.query("UPDATE fac_asset SET status = 'OUT_OF_SERVICE', version = version + 1 WHERE id = $1::uuid", [assetId]);

describe("preventive maintenance records", () => {
  it("are inserted for a live asset, done today or up to 30 days back, and never changed or deleted", async () => {
    const a = await asset();
    expect(await as(SYSTEM, pm(a))).toBeNull();
    expect(await as(SYSTEM, pm(a, "hospital_today() - 30"))).toBeNull();
    expect(await as(SYSTEM, pm(a, "hospital_today() - 31"))).toBe("HIS41");
    expect(await as(SYSTEM, pm(a, "hospital_today() + 1"))).toBe("HIS41");
    expect(await as(SYSTEM, pm(await asset({ retired: true })))).toBe("HIS41");
    await ownerExec("INSERT INTO fac_pm_record (asset_id, done_on, done_by_kind, vendor_name, notes, result) VALUES ($1::uuid, hospital_today(), 'VENDOR', 'Service Co', 'Checked all points', 'OK')", [a]);
    expect(await as(SYSTEM, (c) => c.query("UPDATE fac_pm_record SET notes = 'Changed afterwards' WHERE asset_id = $1::uuid", [a]))).toBe("42501");
    expect(await as(SYSTEM, (c) => c.query("DELETE FROM fac_pm_record WHERE asset_id = $1::uuid", [a]))).toBe("42501");
  });

  it("are done by one of our staff or by a vendor, exactly one, with notes", async () => {
    const a = await asset();
    const row = (set) => (c) => c.query(`INSERT INTO fac_pm_record (asset_id, done_on, notes, result, ${set.cols}) VALUES ($1::uuid, hospital_today(), $2, 'OK', ${set.vals})`, [a, set.notes ?? "Checked all points"]);
    expect(await as(SYSTEM, row({ cols: "done_by_kind, done_by_staff_id", vals: `'INTERNAL', '${staffId}'` }))).toBeNull();
    expect(await as(SYSTEM, row({ cols: "done_by_kind, vendor_name", vals: "'VENDOR', 'Service Co'" }))).toBeNull();
    expect(await as(SYSTEM, row({ cols: "done_by_kind", vals: "'INTERNAL'" }))).toBe("23514");
    expect(await as(SYSTEM, row({ cols: "done_by_kind, vendor_name", vals: "'VENDOR', ' '" }))).toBe("23514");
    expect(await as(SYSTEM, row({ cols: "done_by_kind, done_by_staff_id, vendor_name", vals: `'INTERNAL', '${staffId}', 'Both'` }))).toBe("23514");
    expect(await as(SYSTEM, row({ cols: "done_by_kind, vendor_name", vals: "'VENDOR', 'Service Co'", notes: "  " }))).toBe("23514");
  });
});

describe("calibrations", () => {
  it("a PASS is valid until its date plus the asset's interval (month ends clamp like the shared rule); a FAIL and an asset with no interval have no date", async () => {
    const a = await asset({ calibrationEvery: 12 });
    expect(await as(SYSTEM, cal(a, { validUntil: "(hospital_today() + make_interval(months => 12))::date" }))).toBeNull();
    expect(await as(SYSTEM, cal(a, { doneOn: "'2028-02-29'::date", validUntil: "'2029-02-28'::date" }))).toBe("HIS41"); // the window: not 30 days back
    expect(await as(SYSTEM, cal(a, { validUntil: "hospital_today() + 364" }))).toBe("HIS41"); // 364 days is not 12 months
    expect(await as(SYSTEM, cal(a, { validUntil: "NULL" }))).toBe("HIS41"); // a PASS needs its date
    expect(await as(SYSTEM, cal(a, { result: "FAIL", validUntil: "NULL" }))).toBeNull();
    expect(await as(SYSTEM, cal(a, { result: "FAIL", validUntil: "hospital_today() + 30" }))).toBe("HIS41"); // the guard first, the CHECK behind it
    const none = await asset({ calibrationEvery: null });
    expect(await as(SYSTEM, cal(none, { validUntil: "NULL" }))).toBeNull();
    expect(await as(SYSTEM, cal(none, { validUntil: "hospital_today() + 30" }))).toBe("HIS41");
  });

  it("is done today or up to 30 days back, for a live asset, and never changed or deleted", async () => {
    const a = await asset({ calibrationEvery: 6 });
    const valid = (days) => `(hospital_today() - ${days} + make_interval(months => 6))::date`;
    expect(await as(SYSTEM, cal(a, { doneOn: "hospital_today() - 30", validUntil: valid(30) }))).toBeNull();
    expect(await as(SYSTEM, cal(a, { doneOn: "hospital_today() - 31", validUntil: valid(31) }))).toBe("HIS41");
    expect(await as(SYSTEM, cal(a, { doneOn: "hospital_today() + 1", validUntil: "(hospital_today() + 1 + make_interval(months => 6))::date" }))).toBe("HIS41");
    expect(await as(SYSTEM, cal(await asset({ retired: true }), { validUntil: "(hospital_today() + make_interval(months => 12))::date" }))).toBe("HIS41");
    expect(await as(SYSTEM, (c) => c.query("UPDATE fac_calibration SET agency = 'Another' WHERE asset_id = $1::uuid", [a]))).toBe("42501");
    expect(await as(SYSTEM, (c) => c.query("DELETE FROM fac_calibration WHERE asset_id = $1::uuid", [a]))).toBe("42501");
  });
});

describe("breakdowns", () => {
  it("one open per asset (the unique index), none for a retired asset, a start now or up to 24 hours back, never in the future, never born repaired or with a version", async () => {
    const a = await asset();
    expect(await checked(async (c) => { await breakdown(a)(c); await goOut(a)(c); })).toBeNull();
    expect(await as(SYSTEM, async (c) => { await breakdown(a, { startedAt: "now() - interval '24 hours'" })(c); })).toBeNull();
    expect(await as(SYSTEM, breakdown(a, { startedAt: "now() - interval '25 hours'" }))).toBe("HIS41");
    expect(await as(SYSTEM, breakdown(a, { startedAt: "now() + interval '1 minute'" }))).toBe("HIS41");
    expect(await as(SYSTEM, breakdown(a, { version: 1 }))).toBe("HIS41");
    expect(await as(SYSTEM, breakdown(a, { extra: "repaired_at=now()" }))).toBe("HIS41");
    expect(await as(SYSTEM, breakdown(await asset({ retired: true })))).toBe("HIS41");
    const open = await asset({ open: true });
    expect(await as(SYSTEM, breakdown(open))).toBe("23505");
    expect(await as(SYSTEM, breakdown(open, { startedAt: "now() - interval '2 hours'" }))).toBe("23505");
  });

  it("a breakdown reported by a request is of that request's asset, one from a calibration is of its asset and a FAIL", async () => {
    const a = await asset();
    const b = await asset();
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [raiser.user.id]);
    const { rows } = await owner.query(
      `INSERT INTO fac_request (number, state, priority, suggested_priority, category, unit_id, place, description, asset_id, raised_by_id)
       VALUES ($1, 'NEW', 'NORMAL', 'NORMAL', 'BIOMEDICAL', $2::uuid, 'Bay 1', 'The machine does not start at all', $3::uuid, $4::uuid) RETURNING id::text AS id`,
      [`MR-2627-9${String(Date.now() % 1000000).padStart(6, "0")}`, unit.id, b, staffId],
    );
    await owner.query("COMMIT");
    expect(await as(SYSTEM, breakdown(a, { extra: `request_id='${rows[0].id}'` }))).toBe("HIS41");
    expect(await checked(async (c) => { await breakdown(b, { extra: `request_id='${rows[0].id}'` })(c); await goOut(b)(c); })).toBeNull();
    const passed = (await ownerExec("INSERT INTO fac_calibration (asset_id, done_on, agency, certificate_no, result, valid_until) VALUES ($1::uuid, hospital_today(), 'NABL Lab', 'C-9', 'PASS', (hospital_today() + make_interval(months => 12))::date) RETURNING id::text AS id", [a])).rows[0].id;
    expect(await as(SYSTEM, breakdown(a, { extra: `calibration_id='${passed}'` }))).toBe("HIS41");
    const failed = (await ownerExec("INSERT INTO fac_calibration (asset_id, done_on, agency, certificate_no, result) VALUES ($1::uuid, hospital_today(), 'NABL Lab', 'C-10', 'FAIL') RETURNING id::text AS id", [a])).rows[0].id;
    expect(await checked(async (c) => { await breakdown(a, { extra: `calibration_id='${failed}'` })(c); await goOut(a)(c); })).toBeNull();
    expect(await as(SYSTEM, breakdown(b, { extra: `calibration_id='${failed}'` }))).toBe("HIS41"); // a calibration of another asset
    expect(await as(SYSTEM, (c) => c.query("INSERT INTO fac_breakdown (asset_id, description, request_id, calibration_id) VALUES ($1::uuid, 'Does not power on at all', $2::uuid, $3::uuid)", [a, rows[0].id, failed]))).toMatch(/HIS41|23514/); // one source at most
  });

  it("an open one changes its expected back and description with a version bump, is repaired once (not before it started, not in the future), and a repaired one never changes", async () => {
    const a = await asset({ open: true });
    const { id, version } = await openBreakdownOf(a);
    const upd = (set, v = version + 1) => (c) => c.query(`UPDATE fac_breakdown SET ${set}, version = ${v} WHERE id = $1::uuid`, [id]);
    expect(await as(SYSTEM, upd("description = 'A better description of it'"))).toBeNull();
    expect(await as(SYSTEM, upd("description = 'A better description of it'", version))).toBe("HIS41"); // no bump
    expect(await as(SYSTEM, upd("description = 'A better description of it'", version + 2))).toBe("HIS41");
    expect(await as(SYSTEM, upd("expected_back_at = now() + interval '1 day'"))).toBeNull();
    expect(await as(SYSTEM, upd("expected_back_at = now() - interval '5 hours'"))).toBe("23514"); // before the start
    expect(await as(SYSTEM, (c) => c.query("UPDATE fac_breakdown SET started_at = now(), version = $2 WHERE id = $1::uuid", [id, version + 1]))).toBe("42501"); // no column grant
    const repair = (at) => `repaired_at = ${at}, action_taken = 'Replaced the compressor', done_by_kind = 'VENDOR', vendor_name = 'Service Co'`;
    const back = (set) => checked(async (c) => { await upd(set)(c); await c.query("UPDATE fac_asset SET status = 'IN_SERVICE', version = version + 1 WHERE id = $1::uuid", [a]); });
    expect(await back(repair("now()"))).toBeNull();
    expect(await back(repair("now() - interval '30 minutes'"))).toBeNull();
    expect(await as(SYSTEM, upd(repair("now() - interval '2 hours'")))).toBe("HIS41"); // before the start (one hour ago)
    expect(await as(SYSTEM, upd(repair("now() + interval '1 minute'")))).toBe("HIS41");
    expect(await as(SYSTEM, upd("repaired_at = now()"))).toBe("23514"); // a repair needs its action and who
    await ownerExec(`UPDATE fac_breakdown SET ${repair("now()")}, version = version + 1 WHERE id = $1::uuid; UPDATE fac_asset SET status = 'IN_SERVICE', version = version + 1 WHERE id = $2::uuid`, [id, a]).catch(() => {});
  });

  it("nothing is deleted, and no one but the owner updates the asset, start or source", async () => {
    const a = await asset({ open: true });
    const { id } = await openBreakdownOf(a);
    expect(await as(SYSTEM, (c) => c.query("DELETE FROM fac_breakdown WHERE id = $1::uuid", [id]))).toBe("42501");
    expect(await as(SYSTEM, (c) => c.query("UPDATE fac_breakdown SET asset_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [id, a]))).toBe("42501");
    const { rows } = await owner.query(
      `SELECT has_table_privilege('his_report', 'fac_breakdown', 'SELECT') AS r, has_table_privilege('his_report', 'fac_breakdown', 'UPDATE') AS w,
              has_table_privilege('his_app', 'fac_breakdown', 'DELETE') AS d, has_table_privilege('his_app', 'fac_pm_record', 'UPDATE') AS pu, has_table_privilege('his_app', 'fac_calibration', 'UPDATE') AS cu`,
    );
    expect(rows[0]).toEqual({ r: true, w: false, d: false, pu: false, cu: false });
  });
});

describe("the asset, its open breakdown and its radiology machine agree (deferred, checked at commit)", () => {
  it("an asset is OUT_OF_SERVICE exactly while it has an open breakdown, in every order of the writes inside one transaction", async () => {
    const a = await asset();
    expect(await checked(goOut(a))).toBe("HIS41"); // out of service with no breakdown
    expect(await checked(breakdown(a))).toBe("HIS41"); // a breakdown with the asset still in service
    expect(await checked(async (c) => { await goOut(a)(c); await breakdown(a)(c); })).toBeNull(); // either order
    expect(await checked(async (c) => { await breakdown(a)(c); await goOut(a)(c); })).toBeNull();
    const open = await asset({ open: true });
    const { id } = await openBreakdownOf(open);
    const repaired = "repaired_at = now(), action_taken = 'Replaced the compressor', done_by_kind = 'VENDOR', vendor_name = 'Service Co'";
    expect(await checked((c) => c.query(`UPDATE fac_breakdown SET ${repaired}, version = version + 1 WHERE id = $1::uuid`, [id]))).toBe("HIS41"); // repaired but still out of service
    expect(await checked((c) => c.query("UPDATE fac_asset SET status = 'IN_SERVICE', version = version + 1 WHERE id = $1::uuid", [open]))).toBe("HIS41"); // back in service with the breakdown open
    expect(
      await checked(async (c) => {
        await c.query(`UPDATE fac_breakdown SET ${repaired}, version = version + 1 WHERE id = $1::uuid`, [id]);
        await c.query("UPDATE fac_asset SET status = 'IN_SERVICE', version = version + 1 WHERE id = $1::uuid", [open]);
      }),
    ).toBeNull();
  });

  it("a radiology machine is out of service exactly while its asset has an open breakdown", async () => {
    const a = await asset();
    const m = await machineOf(a);
    const since = (v) => (c) => c.query("UPDATE rad_machine SET out_of_service_since = $2::timestamptz, version = version + 1 WHERE id = $1::uuid", [m, v]);
    expect(await checked(since(new Date().toISOString()))).toBe("HIS41"); // out of service with no breakdown
    expect(await checked(async (c) => { await goOut(a)(c); await breakdown(a)(c); })).toBe("HIS41"); // a breakdown with the machine still in service
    expect(await checked(async (c) => { await goOut(a)(c); await breakdown(a)(c); await since(new Date().toISOString())(c); })).toBeNull();
    const open = await asset({ open: true });
    const m2 = await machineOf(open, new Date().toISOString()); // linked while the asset is out of service, with its since
    expect(await checked((c) => c.query("UPDATE rad_machine SET version = version + 1, name = 'Renamed' WHERE id = $1::uuid", [m2]))).toBeNull(); // the name is not what is checked
    expect(await checked((c) => c.query("UPDATE rad_machine SET asset_id = NULL, out_of_service_since = NULL, version = version + 1 WHERE id = $1::uuid", [m2]))).toBeNull();
    expect(await checked((c) => c.query("UPDATE rad_machine SET asset_id = NULL, version = version + 1 WHERE id = $1::uuid", [m2]))).toBe("HIS41"); // unlinked but still out of service
  });

  it("the machine's out_of_service_since is changed only by the columns the app role may update, and a machine without an asset has none", async () => {
    const m = (await ownerExec("INSERT INTO rad_machine (code, name, modality) VALUES ($1, 'Plain machine', 'XRAY') RETURNING id::text AS id", [`U${rnd()}`])).rows[0].id;
    expect(await checked((c) => c.query("UPDATE rad_machine SET out_of_service_since = now(), version = version + 1 WHERE id = $1::uuid", [m]))).toBe("HIS41");
    const { rows } = await owner.query("SELECT has_column_privilege('his_app', 'rad_machine', 'out_of_service_since', 'UPDATE') AS u, has_column_privilege('his_app', 'rad_machine', 'code', 'UPDATE') AS c");
    expect(rows[0]).toEqual({ u: true, c: false });
  });
});

describe("the migration's shape", () => {
  it("each new table declares its audit mode, and the open-breakdown index is partial and unique", async () => {
    const { rows } = await owner.query(
      `SELECT c.relname, substring(obj_description(c.oid, 'pg_class') from '^audit: (full|stamp|none)') AS mode FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
        WHERE ns.nspname = 'public' AND c.relname IN ('fac_pm_record', 'fac_calibration', 'fac_breakdown') ORDER BY 1`,
    );
    expect(rows).toEqual([{ relname: "fac_breakdown", mode: "full" }, { relname: "fac_calibration", mode: "full" }, { relname: "fac_pm_record", mode: "full" }]);
    const idx = await owner.query("SELECT indexdef FROM pg_indexes WHERE indexname = 'fac_breakdown_one_open'");
    expect(idx.rows[0].indexdef).toMatch(/UNIQUE.*\(asset_id\).*WHERE \(repaired_at IS NULL\)/);
  });
});
