// The database's own guarantees for the billing tables (migration billing),
// tried directly as the app role and as the owner: one price per key and day
// (the exclusion constraint), every tariff row, service and panel backed by an
// approved change line (the triggers), the CHECKs, the column grants and what
// reports may read.
//
// Writes as his_app go through a pg client in the shape withTx uses (BEGIN,
// app.user_id set for the transaction, the statement, COMMIT), so a test can
// name the constraint or the trigger's message; "through Prisma" checks that
// pgCode finds the same SQLSTATEs on the path the apply handlers take.
// A rule that sits behind a trigger which refuses first is tried as the owner
// with that trigger off inside a transaction that is always rolled back (DDL
// is transactional, so no other session ever sees it off).
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { createPrisma } from "#platform/db/client.js";
import { toDbDate } from "#platform/db/dates.js";
import { pgCode, SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { errorForLog } from "#platform/http/problem.js";
import {
  approvedCatalogueFixture,
  approvedLineFixture,
  cashPriceListId,
  createDepartment,
  createDoctor,
  createPriceList,
  createService,
  ownerClient,
  testDb,
} from "#test/helpers.js";

const NIL = "00000000-0000-0000-0000-000000000000";
const BIDI = String.fromCharCode(0x202e);

let prisma;
let owner;
let app;
let today;
let cashId;

beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 3 });
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  today = (await owner.query("SELECT hospital_today()::text AS d")).rows[0].d;
  cashId = await cashPriceListId(prisma);
});

afterAll(async () => {
  await app.end();
  await owner.end();
  await prisma.$disconnect();
});

// ---- Running SQL

/**
 * Runs fn(client) in a transaction on `client` as `userId`, committed unless
 * `commit` is false. Resolves to { value, error }: error is null, or the
 * failure's { code, constraint, message }.
 */
async function inTx(client, userId, fn, { commit = true } = {}) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const value = await fn(client);
    await client.query(commit ? "COMMIT" : "ROLLBACK");
    return { value, error: null };
  } catch (e) {
    await client.query("ROLLBACK");
    return { value: undefined, error: { code: e.code, constraint: e.constraint, message: e.message } };
  }
}

/** One statement as his_app (as withTx would run it). Resolves to { value: rows, error }. */
const asApp = (sql, params = [], { userId = SYSTEM_USER_ID, commit = true } = {}) =>
  inTx(app, userId, async (c) => (await c.query(sql, params)).rows, { commit });

/** The error of one statement as his_app, or null. */
const appError = async (sql, params, opts) => (await asApp(sql, params, opts)).error;

/** fn(owner) inside a transaction that is always rolled back, with `disable` ([table, trigger]) off inside it only. */
const ownerRolledBack = (fn, { disable = [], userId = SYSTEM_USER_ID } = {}) =>
  inTx(
    owner,
    userId,
    async (c) => {
      for (const [table, trigger] of disable) await c.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
      return fn(c);
    },
    { commit: false },
  );

/** Inserts one row of `table` from `cols` on `client`; returns its id. */
async function insertInto(client, table, cols) {
  const names = Object.keys(cols);
  const { rows } = await client.query(
    `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id::text AS id`,
    Object.values(cols),
  );
  return rows[0].id;
}

/** Withdraws a fixture request (as its maker), so no PENDING fixture outlives its test. */
async function withdraw(requestId, makerId = SYSTEM_USER_ID) {
  const { error } = await inTx(owner, makerId, (c) => c.query("UPDATE approval_request SET status = 'WITHDRAWN' WHERE id = $1", [requestId]));
  if (error) throw new Error(`withdraw: ${error.code}`);
}

// ---- Tariff rows

const cashKey = (service, doctorId = null) => ({ priceListId: cashId, serviceId: service.id, doctorId });

/** A CASH key on a new service. */
async function newKey(serviceOverrides) {
  return cashKey(await createService(prisma, serviceOverrides));
}

/** Inserts a tariff row as his_app. Resolves to { value: [{ id }], error }. */
function insertTariff({ key, amountPaise = 50_000, validFrom, validTo = null, lineId }) {
  return asApp(
    `INSERT INTO tariff (price_list_id, service_id, doctor_id, amount_paise, valid_from, valid_to, change_line_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id::text AS id`,
    [key.priceListId, key.serviceId, key.doctorId ?? null, amountPaise, validFrom, validTo, lineId],
  );
}

/** A row for `key` from `from`, backed by its own approved SET line. Returns { id, lineId }. */
async function addRow(key, { from = today, amountPaise = 50_000 } = {}) {
  const line = await approvedLineFixture(owner, { key, amountPaise, effectiveFrom: from });
  const { value, error } = await insertTariff({ key, amountPaise, validFrom: line.effectiveFrom, lineId: line.lineId });
  if (error) throw new Error(`addRow: ${error.code} ${error.message}`);
  return { id: value[0].id, lineId: line.lineId };
}

const setValidTo = (id, date) => asApp("UPDATE tariff SET valid_to = $2 WHERE id = $1", [id, date]);

/** Ends (or cancels) row `id` of `key` at `on`, through an approved line whose basis is the row. */
async function endRow(id, key, on) {
  await approvedLineFixture(owner, { key, action: "END", effectiveFrom: on, basisTariffId: id });
  const { error } = await setValidTo(id, on);
  if (error) throw new Error(`endRow: ${error.code} ${error.message}`);
}

const rowsOf = async (key) =>
  (
    await owner.query(
      `SELECT valid_from::text AS "from", valid_to::text AS "to", amount_paise::text AS amount FROM tariff
        WHERE price_list_id = $1 AND service_id = $2 AND doctor_id IS NOT DISTINCT FROM $3::uuid ORDER BY valid_from, created_at`,
      [key.priceListId, key.serviceId, key.doctorId ?? null],
    )
  ).rows;

// ---- Services and panels

const serviceCode = () => `T-${randomUUID().slice(0, 8).toUpperCase()}`;
const panelCode = () => `TL-${randomUUID().slice(0, 7).toUpperCase()}`;

const insertService = (f) =>
  asApp(
    `INSERT INTO billable_service (code, name, category, department_id, doctor_pricing, active, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id::text AS id`,
    [f.code, f.name, f.category, f.departmentId ?? null, f.doctorPricing ?? false, f.active ?? true, f.version ?? 0],
  );

const insertPanel = (f) =>
  asApp(
    `INSERT INTO price_list (code, name, payer_type, fallback_to_cash, active, version)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id::text AS id`,
    [f.code, f.name, f.payerType, f.fallbackToCash ?? false, f.active ?? true, f.version ?? 0],
  );

const serviceRow = async (id) =>
  (
    await owner.query(
      "SELECT code, name, category::text AS category, department_id::text AS department_id, doctor_pricing, active, version FROM billable_service WHERE id = $1",
      [id],
    )
  ).rows[0];

const panelRow = async (id) =>
  (await owner.query("SELECT code, name, payer_type::text AS payer_type, fallback_to_cash, active, version FROM price_list WHERE id = $1", [id])).rows[0];

/** The SERVICE_UPDATE line that keeps `s` as it is, with `changes` and `basisVersion`. */
const serviceUpdateLine = (s, changes = {}, basisVersion = 0) => ({
  op: "SERVICE_UPDATE",
  code: s.code,
  serviceId: s.id,
  basisVersion,
  name: s.name,
  category: s.category,
  departmentId: s.departmentId ?? null,
  doctorPricing: s.doctorPricing,
  ...changes,
});

/** An approved SERVICE_DEACTIVATE line for `s` at `basisVersion`, then the app's UPDATE. Resolves to the UPDATE's error, or null. */
async function deactivateService(s, basisVersion = 0) {
  await approvedCatalogueFixture(owner, [{ op: "SERVICE_DEACTIVATE", code: s.code, serviceId: s.id, basisVersion }]);
  return appError("UPDATE billable_service SET active = false, version = version + 1 WHERE id = $1", [s.id]);
}

/** An approved PRICE_LIST_DEACTIVATE line for `p` at `basisVersion`, then the app's UPDATE. Resolves to the UPDATE's error, or null. */
async function deactivatePanel(p, basisVersion = 0) {
  await approvedCatalogueFixture(owner, [{ op: "PRICE_LIST_DEACTIVATE", code: p.code, priceListId: p.id, basisVersion }]);
  return appError("UPDATE price_list SET active = false, version = version + 1 WHERE id = $1", [p.id]);
}

