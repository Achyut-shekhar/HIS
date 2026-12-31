// The database's own guarantees for the priority limits, the asset register, contracts, moves and the radiology machine link (migrations facilities_assets, radiology_machine_asset_link,
// facilities_asset_moves, SQLSTATE HIS41), tried directly in SQL as the app role (his_app). Each statement runs in a transaction that is rolled back; fixtures are made as the owner.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMonths } from "@his/shared/dates";
import { ASSET_CATEGORIES, DEFAULT_PRIORITY_LIMITS, PRIORITIES } from "@his/shared/facilities-rules";
import { createTestContext, createUnit, ownerClient, ownerExec, testDb } from "#test/helpers.js";

const SYSTEM = "4e6f11f8-7568-4f99-a722-9781243261c1";
let ctx;
let owner;
let app;
let unit;
const rnd = () => randomUUID().slice(0, 8).toUpperCase();

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  unit = await createUnit(ctx.prisma, { kind: "WARD" });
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
let n = 0;
/** An asset made as the owner: its id. */
async function asset({ kind = "BIOMEDICAL", category = null, serial = `SN${rnd()}`, make = `Mk${rnd()}`, status = "IN_SERVICE" } = {}) {
  n += 1;
  const code = `${kind === "BIOMEDICAL" ? "BME" : "FAC"}-9${String(Date.now() % 100000).padStart(5, "0")}${n}`.slice(0, 12);
  const { rows } = await ownerExec(
    `INSERT INTO fac_asset (code, kind, name, category, make, serial_number, unit_id, place, commissioned_on) VALUES ($1, $2::fac_asset_kind, 'Test asset', $3, $4, $5, $6::uuid, 'Bay 1', '2024-01-01')
     RETURNING id::text AS id`,
    [code, kind, category ?? (kind === "BIOMEDICAL" ? "VENTILATOR" : "LIFT"), make, serial, unit.id],
  );
  // out of service means an open breakdown (the deferred check of migration facilities_upkeep): both change in one statement
  if (status === "OUT_OF_SERVICE") {
    await ownerExec(
      `WITH b AS (INSERT INTO fac_breakdown (asset_id, started_at, description) VALUES ($1::uuid, now(), 'Does not power on at all') RETURNING id)
       UPDATE fac_asset SET status = 'OUT_OF_SERVICE', version = version + 1 WHERE id = $1::uuid AND EXISTS (SELECT 1 FROM b)`,
      [rows[0].id],
    );
  }
  if (status === "RETIRED") await ownerExec("UPDATE fac_asset SET status = 'RETIRED', retired_on = hospital_today(), retired_reason = 'Condemned after the audit', version = version + 1 WHERE id = $1::uuid", [rows[0].id]);
  return rows[0].id;
}
const update = (id, set, version = 0) => (c) => c.query(`UPDATE fac_asset SET ${set}, version = $2::int WHERE id = $1::uuid`, [id, version + 1]);

describe("the seed", () => {
  it("has the four priority limits as the shared starting values, each with its history row", async () => {
    const { rows } = await owner.query("SELECT priority::text AS p, assign_within_minutes AS a, done_within_minutes AS d FROM fac_priority_limit");
    expect(Object.fromEntries(rows.map((r) => [r.p, { assignWithinMinutes: r.a, doneWithinMinutes: r.d }]))).toMatchObject(Object.fromEntries(PRIORITIES.map((p) => [p, DEFAULT_PRIORITY_LIMITS[p]])));
    const hist = await owner.query("SELECT count(*)::int AS n FROM fac_priority_limit_history");
    expect(hist.rows[0].n).toBeGreaterThanOrEqual(4);
  });
});

describe("priority limits", () => {
  const changeLimit = (priority, a, d, { history = true, version = null } = {}) => async (c) => {
    if (history) await c.query("INSERT INTO fac_priority_limit_history (priority, assign_within_minutes, done_within_minutes, reason) VALUES ($1::fac_priority, $2, $3, 'Changed by the test')", [priority, a, d]);
    await c.query("UPDATE fac_priority_limit SET assign_within_minutes = $2, done_within_minutes = $3, version = version + $4 WHERE priority = $1::fac_priority", [priority, a, d, version ?? 1]);
  };
  it("a change needs its history row first, the version bumped by one, and a real change; the range and the order are CHECKs", async () => {
    expect(await as(SYSTEM, changeLimit("LOW", 1500, 11000))).toBeNull();
    expect(await as(SYSTEM, changeLimit("LOW", 1500, 11000, { history: false }))).toBe("HIS41");
    expect(await as(SYSTEM, changeLimit("LOW", 1500, 11000, { version: 2 }))).toBe("HIS41");
    expect(await as(SYSTEM, changeLimit("LOW", DEFAULT_PRIORITY_LIMITS.LOW.assignWithinMinutes, DEFAULT_PRIORITY_LIMITS.LOW.doneWithinMinutes))).toBe("HIS41");
    expect(await as(SYSTEM, changeLimit("LOW", 0, 11000))).toBe("23514");
    expect(await as(SYSTEM, changeLimit("LOW", 100, 50))).toBe("23514");
    expect(await as(SYSTEM, changeLimit("LOW", 100, 43201))).toBe("23514");
  });
  it("the history is insert only and takes effect when written; the priority and nothing else but the limits change; nothing is deleted", async () => {
    expect(await as(SYSTEM, (c) => c.query("INSERT INTO fac_priority_limit_history (priority, assign_within_minutes, done_within_minutes, effective_from) VALUES ('LOW', 10, 20, now() - interval '1 day')"))).toBe("HIS41");
    expect(await as(SYSTEM, (c) => c.query("UPDATE fac_priority_limit_history SET reason = 'Edited afterwards for fun'"))).toBe("42501");
    expect(await as(SYSTEM, (c) => c.query("DELETE FROM fac_priority_limit_history"))).toBe("42501");
    expect(await as(SYSTEM, (c) => c.query("DELETE FROM fac_priority_limit"))).toBe("42501");
    expect(await as(SYSTEM, (c) => c.query("UPDATE fac_priority_limit SET priority = 'HIGH' WHERE priority = 'LOW'"))).toBe("42501");
    expect(await as(SYSTEM, (c) => c.query("INSERT INTO fac_priority_limit (priority, assign_within_minutes, done_within_minutes) VALUES ('LOW', 1, 2)"))).toBe("HIS41"); // the guard (no history row) is before the unique index
  });
});