const HIS05 = (message) => (message ? { code: "HIS05", message } : { code: "HIS05" });
const HIS06 = (message) => (message ? { code: "HIS06", message } : { code: "HIS06" });

// =====================================================================

describe("tariff_no_overlap (exclusion constraint)", () => {
  it("exists with exactly this definition: Prisma ignores exclusion constraints, so the drift check would never notice it missing or changed", async () => {
    const { rows } = await owner.query(
      `SELECT contype, pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conname = 'tariff_no_overlap' AND conrelid = 'public.tariff'::regclass`,
    );
    expect(rows).toEqual([
      {
        contype: "x",
        def:
          "EXCLUDE USING gist (price_list_id WITH =, service_id WITH =, " +
          "COALESCE(doctor_id, '00000000-0000-0000-0000-000000000000'::uuid) WITH =, " +
          "daterange(valid_from, valid_to, '[)'::text) WITH &&)",
      },
    ]);
  });

  it("btree_gist, which it needs, is installed in public", async () => {
    const { rows } = await owner.query(
      "SELECT n.nspname AS schema FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'btree_gist'",
    );
    expect(rows).toEqual([{ schema: "public" }]);
  });

  it("two generic rows from the same day: 23P01", async () => {
    const key = await newKey();
    await addRow(key);
    const second = await approvedLineFixture(owner, { key });
    const { error } = await insertTariff({ key, validFrom: today, lineId: second.lineId });
    expect(error).toMatchObject({ code: "23P01", constraint: "tariff_no_overlap" });
    expect(await rowsOf(key)).toHaveLength(1);
  });

  it("two rows without a doctor whose ranges overlap from different days: 23P01 (NULL doctors are equal through the coalesce)", async () => {
    const key = await newKey();
    await addRow(key);
    const later = await approvedLineFixture(owner, { key, effectiveFrom: addDays(today, 5) });
    const { error } = await insertTariff({ key, validFrom: addDays(today, 5), lineId: later.lineId });
    expect(error).toMatchObject({ code: "23P01", constraint: "tariff_no_overlap" });
  });

  it("the same doctor overlapping: 23P01", async () => {
    const doctor = await createDoctor(prisma);
    const key = await newKey({ doctorPricing: true });
    const doctorKey = { ...key, doctorId: doctor.staffId };
    await addRow(doctorKey);
    const second = await approvedLineFixture(owner, { key: doctorKey, effectiveFrom: addDays(today, 1) });
    const { error } = await insertTariff({ key: doctorKey, validFrom: addDays(today, 1), lineId: second.lineId });
    expect(error).toMatchObject({ code: "23P01", constraint: "tariff_no_overlap" });
  });

  it("a doctor row over a generic row, another doctor, and another list are separate keys: allowed", async () => {
    const [d1, d2] = [await createDoctor(prisma), await createDoctor(prisma)];
    const service = await createService(prisma, { doctorPricing: true });
    const panel = await createPriceList(prisma);
    await addRow(cashKey(service));
    await addRow(cashKey(service, d1.staffId));
    await addRow(cashKey(service, d2.staffId));
    await addRow({ priceListId: panel.id, serviceId: service.id, doctorId: null });
    expect(await rowsOf(cashKey(service))).toHaveLength(1);
    expect(await rowsOf(cashKey(service, d1.staffId))).toHaveLength(1);
  });

  it("adjacent [a, b) and [b, open) are allowed: a row ends the day the next begins", async () => {
    const key = await newKey();
    const first = await addRow(key, { amountPaise: 10_000 });
    const b = addDays(today, 5);
    const line = await approvedLineFixture(owner, { key, amountPaise: 12_000, effectiveFrom: b, basisTariffId: first.id });
    expect((await setValidTo(first.id, b)).error).toBeNull();
    expect((await insertTariff({ key, amountPaise: 12_000, validFrom: b, lineId: line.lineId })).error).toBeNull();
    expect(await rowsOf(key)).toEqual([
      { from: today, to: b, amount: "10000" },
      { from: b, to: null, amount: "12000" },
    ]);
  });

  it("a void row [d, d) (a future price cancelled before it started) blocks nothing", async () => {
    const key = await newKey();
    const d = addDays(today, 3);
    const current = await addRow(key, { amountPaise: 10_000 });
    // A price scheduled from d ends the current row at d.
    const scheduledLine = await approvedLineFixture(owner, { key, amountPaise: 20_000, effectiveFrom: d, basisTariffId: current.id });
    expect((await setValidTo(current.id, d)).error).toBeNull();
    const scheduled = await insertTariff({ key, amountPaise: 20_000, validFrom: d, lineId: scheduledLine.lineId });
    expect(scheduled.error).toBeNull();
    // Replaced on its own date: cancelled (valid_to = valid_from), and a new row from d.
    const replacement = await approvedLineFixture(owner, { key, amountPaise: 30_000, effectiveFrom: d, basisTariffId: scheduled.value[0].id });
    expect((await setValidTo(scheduled.value[0].id, d)).error).toBeNull();
    expect((await insertTariff({ key, amountPaise: 30_000, validFrom: d, lineId: replacement.lineId })).error).toBeNull();
    expect(await rowsOf(key)).toEqual([
      { from: today, to: d, amount: "10000" },
      { from: d, to: d, amount: "20000" },
      { from: d, to: null, amount: "30000" },
    ]);
  });

  it("two transactions inserting overlapping rows: the second waits for the first, then gets 23P01 when it commits (the database stops it, not a lock)", async () => {
    const key = await newKey();
    const [l1, l2] = [await approvedLineFixture(owner, { key }), await approvedLineFixture(owner, { key })];
    const insert = (c, lineId) =>
      c.query(
        "INSERT INTO tariff (price_list_id, service_id, amount_paise, valid_from, change_line_id) VALUES ($1, $2, 50000, $3, $4)",
        [key.priceListId, key.serviceId, today, lineId],
      );
    const c1 = new pg.Client({ connectionString: testDb().appUrl });
    const c2 = new pg.Client({ connectionString: testDb().appUrl });
    await c1.connect();
    await c2.connect();
    try {
      for (const c of [c1, c2]) {
        await c.query("BEGIN");
        await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      }
      const pid2 = (await c2.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      await insert(c1, l1.lineId);
      const second = insert(c2, l2.lineId).then(
        () => null,
        (e) => e,
      );
      // Wait until the second insert is blocked behind the first transaction.
      let blocked = false;
      for (let i = 0; i < 250 && !blocked; i++) {
        const { rows } = await owner.query("SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked", [pid2]);
        blocked = rows[0].blocked;
        if (!blocked) await new Promise((r) => setTimeout(r, 20));
      }
      expect(blocked).toBe(true);
      await c1.query("COMMIT");
      const err = await second;
      expect(err).toMatchObject({ code: "23P01", constraint: "tariff_no_overlap" });
      await c2.query("ROLLBACK");
    } finally {
      await c1.end();
      await c2.end();
    }
    expect(await rowsOf(key)).toHaveLength(1);
  });
});

describe("tariff_before_write (HIS05)", () => {
  it("an INSERT backed by no line, or by a line that says another amount, date, list, service or doctor, is HIS05; the matching row is accepted", async () => {
    const key = await newKey({ doctorPricing: true });
    const other = await createService(prisma);
    const panel = await createPriceList(prisma);
    const doctor = await createDoctor(prisma);
    const d = addDays(today, 1);
    const line = await approvedLineFixture(owner, { key, amountPaise: 12_345, effectiveFrom: d });
    const row = (over = {}) => insertTariff({ key, amountPaise: 12_345, validFrom: d, lineId: line.lineId, ...over });
    const refused = HIS05("a tariff row needs an approved change line that says the same, for an active service and list");
    expect((await row({ lineId: randomUUID() })).error).toMatchObject(refused);
    expect((await row({ amountPaise: 12_346 })).error).toMatchObject(refused);
    expect((await row({ validFrom: addDays(today, 2) })).error).toMatchObject(refused);
    expect((await row({ key: { ...key, priceListId: panel.id } })).error).toMatchObject(refused);
    expect((await row({ key: { ...key, serviceId: other.id } })).error).toMatchObject(refused);
    expect((await row({ key: { ...key, doctorId: doctor.staffId } })).error).toMatchObject(refused);
    expect(await rowsOf(key)).toEqual([]);
    expect((await row()).error).toBeNull();
    expect(await rowsOf(key)).toEqual([{ from: d, to: null, amount: "12345" }]);
  });

  it("an INSERT backed by a PENDING, WITHDRAWN or REJECTED line, or by an END line, is HIS05", async () => {
    const key = await newKey();
    const pending = await approvedLineFixture(owner, { key, status: "PENDING" });
    expect((await insertTariff({ key, validFrom: today, lineId: pending.lineId })).error).toMatchObject(HIS05());
    await withdraw(pending.requestId);
    expect((await insertTariff({ key, validFrom: today, lineId: pending.lineId })).error).toMatchObject(HIS05());
    const rejected = await approvedLineFixture(owner, { key, status: "REJECTED" });
    expect((await insertTariff({ key, validFrom: today, lineId: rejected.lineId })).error).toMatchObject(HIS05());
    const end = await approvedLineFixture(owner, { key, action: "END" });
    expect((await insertTariff({ key, validFrom: today, lineId: end.lineId })).error).toMatchObject(HIS05());
    expect(await rowsOf(key)).toEqual([]);
  });

  it("a new row is open-ended: an INSERT with valid_to set is HIS05", async () => {
    const key = await newKey();
    const line = await approvedLineFixture(owner, { key });
    const { error } = await insertTariff({ key, validFrom: today, validTo: addDays(today, 5), lineId: line.lineId });
    expect(error).toMatchObject(HIS05("a new tariff row is open-ended"));
  });

  it("valid_to is set once: a second end, even one an approved line backs, is HIS05, and so is a reset to NULL", async () => {
    const key = await newKey();
    const row = await addRow(key);
    await approvedLineFixture(owner, { key, action: "END", effectiveFrom: addDays(today, 5), basisTariffId: row.id });
    await approvedLineFixture(owner, { key, action: "END", effectiveFrom: addDays(today, 6), basisTariffId: row.id });
    expect((await setValidTo(row.id, addDays(today, 5))).error).toBeNull();
    expect((await setValidTo(row.id, addDays(today, 6))).error).toMatchObject(HIS05("valid_to is set once, from empty"));
    expect((await setValidTo(row.id, null)).error).toMatchObject(HIS05("valid_to is set once, from empty"));
    expect(await rowsOf(key)).toEqual([{ from: today, to: addDays(today, 5), amount: "50000" }]);
  });

  it("a price cannot end in the past", async () => {
    const key = await newKey();
    const row = await addRow(key);
    expect((await setValidTo(row.id, addDays(today, -1))).error).toMatchObject(HIS05("a price cannot end in the past"));
  });

  it("a price already in force cannot be cancelled (valid_to = valid_from), even with an approved line; a future one can", async () => {
    const key = await newKey();
    const current = await addRow(key);
    await approvedLineFixture(owner, { key, action: "END", effectiveFrom: today, basisTariffId: current.id });
    expect((await setValidTo(current.id, today)).error).toMatchObject(HIS05("only a price not yet in force can be cancelled"));

    const futureKey = await newKey();
    const future = await addRow(futureKey, { from: addDays(today, 4) });
    await endRow(future.id, futureKey, addDays(today, 4));
    expect(await rowsOf(futureKey)).toEqual([{ from: addDays(today, 4), to: addDays(today, 4), amount: "50000" }]);
  });

  it("ending a row needs an APPROVED line whose basis is the row and whose date is the new valid_to", async () => {
    const key = await newKey();
    const otherKey = await newKey();
    const row = await addRow(key);
    const other = await addRow(otherKey);
    const d = addDays(today, 7);
    const refused = HIS05("ending a tariff row needs an approved change line");
    expect((await setValidTo(row.id, d)).error).toMatchObject(refused); // no line
    await approvedLineFixture(owner, { key, action: "END", effectiveFrom: addDays(today, 8), basisTariffId: row.id });
    expect((await setValidTo(row.id, d)).error).toMatchObject(refused); // another date
    const pending = await approvedLineFixture(owner, { key, action: "END", effectiveFrom: d, basisTariffId: row.id, status: "PENDING" });
    expect((await setValidTo(row.id, d)).error).toMatchObject(refused); // not approved
    await withdraw(pending.requestId);
    await approvedLineFixture(owner, { key: otherKey, action: "END", effectiveFrom: d, basisTariffId: other.id });
    expect((await setValidTo(row.id, d)).error).toMatchObject(refused); // another row's basis
    await approvedLineFixture(owner, { key, action: "SET", amountPaise: 60_000, effectiveFrom: d, basisTariffId: row.id });
    expect((await setValidTo(row.id, d)).error).toBeNull(); // a SET line ends the row it replaces
  });

  it("a submitted tariff change cannot gain lines (tariff_change_line_frozen); an unsubmitted one can", async () => {
    const key = await newKey();
    const addLine = (changeId, lineNo) =>
      asApp(
        `INSERT INTO tariff_change_line (tariff_change_id, line_no, price_list_id, service_id, action, amount_paise)
         VALUES ($1, $2, $3, $4, 'SET', 100)`,
        [changeId, lineNo, key.priceListId, key.serviceId],
      );
    const approved = await approvedLineFixture(owner, { key });
    expect((await addLine(approved.changeId, 2)).error).toMatchObject(HIS05("a submitted tariff change cannot gain lines"));
    const pending = await approvedLineFixture(owner, { key, status: "PENDING" });
    expect((await addLine(pending.changeId, 2)).error).toMatchObject(HIS05("a submitted tariff change cannot gain lines"));
    await withdraw(pending.requestId);
    // Control: before its request exists, a change takes lines (rolled back: a change without a request is not left behind).
    const draft = await inTx(
      app,
      SYSTEM_USER_ID,
      async (c) => {
        const changeId = await insertInto(c, "tariff_change", { effective_from: today, reason: "REVISION", source: "FORM", line_count: 2 });
        for (const lineNo of [1, 2]) {
          await c.query(
            "INSERT INTO tariff_change_line (tariff_change_id, line_no, price_list_id, service_id, action, amount_paise) VALUES ($1, $2, $3, $4, 'SET', 100)",
            [changeId, lineNo, key.priceListId, key.serviceId],
          );
        }
      },
      { commit: false },
    );
    expect(draft.error).toBeNull();
  });

  it("a new row needs its service and its list still active: an approved line for a service or panel deactivated since is HIS05", async () => {
    const service = await createService(prisma);
    const key = cashKey(service);
    const line = await approvedLineFixture(owner, { key });
    expect(await deactivateService(service)).toBeNull();
    const refused = HIS05("a tariff row needs an approved change line that says the same, for an active service and list");
    expect((await insertTariff({ key, validFrom: today, lineId: line.lineId })).error).toMatchObject(refused);

    const panel = await createPriceList(prisma);
    const panelKey = { priceListId: panel.id, serviceId: (await createService(prisma)).id };
    const panelLine = await approvedLineFixture(owner, { key: panelKey });
    expect(await deactivatePanel(panel)).toBeNull();
    expect((await insertTariff({ key: panelKey, validFrom: today, lineId: panelLine.lineId })).error).toMatchObject(refused);
  });
});

describe("billable_service_before_write (HIS06)", () => {
  it("an INSERT with no line, a PENDING or REJECTED line, a line that says another name, category, department or doctor_pricing, or a PRICE_LIST_CREATE line of the code is HIS06", async () => {
    const dept = await createDepartment(prisma);
    // A code both a service and a panel may have, for the PRICE_LIST_CREATE case.
    const code = `TX-${randomUUID().slice(0, 6).toUpperCase()}`;
    const fields = { code, name: `Service ${code}`, category: "PROCEDURE", departmentId: dept.id, doctorPricing: true };
    const refused = HIS06("a service needs an approved catalogue line that creates it");
    expect((await insertService(fields)).error).toMatchObject(refused);
    const pending = await approvedCatalogueFixture(owner, [{ op: "SERVICE_CREATE", ...fields }], { status: "PENDING" });
    expect((await insertService(fields)).error).toMatchObject(refused);
    await withdraw(pending.requestId);
    await approvedCatalogueFixture(owner, [{ op: "SERVICE_CREATE", ...fields }], { status: "REJECTED" });
    expect((await insertService(fields)).error).toMatchObject(refused);
    for (const differs of [{ name: `Other ${code}` }, { category: "OTHER" }, { departmentId: null }, { doctorPricing: false }]) {
      await approvedCatalogueFixture(owner, [{ op: "SERVICE_CREATE", ...fields, ...differs }]);
      expect((await insertService(fields)).error, JSON.stringify(differs)).toMatchObject(refused);
    }
    await approvedCatalogueFixture(owner, [{ op: "PRICE_LIST_CREATE", code, name: fields.name, payerType: "CORPORATE", fallbackToCash: false }]);
    expect((await insertService(fields)).error).toMatchObject(refused);
    expect((await owner.query("SELECT count(*)::int AS n FROM billable_service WHERE code = $1", [code])).rows[0].n).toBe(0);
  });

  it("an INSERT a matching approved line backs is stored with version 0 and active, whatever the INSERT said", async () => {
    const code = serviceCode();
    const fields = { code, name: `Service ${code}`, category: "CONSULTATION", doctorPricing: true };
    await approvedCatalogueFixture(owner, [{ op: "SERVICE_CREATE", ...fields }]);
    const { value, error } = await insertService({ ...fields, active: false, version: 7 });
    expect(error).toBeNull();
    expect(await serviceRow(value[0].id)).toEqual({
      code,
      name: fields.name,
      category: "CONSULTATION",
      department_id: null,
      doctor_pricing: true,
      active: true,
      version: 0,
    });
  });

  it("an UPDATE with no line, with a line on another basis_version, or that does not move version by exactly one is HIS06; the matching one is accepted", async () => {
    const s = await createService(prisma);
    const update = (set, params = []) => appError(`UPDATE billable_service SET ${set} WHERE id = $1`, [s.id, ...params]);
    const unbacked = HIS06("a service changes only as an approved catalogue line says");
    const versionRule = HIS06("a service keeps its id and code, and each change moves version by one");
    expect(await update("name = $2, version = version + 1", ["Renamed A"])).toMatchObject(unbacked);
    await approvedCatalogueFixture(owner, [serviceUpdateLine(s, { name: "Renamed A" }, 1)]);
    expect(await update("name = $2, version = version + 1", ["Renamed A"])).toMatchObject(unbacked);
    await approvedCatalogueFixture(owner, [serviceUpdateLine(s, { name: "Renamed B" }, 0)]);
    expect(await update("name = $2", ["Renamed B"])).toMatchObject(versionRule);
    expect(await update("name = $2, version = version + 2", ["Renamed B"])).toMatchObject(versionRule);
    expect(await update("name = $2, category = 'OTHER', version = version + 1", ["Renamed B"])).toMatchObject(unbacked);
    expect(await update("name = $2, version = version + 1", ["Renamed B"])).toBeNull();
    expect(await serviceRow(s.id)).toMatchObject({ name: "Renamed B", version: 1, active: true });
  });

  it("the same approved line applied a second time is HIS06: the version has moved past its basis", async () => {
    const s = await createService(prisma);
    await approvedCatalogueFixture(owner, [serviceUpdateLine(s, { name: "Applied once" }, 0)]);
    const apply = () => appError("UPDATE billable_service SET name = 'Applied once', version = version + 1 WHERE id = $1", [s.id]);
    expect(await apply()).toBeNull();
    expect(await apply()).toMatchObject(HIS06("a service changes only as an approved catalogue line says"));
    expect(await serviceRow(s.id)).toMatchObject({ name: "Applied once", version: 1 });
  });

  it("a service keeps its code: 42501 for the app (no grant), HIS06 for the owner", async () => {
    const s = await createService(prisma);
    expect(await appError("UPDATE billable_service SET code = $2, version = version + 1 WHERE id = $1", [s.id, serviceCode()])).toMatchObject({ code: "42501" });
    const asOwner = await inTx(owner, SYSTEM_USER_ID, (c) => c.query("UPDATE billable_service SET code = $2, version = version + 1 WHERE id = $1", [s.id, serviceCode()]));
    expect(asOwner.error).toMatchObject(HIS06("a service keeps its id and code, and each change moves version by one"));
  });

  it("a deactivated service never changes again, even with an approved line at its new version", async () => {
    const s = await createService(prisma);
    expect(await deactivateService(s)).toBeNull();
    expect(await serviceRow(s.id)).toMatchObject({ active: false, version: 1 });
    await approvedCatalogueFixture(owner, [serviceUpdateLine(s, { name: "Back again" }, 1)]);
    const frozen = HIS06("a deactivated service does not change");
    expect(await appError("UPDATE billable_service SET name = 'Back again', version = version + 1 WHERE id = $1", [s.id])).toMatchObject(frozen);
    expect(await appError("UPDATE billable_service SET active = true, version = version + 1 WHERE id = $1", [s.id])).toMatchObject(frozen);
  });

  it("a deactivation while the service has a current price, or a future one in any list, is HIS06", async () => {
    const pricesFirst = HIS06("end the service's prices before deactivating it");
    const current = await createService(prisma);
    await addRow(cashKey(current));
    expect(await deactivateService(current)).toMatchObject(pricesFirst);

    const future = await createService(prisma);
    const panel = await createPriceList(prisma);
    await addRow({ priceListId: panel.id, serviceId: future.id }, { from: addDays(today, 10) });
    expect(await deactivateService(future)).toMatchObject(pricesFirst);

    const ending = await createService(prisma); // ends in the future: still in force today
    const row = await addRow(cashKey(ending));
    await endRow(row.id, cashKey(ending), addDays(today, 2));
    expect(await deactivateService(ending)).toMatchObject(pricesFirst);
    for (const s of [current, future, ending]) expect((await serviceRow(s.id)).active, s.code).toBe(true);
  });

  it("a deactivation with only ended and void rows is allowed", async () => {
    // A row that has ended (valid_to today or earlier) started on an earlier
    // day, which the database clock and tariff_valid_from_not_past never allow
    // now, so it is written with the tariff triggers off (stamps included), then
    // they are back on, all inside one rolled-back transaction.
    const s = await createService(prisma);
    const panel = await createPriceList(prisma);
    const d = addDays(today, 4);
    const { value, error } = await ownerRolledBack(async (c) => {
      // [from, to) in days from today, in CASH and in a panel: one ended today, one ended 3 days ago.
      const ended = [
        [-30, 0, cashId],
        [-10, -3, panel.id],
      ];
      for (const row of ended) row.push((await approvedLineFixture(c, { key: { priceListId: row[2], serviceId: s.id }, inTransaction: true })).lineId);
      await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      await c.query("ALTER TABLE tariff DISABLE TRIGGER USER");
      for (const [from, to, priceListId, lineId] of ended) {
        await c.query(
          `INSERT INTO tariff (price_list_id, service_id, amount_paise, valid_from, valid_to, change_line_id, created_at)
           VALUES ($1, $2, 100, $3::date, $4::date, $5, now() - make_interval(days => $6::int))`,
          [priceListId, s.id, addDays(today, from), addDays(today, to), lineId, -from],
        );
      }
      await c.query("ALTER TABLE tariff ENABLE TRIGGER USER");
      // A void row, through the real path: scheduled for d, then cancelled on its own date.
      const scheduled = await approvedLineFixture(c, { key: cashKey(s), effectiveFrom: d, inTransaction: true });
      const voidId = await insertInto(c, "tariff", { price_list_id: cashId, service_id: s.id, amount_paise: 50_000, valid_from: d, change_line_id: scheduled.lineId });
      await approvedLineFixture(c, { key: cashKey(s), action: "END", effectiveFrom: d, basisTariffId: voidId, inTransaction: true });
      await c.query("UPDATE tariff SET valid_to = $2 WHERE id = $1", [voidId, d]);
      await approvedCatalogueFixture(c, [{ op: "SERVICE_DEACTIVATE", code: s.code, serviceId: s.id, basisVersion: 0 }], { inTransaction: true });
      await c.query("UPDATE billable_service SET active = false, version = version + 1 WHERE id = $1", [s.id]);
      const rows = await c.query("SELECT valid_from::text AS f, valid_to::text AS t FROM tariff WHERE service_id = $1 ORDER BY valid_from", [s.id]);
      const after = await c.query("SELECT active, version FROM billable_service WHERE id = $1", [s.id]);
      return { rows: rows.rows, after: after.rows[0] };
    });
    expect(error).toBeNull();
    expect(value.rows).toEqual([
      { f: addDays(today, -30), t: today },
      { f: addDays(today, -10), t: addDays(today, -3) },
      { f: d, t: d },
    ]);
    expect(value.after).toEqual({ active: false, version: 1 });
  });

  it("doctor pricing cannot be turned off while a future doctor-specific price exists; with only generic prices it can", async () => {
    const s = await createService(prisma, { doctorPricing: true });
    const doctor = await createDoctor(prisma);
    await addRow(cashKey(s));
    await addRow(cashKey(s, doctor.staffId), { from: addDays(today, 2) });
    await approvedCatalogueFixture(owner, [serviceUpdateLine(s, { doctorPricing: false }, 0)]);
    const off = (id) => appError("UPDATE billable_service SET doctor_pricing = false, version = version + 1 WHERE id = $1", [id]);
    expect(await off(s.id)).toMatchObject(HIS06("end the doctor-specific prices before turning doctor pricing off"));

    const generic = await createService(prisma, { doctorPricing: true });
    await addRow(cashKey(generic));
    await approvedCatalogueFixture(owner, [serviceUpdateLine(generic, { doctorPricing: false }, 0)]);
    expect(await off(generic.id)).toBeNull();
    expect(await serviceRow(generic.id)).toMatchObject({ doctor_pricing: false, version: 1, active: true });
  });
});

describe("price_list_before_write (HIS06)", () => {
  const neverCash = HIS06("a panel needs an approved catalogue line that creates it; CASH is never created");

  it("a CASH list is never inserted: without a line, and with an approved one (its own CHECK refuses a CASH line, so that CHECK is dropped inside a rolled-back transaction)", async () => {
    const code = panelCode();
    expect((await insertPanel({ code, name: "Second cash", payerType: "CASH" })).error).toMatchObject(neverCash);
    const { error } = await ownerRolledBack(async (c) => {
      await c.query("ALTER TABLE catalogue_change_line DROP CONSTRAINT catalogue_change_line_shape");
      await approvedCatalogueFixture(c, [{ op: "PRICE_LIST_CREATE", code, name: "Second cash", payerType: "CASH", fallbackToCash: false }], {
        inTransaction: true,
      });
      await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      await c.query("INSERT INTO price_list (code, name, payer_type) VALUES ($1, 'Second cash', 'CASH')", [code]);
    });
    expect(error).toMatchObject(neverCash);
  });

  it("a panel INSERT with no line, a PENDING line, or a line that says another name, payer type or fallback is HIS06; the matching one is stored with version 0 and active", async () => {
    const code = panelCode();
    const fields = { code, name: `Panel ${code}`, payerType: "TPA", fallbackToCash: true };
    expect((await insertPanel(fields)).error).toMatchObject(neverCash);
    const pending = await approvedCatalogueFixture(owner, [{ op: "PRICE_LIST_CREATE", ...fields }], { status: "PENDING" });
    expect((await insertPanel(fields)).error).toMatchObject(neverCash);
    await withdraw(pending.requestId);
    for (const differs of [{ name: `Other ${code}` }, { payerType: "INSURER" }, { fallbackToCash: false }]) {
      await approvedCatalogueFixture(owner, [{ op: "PRICE_LIST_CREATE", ...fields, ...differs }]);
      expect((await insertPanel(fields)).error, JSON.stringify(differs)).toMatchObject(neverCash);
    }
    await approvedCatalogueFixture(owner, [{ op: "PRICE_LIST_CREATE", ...fields }]);
    const { value, error } = await insertPanel({ ...fields, active: false, version: 4 });
    expect(error).toBeNull();
    expect(await panelRow(value[0].id)).toEqual({ code, name: fields.name, payer_type: "TPA", fallback_to_cash: true, active: true, version: 0 });
  });

  it("CASH is never deactivated, even with an approved line", async () => {
    const onlyPanels = HIS06("a price list changes only by deactivating an active panel");
    expect(await appError("UPDATE price_list SET active = false, version = version + 1 WHERE id = $1", [cashId])).toMatchObject(onlyPanels);
    const { error } = await ownerRolledBack(async (c) => {
      await approvedCatalogueFixture(c, [{ op: "PRICE_LIST_DEACTIVATE", code: "CASH", priceListId: cashId, basisVersion: 0 }], { inTransaction: true });
      await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      await c.query("UPDATE price_list SET active = false, version = version + 1 WHERE id = $1", [cashId]);
    });
    expect(error).toMatchObject(onlyPanels);
    expect(await panelRow(cashId)).toMatchObject({ active: true, version: 0 });
  });

  it("a panel with a current price, or a future one, cannot be deactivated; with none it can, once", async () => {
    const pricesFirst = HIS06("end the panel's prices before deactivating it");
    const current = await createPriceList(prisma);
    await addRow({ priceListId: current.id, serviceId: (await createService(prisma)).id });
    expect(await deactivatePanel(current)).toMatchObject(pricesFirst);
    const future = await createPriceList(prisma);
    await addRow({ priceListId: future.id, serviceId: (await createService(prisma)).id }, { from: addDays(today, 3) });
    expect(await deactivatePanel(future)).toMatchObject(pricesFirst);

    const empty = await createPriceList(prisma);
    expect(await deactivatePanel(empty)).toBeNull();
    expect(await panelRow(empty.id)).toMatchObject({ active: false, version: 1 });
    expect(await deactivatePanel(empty, 1)).toMatchObject(HIS06("a price list changes only by deactivating an active panel"));
  });

  it("an UPDATE that keeps active true, does not move version by one, or changes anything else is HIS06", async () => {
    const p = await createPriceList(prisma);
    await approvedCatalogueFixture(owner, [{ op: "PRICE_LIST_DEACTIVATE", code: p.code, priceListId: p.id, basisVersion: 0 }]);
    const onlyPanels = HIS06("a price list changes only by deactivating an active panel");
    const shape = HIS06("a deactivation changes only active, and moves version by one");
    expect(await appError("UPDATE price_list SET version = version + 1 WHERE id = $1", [p.id])).toMatchObject(onlyPanels);
    expect(await appError("UPDATE price_list SET active = true WHERE id = $1", [p.id])).toMatchObject(onlyPanels);
    expect(await appError("UPDATE price_list SET active = false WHERE id = $1", [p.id])).toMatchObject(shape);
    expect(await appError("UPDATE price_list SET active = false, version = version + 2 WHERE id = $1", [p.id])).toMatchObject(shape);
    const renamed = await inTx(owner, SYSTEM_USER_ID, (c) =>
      c.query("UPDATE price_list SET active = false, version = version + 1, name = 'Renamed panel' WHERE id = $1", [p.id]),
    );
    expect(renamed.error).toMatchObject(shape);
    expect(await panelRow(p.id)).toMatchObject({ active: true, version: 0 });
  });

  it("a panel deactivated without an approved line for its version is HIS06", async () => {
    const p = await createPriceList(prisma);
    const unbacked = HIS06("a panel is deactivated only as an approved catalogue line says");
    expect(await appError("UPDATE price_list SET active = false, version = version + 1 WHERE id = $1", [p.id])).toMatchObject(unbacked);
    await approvedCatalogueFixture(owner, [{ op: "PRICE_LIST_DEACTIVATE", code: p.code, priceListId: p.id, basisVersion: 1 }]);
    expect(await appError("UPDATE price_list SET active = false, version = version + 1 WHERE id = $1", [p.id])).toMatchObject(unbacked);
  });
});

describe("catalogue_change_line_frozen (HIS06)", () => {
  it("a submitted catalogue change cannot gain lines; an unsubmitted one can", async () => {
    const addLine = (c, changeId, lineNo) =>
      c.query(
        "INSERT INTO catalogue_change_line (catalogue_change_id, line_no, op, code, name, category, doctor_pricing) VALUES ($1, $2, 'SERVICE_CREATE', $3, 'Late line', 'OTHER', false)",
        [changeId, lineNo, serviceCode()],
      );
    const approved = await approvedCatalogueFixture(owner, [{ op: "SERVICE_CREATE", code: serviceCode(), name: "Early line", category: "OTHER", doctorPricing: false }]);
    expect((await inTx(app, SYSTEM_USER_ID, (c) => addLine(c, approved.changeId, 2))).error).toMatchObject(
      HIS06("a submitted catalogue change cannot gain lines"),
    );
    const draft = await inTx(
      app,
      SYSTEM_USER_ID,
      async (c) => {
        const changeId = await insertInto(c, "catalogue_change", { source: "FORM", line_count: 2 });
        await addLine(c, changeId, 1);
        await addLine(c, changeId, 2);
      },
      { commit: false },
    );
    expect(draft.error).toBeNull();
  });
});

describe("CHECKs (23514)", () => {
  /** Inserts a tariff change (and its line, when given) as the app, rolled back. Resolves to the error, or null. */
  const tryChange = async (change, line) =>
    (
      await inTx(
        app,
        SYSTEM_USER_ID,
        async (c) => {
          const changeId = await insertInto(c, "tariff_change", { effective_from: today, reason: "REVISION", source: "FORM", line_count: 1, ...change });
          if (line) await insertInto(c, "tariff_change_line", { tariff_change_id: changeId, line_no: 1, ...line });
        },
        { commit: false },
      )
    ).error;

  it("tariff_change: starts today .. today + 366 by the database clock", async () => {
    const window = { code: "23514", constraint: "tariff_change_effective_window" };
    expect(await tryChange({ effective_from: addDays(today, -1) })).toMatchObject(window);
    expect(await tryChange({ effective_from: addDays(today, 367) })).toMatchObject(window);
    expect(await tryChange({ effective_from: today })).toBeNull();
    expect(await tryChange({ effective_from: addDays(today, 366) })).toBeNull();
  });

  it.each([
    ["OTHER without a note", { reason: "OTHER" }, "tariff_change_note"],
    ["a note with a bidi mark", { note: `Revised ${BIDI}desivered` }, "tariff_change_note"],
    ["a CSV change without a file hash", { source: "CSV", file_name: "prices.csv" }, "tariff_change_source_shape"],
    ["a form change with a file name", { file_name: "prices.csv" }, "tariff_change_source_shape"],
    ["a form change with a file hash", { file_sha256: "a".repeat(64) }, "tariff_change_source_shape"],
    ["an upper-case file hash", { source: "CSV", file_sha256: "A".repeat(64) }, "tariff_change_source_shape"],
    ["a file name with a line break", { source: "CSV", file_sha256: "a".repeat(64), file_name: "prices\n.csv" }, "tariff_change_source_shape"],
    ["0 lines", { line_count: 0 }, "tariff_change_line_count"],
    ["1,001 lines", { line_count: 1001 }, "tariff_change_line_count"],
  ])("tariff_change refuses %s", async (_label, change, constraint) => {
    expect(await tryChange(change)).toMatchObject({ code: "23514", constraint });
  });

  it("tariff_change accepts OTHER with a note, and a CSV change with its hash and file name", async () => {
    expect(await tryChange({ reason: "OTHER", note: "Rounded to whole rupees" })).toBeNull();
    expect(await tryChange({ source: "CSV", file_sha256: "a".repeat(64), file_name: "prices.csv" })).toBeNull();
  });

  describe("tariff_change_line", () => {
    let service;
    beforeAll(async () => {
      service = await createService(prisma, { doctorPricing: true });
    });
    const line = (over) => ({ price_list_id: cashId, service_id: service.id, action: "SET", amount_paise: 100, ...over });

    it.each([
      ["an amount of -1", { amount_paise: -1 }, "tariff_change_line_amount"],
      ["an amount of 1e9 + 1", { amount_paise: 1_000_000_001 }, "tariff_change_line_amount"],
      ["a SET line without an amount", { amount_paise: null }, "tariff_change_line_amount"],
      ["an END line with an amount", { action: "END" }, "tariff_change_line_amount"],
      ["a basis amount of -1", { basis_amount_paise: -1 }, "tariff_change_line_amount"],
      ["a doctor id that is the nil uuid", { doctor_id: NIL }, "tariff_change_line_doctor_not_nil"],
      ["line 0", { line_no: 0 }, "tariff_change_line_numbers"],
      ["CSV row 1 (the header)", { source_row: 1 }, "tariff_change_line_numbers"],
    ])("refuses %s", async (_label, over, constraint) => {
      expect(await tryChange({}, line(over))).toMatchObject({ code: "23514", constraint });
    });

    it("accepts 0 and 1e9 paise, and an END line without an amount", async () => {
      expect(await tryChange({}, line({ amount_paise: 0 }))).toBeNull();
      expect(await tryChange({}, line({ amount_paise: 1_000_000_000 }))).toBeNull();
      expect(await tryChange({}, line({ action: "END", amount_paise: null }))).toBeNull();
    });
  });

  describe("tariff (behind tariff_before_write, which refuses first: tried with it off, rolled back)", () => {
    const tryTariff = async (over) =>
      (
        await ownerRolledBack(
          async (c) => {
            const key = { priceListId: cashId, serviceId: (await createServiceIn(c)).id };
            const line = await approvedLineFixture(c, { key, inTransaction: true });
            await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
            await insertInto(c, "tariff", {
              price_list_id: key.priceListId,
              service_id: key.serviceId,
              amount_paise: 100,
              valid_from: today,
              change_line_id: line.lineId,
              ...over,
            });
          },
          { disable: [["tariff", "tariff_before_write"]] },
        )
      ).error;

    it.each([
      ["an amount of -1", { amount_paise: -1 }, "tariff_amount_range"],
      ["an amount of 1e9 + 1", { amount_paise: 1_000_000_001 }, "tariff_amount_range"],
      ["a start yesterday (no backdating)", { valid_from: "__yesterday" }, "tariff_valid_from_not_past"],
      ["a doctor id that is the nil uuid (it means no doctor in tariff_no_overlap)", { doctor_id: NIL }, "tariff_doctor_not_nil"],
      ["an end before the start", { valid_from: "__tomorrow", valid_to: "__today" }, "tariff_valid_order"],
    ])("refuses %s", async (_label, over, constraint) => {
      const dates = { __yesterday: addDays(today, -1), __today: today, __tomorrow: addDays(today, 1) };
      const resolved = Object.fromEntries(Object.entries(over).map(([k, v]) => [k, dates[v] ?? v]));
      expect(await tryTariff(resolved)).toMatchObject({ code: "23514", constraint });
    });

    it("accepts a row from today (the control for the refusals above)", async () => {
      expect(await tryTariff({})).toBeNull();
    });
  });

  describe("billable_service and price_list (behind their triggers: tried with them off, rolled back)", () => {
    const tryService = async (over) =>
      (
        await ownerRolledBack(
          (c) => insertInto(c, "billable_service", { code: serviceCode(), name: "Checked service", category: "OTHER", ...over }),
          { disable: [["billable_service", "billable_service_before_write"]] },
        )
      ).error;
    const tryPanel = async (sql, params) =>
      (await ownerRolledBack((c) => c.query(sql, params), { disable: [["price_list", "price_list_before_write"]] })).error;

    it.each([
      ["a lower-case code", { code: "t-lower" }, "billable_service_code_shape"],
      ["a code starting with a hyphen", { code: "-T1" }, "billable_service_code_shape"],
      ["a name with a bidi mark", { name: `Blood ${BIDI}test` }, "billable_service_name_clean"],
      ["a name starting with =", { name: "=HYPERLINK(x)" }, "billable_service_name_clean"],
      ["a name with a double space", { name: "Blood  test" }, "billable_service_name_clean"],
      ["a negative version", { version: -1 }, "billable_service_version_nonneg"],
    ])("billable_service refuses %s", async (_label, over, constraint) => {
      expect(await tryService(over)).toMatchObject({ code: "23514", constraint });
    });

    it("billable_service accepts a clean row (the control)", async () => {
      expect(await tryService({})).toBeNull();
    });

    it("the CASH list never falls back and is never inactive (price_list_cash_shape)", async () => {
      const shape = { code: "23514", constraint: "price_list_cash_shape" };
      expect(await tryPanel("UPDATE price_list SET fallback_to_cash = true WHERE id = $1", [cashId])).toMatchObject(shape);
      expect(await tryPanel("UPDATE price_list SET active = false WHERE id = $1", [cashId])).toMatchObject(shape);
    });

    it.each([
      ["a lower-case code", "tl-lower", "Checked panel", "price_list_code_shape"],
      ["a code starting with a digit", "1PANEL", "Checked panel", "price_list_code_shape"],
      ["a name starting with =", "TL-CHECKED", "=1+2", "price_list_name_clean"],
      ["a name with a bidi mark", "TL-CHECKED", `Panel ${BIDI}x`, "price_list_name_clean"],
    ])("price_list refuses %s", async (_label, code, name, constraint) => {
      const sql = "INSERT INTO price_list (code, name, payer_type) VALUES ($1, $2, 'CORPORATE')";
      expect(await tryPanel(sql, [code, name])).toMatchObject({ code: "23514", constraint });
      expect(await tryPanel(sql, ["TL-CHECKED", "Checked panel"])).toBeNull();
    });
  });

  describe("catalogue_change and catalogue_change_line", () => {
    let service;
    beforeAll(async () => {
      service = await createService(prisma);
    });
    const tryLine = async (lineCols, change = {}) =>
      (
        await inTx(
          app,
          SYSTEM_USER_ID,
          async (c) => {
            const changeId = await insertInto(c, "catalogue_change", { source: "FORM", line_count: 1, ...change });
            if (lineCols) await insertInto(c, "catalogue_change_line", { catalogue_change_id: changeId, line_no: 1, ...lineCols });
          },
          { commit: false },
        )
      ).error;
    const create = { op: "SERVICE_CREATE", code: "T-CHECKED", name: "Checked service", category: "OTHER", doctor_pricing: false };
    const valid = () => ({
      SERVICE_CREATE: create,
      SERVICE_UPDATE: { op: "SERVICE_UPDATE", code: service.code, service_id: service.id, basis_version: 0, name: "Renamed", category: "OTHER", doctor_pricing: false },
      SERVICE_DEACTIVATE: { op: "SERVICE_DEACTIVATE", code: service.code, service_id: service.id, basis_version: 0 },
      PRICE_LIST_CREATE: { op: "PRICE_LIST_CREATE", code: "TL-CHECKED", name: "Checked panel", payer_type: "INSURER", fallback_to_cash: false },
      PRICE_LIST_DEACTIVATE: { op: "PRICE_LIST_DEACTIVATE", code: "CASH", price_list_id: cashId, basis_version: 0 },
    });

    it("accepts each op in its own shape (the control)", async () => {
      for (const [op, cols] of Object.entries(valid())) expect(await tryLine(cols), op).toBeNull();
    });

    it.each([
      ["a SERVICE_CREATE without a category", "SERVICE_CREATE", { category: null }],
      ["a SERVICE_CREATE with a lower-case code", "SERVICE_CREATE", { code: "t-lower" }],
      ["a SERVICE_CREATE naming an existing service", "SERVICE_CREATE", { service_id: "__service" }],
      ["a SERVICE_CREATE with a payer type", "SERVICE_CREATE", { payer_type: "TPA" }],
      ["a SERVICE_UPDATE with a null basis_version", "SERVICE_UPDATE", { basis_version: null }],
      ["a SERVICE_UPDATE without a name", "SERVICE_UPDATE", { name: null }],
      ["a SERVICE_UPDATE with a negative basis_version", "SERVICE_UPDATE", { basis_version: -1 }],
      ["a SERVICE_DEACTIVATE carrying a name", "SERVICE_DEACTIVATE", { name: "Still here" }],
      ["a SERVICE_DEACTIVATE carrying a department", "SERVICE_DEACTIVATE", { department_id: "__department" }],
      ["a PRICE_LIST_CREATE with payer type CASH", "PRICE_LIST_CREATE", { payer_type: "CASH" }],
      ["a PRICE_LIST_CREATE without a fallback", "PRICE_LIST_CREATE", { fallback_to_cash: null }],
      ["a PRICE_LIST_CREATE with a category", "PRICE_LIST_CREATE", { category: "OTHER" }],
      ["a PRICE_LIST_CREATE with a 101-character name", "PRICE_LIST_CREATE", { name: `P${"a".repeat(100)}` }],
      ["a PRICE_LIST_DEACTIVATE naming a service", "PRICE_LIST_DEACTIVATE", { service_id: "__service" }],
    ])("catalogue_change_line_shape refuses %s", async (_label, op, over) => {
      const refs = { __service: service.id, __department: (await owner.query("SELECT id::text AS id FROM department WHERE code = 'IT'")).rows[0].id };
      const resolved = Object.fromEntries(Object.entries(over).map(([k, v]) => [k, refs[v] ?? v]));
      expect(await tryLine({ ...valid()[op], ...resolved })).toMatchObject({ code: "23514", constraint: "catalogue_change_line_shape" });
    });

    it.each([
      ["a bidi mark", `Blood ${BIDI}test`],
      ["a leading =", "=1+2"],
      ["a leading space", " Blood test"],
      ["a double space", "Blood  test"],
    ])("catalogue_change_line_name refuses a name with %s", async (_label, name) => {
      expect(await tryLine({ ...create, name })).toMatchObject({ code: "23514", constraint: "catalogue_change_line_name" });
    });

    it.each([
      ["a note with a line break", { note: "Two\nlines" }, "catalogue_change_note"],
      ["a CSV change without a hash", { source: "CSV" }, "catalogue_change_source_shape"],
      ["a form change with a file name", { file_name: "services.csv" }, "catalogue_change_source_shape"],
      ["0 lines", { line_count: 0 }, "catalogue_change_line_count"],
    ])("catalogue_change refuses %s", async (_label, change, constraint) => {
      expect(await tryLine(null, change)).toMatchObject({ code: "23514", constraint });
    });
  });
});

/** Creates a service inside the caller's owner transaction (a line, its approved request, then the row). */
async function createServiceIn(c) {
  const code = serviceCode();
  const fields = { code, name: `Service ${code}`, category: "OTHER", doctorPricing: false };
  await approvedCatalogueFixture(c, [{ op: "SERVICE_CREATE", ...fields }], { inTransaction: true });
  const id = await insertInto(c, "billable_service", { code, name: fields.name, category: "OTHER", doctor_pricing: false });
  return { id, code };
}

describe("the CASH list", () => {
  it("exactly one exists after migrations: created by the system user, active, without fallback, version 0, with its INSERT in audit_event", async () => {
    const { rows } = await owner.query(
      `SELECT id::text AS id, code, name, active, fallback_to_cash, version, created_by_id::text AS created_by
         FROM price_list WHERE payer_type = 'CASH'`,
    );
    expect(rows).toEqual([{ id: cashId, code: "CASH", name: "Cash (self-pay)", active: true, fallback_to_cash: false, version: 0, created_by: SYSTEM_USER_ID }]);
    const audit = await owner.query("SELECT action, user_id::text AS user_id FROM audit_event WHERE table_name = 'price_list' AND row_id = $1", [cashId]);
    expect(audit.rows).toEqual([{ action: "INSERT", user_id: SYSTEM_USER_ID }]);
  });

  it("a second CASH list: HIS06 from the trigger first (even for the owner); with the trigger off (rolled back), 23505 price_list_one_cash", async () => {
    const insert = (c) => c.query("INSERT INTO price_list (code, name, payer_type) VALUES ('CASHTWO', 'Cash two', 'CASH')");
    const asOwner = await inTx(owner, SYSTEM_USER_ID, insert, { commit: false });
    expect(asOwner.error).toMatchObject({ code: "HIS06" });
    const unguarded = await ownerRolledBack(insert, { disable: [["price_list", "price_list_before_write"]] });
    expect(unguarded.error).toMatchObject({ code: "23505", constraint: "price_list_one_cash" });
  });
});

describe("through Prisma (the path the apply handlers take)", () => {
  it("pgCode finds 23P01 from a raw query and from a model write, HIS05 from a tariff write and HIS06 from a service write", async () => {
    const key = await newKey();
    await addRow(key);
    const line = await approvedLineFixture(owner, { key });
    const asSystem = (fn) => withTx(prisma, { userId: SYSTEM_USER_ID }, fn).then(() => null, (e) => e);
    const raw = await asSystem(
      (tx) => tx.$executeRaw`INSERT INTO tariff (price_list_id, service_id, amount_paise, valid_from, change_line_id)
                             VALUES (${key.priceListId}::uuid, ${key.serviceId}::uuid, 50000, ${today}::date, ${line.lineId}::uuid)`,
    );
    expect(pgCode(raw)).toBe("23P01");
    const data = { priceListId: key.priceListId, serviceId: key.serviceId, amountPaise: 50_000n, validFrom: toDbDate(today), changeLineId: line.lineId };
    const model = await asSystem((tx) => tx.tariff.create({ data, select: { id: true } }));
    expect(pgCode(model)).toBe("23P01");
    const unbacked = await asSystem((tx) => tx.tariff.create({ data: { ...data, changeLineId: randomUUID() }, select: { id: true } }));
    expect(pgCode(unbacked)).toBe("HIS05");
    const service = await asSystem((tx) => tx.billableService.create({ data: { code: serviceCode(), name: "No line backs me", category: "OTHER" } }));
    expect(pgCode(service)).toBe("HIS06");
  });

  it("the driver's detail on a 23P01 names the conflicting key, and errorForLog (what the error handler logs) drops it", async () => {
    const key = await newKey();
    await addRow(key);
    const line = await approvedLineFixture(owner, { key });
    const data = { priceListId: key.priceListId, serviceId: key.serviceId, amountPaise: 50_000n, validFrom: toDbDate(today), changeLineId: line.lineId };
    for (const write of [
      (tx) => tx.tariff.create({ data, select: { id: true } }),
      (tx) => tx.$executeRaw`INSERT INTO tariff (price_list_id, service_id, amount_paise, valid_from, change_line_id)
                             VALUES (${key.priceListId}::uuid, ${key.serviceId}::uuid, 50000, ${today}::date, ${line.lineId}::uuid)`,
    ]) {
      const err = await withTx(prisma, { userId: SYSTEM_USER_ID }, write).then(() => null, (e) => e);
      expect(pgCode(err)).toBe("23P01");
      const text = (v) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? String(x) : x));
      // The raw error carries the key values (so the next assertion means something)...
      expect(text(err.meta) + String(err.message)).toContain(key.serviceId);
      // ...and the log record keeps only the shape: no id, date or message text from the driver.
      const logged = text(errorForLog(err));
      for (const value of [key.serviceId, key.priceListId, today, "conflicting key"]) expect(logged).not.toContain(value);
      expect(errorForLog(err)).toMatchObject({ sqlState: "23P01" });
    }
  });
});