describe("assets", () => {
  it("an insert is in service, version 0, with the code in the shape of its kind and a category of its kind", async () => {
    const ins = (over = {}) => async (c) => {
      const v = { code: "BME-80010", kind: "BIOMEDICAL", category: "VENTILATOR", status: "IN_SERVICE", version: 0, ...over };
      await c.query(
        `INSERT INTO fac_asset (code, kind, name, category, make, unit_id, place, commissioned_on, status, version, retired_on, retired_reason)
         VALUES ($1, $2::fac_asset_kind, 'Asset', $3, 'Make', $4::uuid, 'Bay 1', '2024-01-01', $5::fac_asset_status, $6, $7, $8)`,
        [v.code, v.kind, v.category, unit.id, v.status, v.version, v.retiredOn ?? null, v.retiredReason ?? null],
      );
    };
    expect(await as(SYSTEM, ins())).toBeNull();
    expect(await as(SYSTEM, ins({ status: "OUT_OF_SERVICE" }))).toBe("HIS41");
    expect(await as(SYSTEM, ins({ version: 1 }))).toBe("HIS41");
    expect(await as(SYSTEM, ins({ category: "LIFT" }))).toBe("23514"); // a facility category on biomedical equipment
    expect(await as(SYSTEM, ins({ kind: "FACILITY", code: "FAC-80001", category: "VENTILATOR" }))).toBe("23514");
    expect(await as(SYSTEM, ins({ code: "FAC-80002" }))).toBe("23514"); // the code of the other kind
    expect(await as(SYSTEM, ins({ code: "BME-1" }))).toBe("23514");
    for (const kind of ["BIOMEDICAL", "FACILITY"]) for (const category of ASSET_CATEGORIES[kind]) {
      expect(await as(SYSTEM, ins({ kind, category, code: `${kind === "BIOMEDICAL" ? "BME" : "FAC"}-80003` })), `${kind} ${category}`).toBeNull();
    }
  });

  it("the code, kind and id never change (no privilege), nothing is deleted, and every change bumps the version by one", async () => {
    const id = await asset();
    expect(await as(SYSTEM, (c) => c.query("UPDATE fac_asset SET code = 'BME-70000' WHERE id = $1::uuid", [id]))).toBe("42501");
    expect(await as(SYSTEM, (c) => c.query("UPDATE fac_asset SET kind = 'FACILITY' WHERE id = $1::uuid", [id]))).toBe("42501");
    expect(await as(SYSTEM, (c) => c.query("DELETE FROM fac_asset WHERE id = $1::uuid", [id]))).toBe("42501");
    expect(await as(SYSTEM, update(id, "name = 'Renamed'"))).toBeNull();
    expect(await as(SYSTEM, (c) => c.query("UPDATE fac_asset SET name = 'Renamed' WHERE id = $1::uuid", [id]))).toBe("HIS41"); // no version bump
    expect(await as(SYSTEM, update(id, "name = 'Renamed'", 4))).toBe("HIS41"); // a jump
    expect(await as(SYSTEM, update(id, "pm_every_months = 0"))).toBe("23514");
    expect(await as(SYSTEM, update(id, "pm_every_months = 121"))).toBe("23514");
    expect(await as(SYSTEM, update(id, "category = 'LIFT'"))).toBe("23514");
    expect(await as(SYSTEM, update(id, "place = 'ab'"))).toBe("23514");
  });

  it("the status moves in service <-> out of service, and in service -> retired once (today, with a reason); a retired asset never changes again", async () => {
    const id = await asset();
    expect(await as(SYSTEM, update(id, "status = 'OUT_OF_SERVICE'"))).toBeNull();
    expect(await as(SYSTEM, update(id, "status = 'RETIRED', retired_on = hospital_today(), retired_reason = 'Condemned after the audit'"))).toBeNull();
    const out = await asset({ status: "OUT_OF_SERVICE" });
    expect(await as(SYSTEM, update(out, "status = 'RETIRED', retired_on = hospital_today(), retired_reason = 'Condemned after the audit'"))).toBe("HIS41"); // an open breakdown comes first
    expect(await as(SYSTEM, update(id, "status = 'RETIRED', retired_on = hospital_today() - 1, retired_reason = 'Condemned after the audit'"))).toBe("HIS41");
    expect(await as(SYSTEM, update(id, "status = 'RETIRED'"))).toBe("HIS41"); // the day goes with it (and the reason: a CHECK)
    expect(await as(SYSTEM, update(id, "status = 'RETIRED', retired_on = hospital_today(), retired_reason = 'too short'"))).toBe("23514");
    expect(await as(SYSTEM, update(id, "retired_reason = 'Reason without a retirement'"))).toBe("23514");
    const retired = await asset({ status: "RETIRED" });
    for (const set of ["name = 'Back from the dead'", "status = 'IN_SERVICE', retired_on = NULL, retired_reason = NULL", "status = 'OUT_OF_SERVICE', retired_on = NULL, retired_reason = NULL"]) {
      expect(await as(SYSTEM, update(retired, set, 1)), set).toBe("HIS41");
    }
  });

  it("a serial number is unique per make (case and spaces ignored); another make and no serial number are not constrained", async () => {
    const make = `Mk${rnd()}`;
    await asset({ make, serial: "S-1" });
    await expect(asset({ make: ` ${make.toLowerCase()}`, serial: "s-1 " })).rejects.toMatchObject({ code: "23505" });
    await asset({ make: `${make}x`, serial: "S-1" });
    await asset({ make, serial: null });
    await asset({ make, serial: null });
  });

  it("reports read the register and write nothing", async () => {
    const { rows } = await owner.query(`SELECT has_table_privilege('his_report', 'fac_asset', 'SELECT') AS r, has_table_privilege('his_report', 'fac_asset', 'UPDATE') AS w, has_table_privilege('his_report', 'fac_asset_move', 'SELECT') AS m`);
    expect(rows[0]).toEqual({ r: true, w: false, m: true });
  });
});