describe("privileges", () => {
  const colPriv = async (role, table, column, privilege) =>
    (await owner.query("SELECT has_column_privilege($1, $2, $3, $4) AS ok", [role, `public.${table}`, column, privilege])).rows[0].ok;
  /** The columns `role` holds `privilege` on, table grant or column grant alike. */
  const granted = async (role, table, privilege) => {
    const { rows } = await owner.query(
      "SELECT attname FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attname",
      [`public.${table}`],
    );
    const out = [];
    for (const { attname } of rows) if (await colPriv(role, table, attname, privilege)) out.push(attname);
    return out;
  };
  const CHANGE_TABLES = ["tariff_change", "tariff_change_line", "catalogue_change", "catalogue_change_line"];
  const BILLING_TABLES = ["billable_service", "price_list", "tariff", ...CHANGE_TABLES];

  it("the app may UPDATE exactly tariff.valid_to, the catalogue columns of billable_service, and active and version of price_list", async () => {
    expect(await granted("his_app", "tariff", "UPDATE")).toEqual(["valid_to"]);
    expect(await granted("his_app", "billable_service", "UPDATE")).toEqual(["active", "category", "department_id", "doctor_pricing", "name", "version"]);
    expect(await granted("his_app", "price_list", "UPDATE")).toEqual(["active", "version"]);
  });

  it.each(["amount_paise", "valid_from", "price_list_id", "service_id", "doctor_id", "change_line_id", "created_by_id", "id"])(
    "as his_app, UPDATE tariff SET %s is 42501",
    async (column) => {
      expect(await appError(`UPDATE tariff SET ${column} = ${column} WHERE false`)).toMatchObject({ code: "42501" });
    },
  );

  it.each(["code", "created_by_id", "created_at", "id"])("as his_app, UPDATE billable_service SET %s is 42501", async (column) => {
    expect(await appError(`UPDATE billable_service SET ${column} = ${column} WHERE false`)).toMatchObject({ code: "42501" });
  });

  it.each(["name", "payer_type", "fallback_to_cash", "code", "created_by_id"])("as his_app, UPDATE price_list SET %s is 42501", async (column) => {
    expect(await appError(`UPDATE price_list SET ${column} = ${column} WHERE false`)).toMatchObject({ code: "42501" });
  });

  it("as his_app, the granted UPDATEs are allowed (the control for the 42501s above)", async () => {
    expect(await appError("UPDATE tariff SET valid_to = valid_to WHERE false")).toBeNull();
    expect(await appError("UPDATE billable_service SET name = name, category = category, department_id = department_id, doctor_pricing = doctor_pricing, active = active, version = version WHERE false")).toBeNull();
    expect(await appError("UPDATE price_list SET active = active, version = version WHERE false")).toBeNull();
  });

  it.each(CHANGE_TABLES)("%s is insert-only for the app", async (table) => {
    expect(await granted("his_app", table, "UPDATE")).toEqual([]);
    expect(await appError(`UPDATE ${table} SET id = id WHERE false`)).toMatchObject({ code: "42501" });
    expect(await appError(`UPDATE ${table} SET created_at = created_at WHERE false`)).toMatchObject({ code: "42501" });
  });

  it.each(BILLING_TABLES)("the app reads and inserts %s, and never deletes or truncates it", async (table) => {
    const { rows } = await owner.query(
      `SELECT has_table_privilege('his_app', $1, 'SELECT') AS s, has_table_privilege('his_app', $1, 'INSERT') AS i,
              has_table_privilege('his_app', $1, 'DELETE') AS d, has_table_privilege('his_app', $1, 'TRUNCATE') AS t`,
      [`public.${table}`],
    );
    expect(rows[0]).toEqual({ s: true, i: true, d: false, t: false });
    expect(await appError(`DELETE FROM ${table} WHERE false`)).toMatchObject({ code: "42501" });
  });

  it("reports read prices, service names and catalogue lines, but never a change's note, file name or file hash", async () => {
    expect(await colPriv("his_report", "tariff", "amount_paise", "SELECT")).toBe(true);
    expect(await colPriv("his_report", "billable_service", "name", "SELECT")).toBe(true);
    expect(await colPriv("his_report", "catalogue_change_line", "name", "SELECT")).toBe(true);
    expect(await granted("his_report", "tariff_change", "SELECT")).toEqual(["created_at", "created_by_id", "effective_from", "id", "line_count", "reason", "source"]);
    expect(await granted("his_report", "catalogue_change", "SELECT")).toEqual(["created_at", "created_by_id", "id", "line_count", "source"]);
    for (const table of ["tariff_change", "catalogue_change"]) {
      for (const c of ["note", "file_name", "file_sha256"]) expect(await colPriv("his_report", table, c, "SELECT"), `${table}.${c}`).toBe(false);
    }
  });

  it("reports write nothing in billing", async () => {
    for (const table of BILLING_TABLES) {
      for (const p of ["INSERT", "UPDATE"]) expect(await granted("his_report", table, p), `${p} ${table}`).toEqual([]);
      const { rows } = await owner.query("SELECT has_table_privilege('his_report', $1, 'DELETE') AS d", [`public.${table}`]);
      expect(rows[0].d, `DELETE ${table}`).toBe(false);
    }
  });
});