describe("contracts and moves", () => {
  const insertContract = (assetId, over = {}) => (c) =>
    c.query("INSERT INTO fac_asset_contract (asset_id, kind, vendor_name, starts_on, ends_on) VALUES ($1::uuid, 'AMC', $2, $3::date, $4::date)", [assetId, over.vendorName === undefined ? "Service Co" : over.vendorName, over.startsOn ?? "2026-01-01", over.endsOn ?? "2026-12-31"]);
  it("a contract needs a vendor, does not end before it starts, is not written for a retired asset, and never moves to another asset", async () => {
    const id = await asset();
    expect(await as(SYSTEM, insertContract(id))).toBeNull();
    expect(await as(SYSTEM, insertContract(id, { vendorName: null }))).toBe("23514");
    expect(await as(SYSTEM, insertContract(id, { startsOn: "2026-05-02", endsOn: "2026-05-01" }))).toBe("23514");
    expect(await as(SYSTEM, insertContract(await asset({ status: "RETIRED" })))).toBe("HIS41");
    const c = (await ownerExec("INSERT INTO fac_asset_contract (asset_id, kind, vendor_name, starts_on, ends_on) VALUES ($1::uuid, 'AMC', 'Service Co', '2026-01-01', '2026-12-31') RETURNING id::text AS id", [id])).rows[0].id;
    const other = await asset();
    expect(await as(SYSTEM, (x) => x.query("UPDATE fac_asset_contract SET asset_id = $2::uuid, version = 1 WHERE id = $1::uuid", [c, other]))).toBe("42501");
    expect(await as(SYSTEM, (x) => x.query("UPDATE fac_asset_contract SET notes = 'Renewed', version = 1 WHERE id = $1::uuid", [c]))).toBeNull();
    expect(await as(SYSTEM, (x) => x.query("UPDATE fac_asset_contract SET notes = 'Renewed' WHERE id = $1::uuid", [c]))).toBe("HIS41");
    expect(await as(SYSTEM, (x) => x.query("DELETE FROM fac_asset_contract WHERE id = $1::uuid", [c]))).toBe("42501");
  });

  it("a move is recorded once and never changed, with a reason and a real change, and not for a retired asset", async () => {
    const id = await asset();
    const move = (assetId, over = {}) => (c) =>
      c.query("INSERT INTO fac_asset_move (asset_id, from_unit_id, to_unit_id, from_place, to_place, reason) VALUES ($1::uuid, $2::uuid, $2::uuid, 'Bay 1', $3, $4)", [assetId, unit.id, over.to ?? "Bay 2", over.reason ?? "Moved to the new bay"]);
    expect(await as(SYSTEM, move(id))).toBeNull();
    expect(await as(SYSTEM, move(id, { to: "Bay 1" }))).toBe("23514"); // nothing moved
    expect(await as(SYSTEM, move(id, { reason: "short" }))).toBe("23514");
    expect(await as(SYSTEM, move(await asset({ status: "RETIRED" })))).toBe("HIS41");
    expect(await as(SYSTEM, (c) => c.query("UPDATE fac_asset_move SET reason = 'Edited later on'"))).toBe("42501");
    expect(await as(SYSTEM, (c) => c.query("DELETE FROM fac_asset_move"))).toBe("42501");
  });
});

describe("the radiology machine link", () => {
  const machine = async () => (await ownerExec("INSERT INTO rad_machine (code, name, modality) VALUES ($1, 'Machine', 'XRAY') RETURNING id::text AS id, version", [`M${rnd().slice(0, 6)}`])).rows[0];
  const link = (m, assetId) => (c) => c.query("UPDATE rad_machine SET asset_id = $2::uuid, version = $3 WHERE id = $1::uuid", [m.id, assetId, m.version + 1]);
  it("only a BIOMEDICAL asset that is not retired, one machine per asset, and the machine's own version rule still holds", async () => {
    const m = await machine();
    expect(await as(SYSTEM, link(m, await asset()))).toBeNull();
    expect(await as(SYSTEM, link(m, await asset({ kind: "FACILITY" })))).toBe("HIS41");
    expect(await as(SYSTEM, link(m, await asset({ status: "RETIRED" })))).toBe("HIS41");
    expect(await as(SYSTEM, link(m, randomUUID()))).toBe("HIS41"); // no such asset
    const spare = await asset();
    expect(await as(SYSTEM, (c) => c.query("UPDATE rad_machine SET asset_id = $2::uuid WHERE id = $1::uuid", [m.id, spare]))).toBe("HIS19"); // no version bump
    const a = await asset();
    const m1 = await machine();
    const m2 = await machine();
    await ownerExec("UPDATE rad_machine SET asset_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [m1.id, a]);
    expect(await as(SYSTEM, link(m2, a))).toBe("23505");
    expect(await as(SYSTEM, (c) => c.query("UPDATE rad_machine SET code = 'XX-1', version = $2 WHERE id = $1::uuid", [m2.id, m2.version + 1]))).toBe("42501");
  });
});

describe("month arithmetic", () => {
  it("PostgreSQL's date + n months gives the shared addMonths for every day of 2027 and 2028 (a leap year) and the intervals the register allows", async () => {
    const { rows } = await owner.query(
      `SELECT d::date::text AS d, m, (d + make_interval(months => m))::date::text AS r
         FROM generate_series('2027-01-01'::date, '2028-12-31'::date, interval '1 day') AS g(d) CROSS JOIN unnest(ARRAY[1, 2, 3, 6, 12, 24, 120]) AS m`,
    );
    expect(rows.length).toBe(731 * 7);
    expect(rows.filter((r) => r.r !== addMonths(r.d, r.m)).slice(0, 5)).toEqual([]);
    expect(addMonths("2028-02-29", 12)).toBe("2029-02-28");
  });
});
