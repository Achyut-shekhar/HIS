// The database's own guarantees for the slice 3 tables (migration opd_visit),
// tried directly in SQL as the app role (and as the owner where a grant
// refuses first): the visit's states and who may move them (encounter_guard,
// HIS11), charges and exceptions that agree with their visit and tariff,
// cashier sessions, receipts in the writer's own open session of today for a
// visit still waiting for its fee, one payment per charge, receipts that add
// up, charges at the first price in force (HIS12), receipt numbers and tokens
// that are exactly their counters' values, counters that move only with their
// records (HIS13), the CHECKs, the unique indexes, append-only grants and
// what reports may read (migrations opd_visit and opd_review_fixes).
//
// Writes as his_app go through a pg client in the shape withTx uses (BEGIN,
// app.user_id set for the transaction, the statements, COMMIT). A rule behind
// a grant or another trigger that refuses first is tried as the owner, with
// that trigger off inside a transaction that is always rolled back.
import { randomInt } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, financialYearLabel, hospitalDate } from "@his/shared/dates";
import { verhoeffCheckDigit } from "@his/shared/verhoeff";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { approvedTariffs, createPriceList, createService, createTestContext, loginAs, ownerClient, testDb } from "#test/helpers.js";
import { createOpdDepartment, createPatient, doctorIn, opdWorld } from "#test/opd-fixtures.js";

let ctx;
let w;
let owner;
let app;
let report;
let today;
let tariffs;
let frontOfficeId;
let cashierId;
let fallback; // a panel that falls back to cash, with its own price for the world's paid consultation
let perDoctor; // consultations priced per doctor: { priced, unpriced }

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  w = await opdWorld(ctx);
  today = hospitalDate(ctx.clock.now());
  frontOfficeId = w.frontOffice.user.id;
  cashierId = w.cashier.user.id;
  const tariff = async (serviceId, listId) =>
    (await owner.query("SELECT id::text AS id FROM tariff WHERE service_id = $1 AND price_list_id = $2", [serviceId, listId])).rows[0].id;
  // For resolvePrices' order (charge_guard): a fallback panel's own row before CASH; a doctor's row before the generic one.
  fallback = await createPriceList(ctx.prisma, { payerType: "CORPORATE", fallbackToCash: true });
  perDoctor = {
    priced: await createService(ctx.prisma, { category: "CONSULTATION", departmentId: w.department.id, doctorPricing: true }),
    unpriced: await createService(ctx.prisma, { category: "CONSULTATION", departmentId: w.department.id, doctorPricing: true }),
  };
  await approvedTariffs(ctx, [
    { priceListCode: fallback.code, serviceCode: w.services.paid.code, amountPaise: 70_000 },
    { priceListCode: "CASH", serviceCode: perDoctor.priced.code, amountPaise: 40_000 },
    { priceListCode: "CASH", serviceCode: perDoctor.priced.code, doctorEmployeeNo: w.doctor.employeeNo, amountPaise: 60_000 },
  ]);
  const doctorRow = async (doctorId) =>
    (await owner.query("SELECT id::text AS id FROM tariff WHERE service_id = $1 AND price_list_id = $2 AND doctor_id IS NOT DISTINCT FROM $3::uuid", [perDoctor.priced.id, w.cashId, doctorId])).rows[0].id;
  tariffs = {
    cash: await tariff(w.services.paid.id, w.cashId),
    panel: await tariff(w.services.paid.id, w.panel.id),
    free: await tariff(w.services.free.id, w.cashId),
    fallbackOwn: await tariff(w.services.paid.id, fallback.id),
    doctorGeneric: await doctorRow(null),
    doctorOwn: await doctorRow(w.doctor.staffId),
  };
});

afterAll(async () => {
  await report?.end();
  await app.end();
  await owner.end();
  await ctx.close();
});

// ---- Running SQL

/** fn(client) in a transaction as `userId`, committed unless `commit` is false: { value, error: { code, constraint, message } | null }. */
async function inTx(client, userId, fn, { commit = true } = {}) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const value = await fn(client);
    await client.query(commit ? "COMMIT" : "ROLLBACK");
    return { value, error: null };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    return { value: undefined, error: { code: e.code, constraint: e.constraint, message: e.message } };
  }
}

/** A cancelled visit's fee charge is reversed in the same transaction (M7): the cancel as the API writes it. */
const reverseFeeSql = (c, id) =>
  c.query(
    `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, service_id, doctor_staff_id, price_list_id, tariff_id, amount_paise, service_date, description, quantity)
     SELECT patient_id, encounter_id, source_type, source_id, 'REVERSAL', service_id, doctor_staff_id, price_list_id, tariff_id, amount_paise, service_date, description, quantity
       FROM charge WHERE source_type = 'OPD_CONSULTATION' AND source_id = $1 AND entry_type = 'CHARGE'`,
    [id],
  );
const cancelInSql = (id, userId, { reverse = true } = {}) =>
  inTx(app, userId, async (c) => {
    await c.query("UPDATE encounter SET status = 'CANCELLED', cancel_reason = 'Left early', version = version + 1 WHERE id = $1", [id]);
    if (reverse) await reverseFeeSql(c, id);
  }).then((r) => r.error?.code ?? null);

const q = async (c, sql, params = []) => (await c.query(sql, params)).rows;
/** The error code of `fn` run as his_app (as `userId`), or null. */
const appCode = async (fn, userId = SYSTEM_USER_ID) => (await inTx(app, userId, fn)).error?.code ?? null;
/** The error code of one statement as his_app, or null. */
const sqlCode = (sql, params = [], userId = SYSTEM_USER_ID) => appCode((c) => c.query(sql, params), userId);
/** fn(owner) in a rolled-back transaction with `disable` ([table, trigger]) off inside it: the error code or null. */
const ownerCode = async (fn, { disable = [], userId = SYSTEM_USER_ID } = {}) =>
  (
    await inTx(
      owner,
      userId,
      async (c) => {
        for (const [table, trigger] of disable) await c.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
        return fn(c);
      },
      { commit: false },
    )
  ).error?.code ?? null;

const visitNo = () => {
  const p = String(randomInt(100_000_000, 1_000_000_000));
  return p + verhoeffCheckDigit(p);
};

// ---- Counters, taken the way nextInSeries takes them (the guards accept only their values)

/** The next value of a counter in transaction `c`. */
async function nextValue(c, series, period) {
  const [row] = await q(
    c,
    `INSERT INTO number_series_counter (series, period, last_value) VALUES ($1, $2, 1)
     ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1
     RETURNING last_value::int AS value`,
    [series, period],
  );
  return row.value;
}
/** A counter's value now (0 when it has none). */
const currentValue = async (c, series, period) =>
  (await q(c, "SELECT last_value::int AS value FROM number_series_counter WHERE series = $1 AND period = $2", [series, period]))[0]?.value ?? 0;
const tokenSeries = (doctorStaffId) => `opd.token.${doctorStaffId}`;
/** The doctor's next token for the date, in transaction `c`. */
const nextToken = (c, doctorStaffId = w.doctor.staffId, date = today) => nextValue(c, tokenSeries(doctorStaffId), date);
/** A receipt number as the app formats it (receiptNumber). */
const receiptNumber = (label, n) => `RC-${label}-${String(n).padStart(6, "0")}`;
/** The next receipt number of today's financial year, in transaction `c`. */
const nextReceiptNo = async (c) => {
  const label = financialYearLabel(today);
  return receiptNumber(label, await nextValue(c, "billing.receipt", label));
};

/** INSERT ... RETURNING id on `c`. */
async function insert(c, table, cols) {
  const names = Object.keys(cols);
  const rows = await q(c, `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id::text AS id`, Object.values(cols));
  return rows[0].id;
}

/** The columns of a valid new cash visit (REGISTERED unless overridden) for a new patient. */
async function visitCols(over = {}) {
  const patientId = over.patient_id ?? (await createPatient(ctx.prisma)).id;
  return {
    visit_no: visitNo(),
    status: "REGISTERED",
    patient_id: patientId,
    department_id: w.department.id,
    doctor_staff_id: w.doctor.staffId,
    consultation_service_id: w.services.paid.id,
    visit_type: "NEW",
    payer_kind: "CASH",
    price_list_id: w.cashId,
    service_date: today,
    ...over,
  };
}

/** The columns of the visit's consultation charge (priced on CASH unless overridden). */
const chargeCols = (v, over = {}) => ({
  patient_id: v.patient_id,
  encounter_id: v.id,
  source_type: "OPD_CONSULTATION",
  source_id: v.id,
  service_id: v.consultation_service_id,
  price_list_id: v.price_list_id,
  tariff_id: tariffs.cash,
  amount_paise: w.cashPaise,
  service_date: today,
  ...over,
});

/** A committed REGISTERED cash visit with its charge, written as front office: the visit's columns with id and chargeId. */
async function dueVisit(over = {}) {
  const cols = await visitCols(over);
  const { value, error } = await inTx(app, frontOfficeId, async (c) => {
    const id = await insert(c, "encounter", cols);
    const chargeId = await insert(c, "charge", chargeCols({ ...cols, id }));
    return { ...cols, id, chargeId };
  });
  if (error) throw new Error(`dueVisit: ${error.code} ${error.message}`);
  return value;
}

/** A committed WAITING panel visit with its token (the doctor's counter) and charge. */
async function panelVisit(over = {}) {
  const base = await visitCols({ status: "WAITING", payer_kind: "PANEL", price_list_id: w.panel.id, panel_reference: "TPA 1", ...over });
  const { value, error } = await inTx(app, frontOfficeId, async (c) => {
    const cols = { ...base, token_no: await nextToken(c, base.doctor_staff_id, base.service_date) };
    const id = await insert(c, "encounter", cols);
    const chargeId = await insert(c, "charge", chargeCols({ ...cols, id }, { tariff_id: tariffs.panel, amount_paise: w.panelPaise }));
    return { ...cols, id, chargeId };
  });
  if (error) throw new Error(`panelVisit: ${error.code} ${error.message}`);
  return value;
}

/** An OPEN cashier session of `userId`, opened by them: its id. */
async function openSessionOf(userId, float = 0) {
  const { value, error } = await inTx(app, userId, (c) =>
    insert(c, "cashier_session", { cashier_user_id: userId, counter_name: "Counter 9", business_date: today, opening_float_paise: float }),
  );
  if (error) throw new Error(`openSessionOf: ${error.code} ${error.message}`);
  return value;
}

/** A cashier with an open session: { userId, sessionId }. */
async function cashier() {
  const { user } = await loginAs(ctx, { roles: ["cashier"] });
  return { userId: user.id, sessionId: await openSessionOf(user.id) };
}

/**
 * The payment of visit `v` in one transaction as `userId`, the way the API
 * writes it: the receipt counter, receipt, allocation, the token counter,
 * token. `receipt` and `allocation` change those rows; `number(c)` gives the
 * receipt number instead of the counter's next, `token(c)` the token.
 * Returns the error code, or null (and the receipt id in `.id`).
 */
async function payInSql(userId, sessionId, v, { receipt = {}, allocation = {}, skipAllocation = false, skipVisit = false, number = nextReceiptNo, token = (c) => nextToken(c, v.doctor_staff_id, v.service_date) } = {}) {
  const out = await inTx(app, userId, async (c) => {
    const id = await insert(c, "receipt", {
      receipt_no: await number(c),
      cashier_session_id: sessionId,
      patient_id: v.patient_id,
      encounter_id: v.id,
      amount_paise: w.cashPaise,
      mode: "CASH",
      ...receipt,
    });
    if (!skipAllocation) await insert(c, "receipt_allocation", { receipt_id: id, charge_id: v.chargeId, amount_paise: w.cashPaise, ...allocation });
    if (!skipVisit) await c.query("UPDATE encounter SET status = 'WAITING', token_no = $2, version = version + 1 WHERE id = $1", [v.id, await token(c)]);
    return id;
  });
  return { code: out.error?.code ?? null, id: out.value, message: out.error?.message };
}

// ---- The visit

describe("encounter: shapes and the new visit (HIS11)", () => {
  it("a valid visit is written; the database sets its version and times, whatever was sent", async () => {
    const base = await visitCols({ status: "WAITING", consultation_service_id: w.services.free.id, version: 9, called_at: "2020-01-01T00:00:00Z", token_issued_at: "2020-01-01T00:00:00Z" });
    const ok = await inTx(app, frontOfficeId, async (c) => {
      const cols = { ...base, token_no: await nextToken(c) };
      const id = await insert(c, "encounter", cols);
      await insert(c, "charge", chargeCols({ ...cols, id }, { tariff_id: tariffs.free, amount_paise: 0 }));
      return id;
    });
    expect(ok.error).toBeNull();
    const [row] = await q(owner, "SELECT version, token_issued_at > now() - interval '1 minute' AS fresh, called_at, completed_at, cancelled_at FROM encounter WHERE id = $1", [ok.value]);
    expect(row).toEqual({ version: 0, fresh: true, called_at: null, completed_at: null, cancelled_at: null });
  });

  it.each([
    ["a visit number that is not Verhoeff-valid", { visit_no: "BAD_CHECK_DIGIT" }, "23514"],
    ["a visit number of the wrong length", { visit_no: "12345" }, "23514"],
    ["a panel visit without a reference", { payer_kind: "PANEL", price_list_id: "PANEL" }, "23514"],
    ["a cash visit with a reference", { panel_reference: "X1" }, "23514"],
    ["a reference with hidden characters", { payer_kind: "PANEL", price_list_id: "PANEL", panel_reference: `A${String.fromCharCode(0x202e)}B` }, "23514"],
    ["a WAITING visit without a token", { status: "WAITING" }, "23514"],
    ["a REGISTERED visit with a token", { token_no: "NEXT" }, "23514"],
    ["a REGISTERED panel visit", { payer_kind: "PANEL", price_list_id: "PANEL", panel_reference: "P1" }, "23514"],
    ["a token one past the doctor's counter for the day", { status: "WAITING", token_no: "NEXT+1" }, "HIS11"],
    ["the doctor's next token without taking it", { status: "WAITING", token_no: "UNTAKEN" }, "HIS11"],
    ["a token of another day's counter", { status: "WAITING", token_no: "TOMORROW" }, "HIS11"],
    ["a token of 0 (never a counter's value)", { status: "WAITING", token_no: 0 }, "HIS11"],
    ["a new visit IN_CONSULTATION", { status: "IN_CONSULTATION", token_no: "NEXT" }, "HIS11"],
    ["a new visit COMPLETED", { status: "COMPLETED", token_no: "NEXT" }, "HIS11"],
    ["a new visit CANCELLED", { status: "CANCELLED", cancel_reason: "Left early" }, "HIS11"],
    ["a consultation of another department", { consultation_service_id: "OTHER_SERVICE" }, "HIS11"],
    ["a service that is not a consultation", { consultation_service_id: "INVESTIGATION" }, "HIS11"],
    ["a doctor of another department", { doctor_staff_id: "OTHER_DOCTOR" }, "HIS11"],
    ["a cash visit on a panel's list", { price_list_id: "PANEL" }, "HIS11"],
    ["a panel visit on the CASH list", { payer_kind: "PANEL", panel_reference: "P1", status: "WAITING", token_no: "NEXT" }, "HIS11"],
    ["an inactive department", { department_id: "INACTIVE_DEPT" }, "HIS11"],
  ])("refuses %s", async (_, over, code) => {
    const fill = { ...over };
    if (fill.visit_no === "BAD_CHECK_DIGIT") {
      const good = visitNo();
      fill.visit_no = good.slice(0, 9) + String((Number(good[9]) + 1) % 10);
    }
    if (fill.price_list_id === "PANEL") fill.price_list_id = w.panel.id;
    if (fill.consultation_service_id === "OTHER_SERVICE") {
      const other = await createOpdDepartment(ctx.prisma);
      const { createService } = await import("#test/helpers.js");
      fill.consultation_service_id = (await createService(ctx.prisma, { category: "CONSULTATION", departmentId: other.id })).id;
    }
    if (fill.consultation_service_id === "INVESTIGATION") {
      const { createService } = await import("#test/helpers.js");
      fill.consultation_service_id = (await createService(ctx.prisma, { category: "INVESTIGATION", departmentId: w.department.id })).id;
    }
    if (fill.doctor_staff_id === "OTHER_DOCTOR") fill.doctor_staff_id = (await doctorIn(ctx, (await createOpdDepartment(ctx.prisma)).id)).staffId;
    if (fill.department_id === "INACTIVE_DEPT") {
      const d = await createOpdDepartment(ctx.prisma);
      await inTx(owner, SYSTEM_USER_ID, (c) => c.query("UPDATE department SET active = false WHERE id = $1", [d.id]));
      fill.department_id = d.id;
    }
    const cols = await visitCols(fill);
    const got = await appCode(async (c) => {
      const doctor = cols.doctor_staff_id;
      const token = {
        NEXT: () => nextToken(c, doctor),
        "NEXT+1": async () => (await nextToken(c, doctor)) + 1,
        UNTAKEN: async () => (await currentValue(c, tokenSeries(doctor), today)) + 1,
        TOMORROW: async () => {
          // Tomorrow's counter, moved past today's value so the two cannot coincide.
          const todays = await currentValue(c, tokenSeries(doctor), today);
          let v = await nextToken(c, doctor, addDays(today, 1));
          while (v <= todays) v = await nextToken(c, doctor, addDays(today, 1));
          return v;
        },
      }[cols.token_no];
      if (token) cols.token_no = await token();
      await c.query(`INSERT INTO encounter (${Object.keys(cols).join(", ")}) VALUES (${Object.keys(cols).map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(cols));
    }, frontOfficeId);
    expect(got).toBe(code);
  });

  it("CHECK encounter_token_shape refuses a token of 0 (as the owner, the guard off)", async () => {
    const cols = await visitCols({ status: "WAITING", token_no: 0, token_issued_at: "2026-01-01T00:00:00Z" });
    expect(await ownerCode((c) => insert(c, "encounter", cols), { disable: [["encounter", "encounter_guard"]] })).toBe("23514");
  });

  it("every visit is charged, or its charge exception written, in the transaction that creates it (encounter_charged, at commit)", async () => {
    const due = await visitCols();
    const r1 = await inTx(app, frontOfficeId, (c) => insert(c, "encounter", due));
    expect(r1.error).toMatchObject({ code: "HIS11", message: expect.stringMatching(/charged/) });
    // A visit that gets its token at once, with no fee row behind it.
    const waiting = await visitCols({ status: "WAITING", payer_kind: "PANEL", price_list_id: w.panel.id, panel_reference: "TPA 3" });
    const r2 = await inTx(app, frontOfficeId, async (c) => insert(c, "encounter", { ...waiting, token_no: await nextToken(c) }));
    expect(r2.error).toMatchObject({ code: "HIS11", message: expect.stringMatching(/charged/) });
    expect(await q(owner, "SELECT count(*)::int AS n FROM encounter WHERE visit_no = ANY($1)", [[due.visit_no, waiting.visit_no]])).toEqual([{ n: 0 }]);
  });

  it("refuses a visit for a merged patient record", async () => {
    const survivor = await createPatient(ctx.prisma);
    const merged = await createPatient(ctx.prisma);
    const code = await ownerCode(
      async (c) => {
        await c.query("UPDATE patient SET status = 'MERGED', merged_into_id = $2 WHERE id = $1", [merged.id, survivor.id]);
        await c.query("SET CONSTRAINTS ALL IMMEDIATE");
        await c.query("ALTER TABLE patient ENABLE TRIGGER patient_before_write");
        await insert(c, "encounter", await visitCols({ patient_id: merged.id }));
      },
      { disable: [["patient", "patient_before_write"]] },
    );
    expect(code).toBe("HIS22");
  });

  it("one visit per patient, doctor and day that is not cancelled; one token number per doctor and day", async () => {
    const v = await dueVisit();
    const again = await visitCols({ patient_id: v.patient_id });
    const charged = (cols) =>
      inTx(app, frontOfficeId, async (c) => {
        const id = await insert(c, "encounter", cols);
        await insert(c, "charge", chargeCols({ ...cols, id }));
      });
    expect((await charged(again)).error).toMatchObject({ code: "23505", constraint: "encounter_one_per_doctor_day" });
    expect(await cancelInSql(v.id, frontOfficeId)).toBeNull();
    expect((await charged(again)).error).toBeNull();

    const a = await visitCols({ status: "WAITING", consultation_service_id: w.services.free.id });
    const b = await visitCols({ status: "WAITING", consultation_service_id: w.services.free.id });
    const first = await inTx(app, frontOfficeId, async (c) => {
      const cols = { ...a, token_no: await nextToken(c) };
      const id = await insert(c, "encounter", cols);
      await insert(c, "charge", chargeCols({ ...cols, id }, { tariff_id: tariffs.free, amount_paise: 0 }));
      return cols.token_no;
    });
    expect(first.error).toBeNull();
    // The counter still stands at that token, so the guard lets b carry it too: the unique index refuses the repeat.
    expect((await inTx(app, frontOfficeId, (c) => insert(c, "encounter", { ...b, token_no: first.value }))).error).toMatchObject({
      code: "23505",
      constraint: "encounter_token_unique",
    });
  });
});

describe("encounter: the moves (HIS11)", () => {
  const move = (id, set, userId = frontOfficeId) => sqlCode(`UPDATE encounter SET ${set}, version = version + 1 WHERE id = $1`, [id], userId);

  it("REGISTERED -> WAITING only once the cash fee is paid (the token after the payment), with the token its counter handed out", async () => {
    const v = await dueVisit();
    expect(await move(v.id, "status = 'WAITING', token_no = 5")).toBe("HIS11");
    const c = await cashier();
    expect((await payInSql(c.userId, c.sessionId, v, { token: async (cl) => (await nextToken(cl)) + 1 })).code).toBe("HIS11");
    expect((await payInSql(c.userId, c.sessionId, v, { token: async (cl) => (await currentValue(cl, tokenSeries(w.doctor.staffId), today)) + 1 })).code).toBe("HIS11");
    expect((await payInSql(c.userId, c.sessionId, v)).code).toBeNull();
    const [row] = await q(owner, "SELECT status::text, version, token_issued_at IS NOT NULL AS issued FROM encounter WHERE id = $1", [v.id]);
    expect(row).toEqual({ status: "WAITING", version: 1, issued: true });
  });

  it.each([
    ["REGISTERED -> IN_CONSULTATION", "REGISTERED", "status = 'IN_CONSULTATION'"],
    ["REGISTERED -> COMPLETED", "REGISTERED", "status = 'COMPLETED'"],
    ["REGISTERED -> CANCELLED without a reason", "REGISTERED", "status = 'CANCELLED'"],
    ["WAITING -> COMPLETED", "WAITING", "status = 'COMPLETED'"],
    ["WAITING -> CANCELLED dropping its token", "WAITING", "status = 'CANCELLED', token_no = NULL, cancel_reason = 'Left early'"],
    ["WAITING -> CANCELLED without a reason", "WAITING", "status = 'CANCELLED'"],
    ["WAITING -> REGISTERED", "WAITING", "status = 'REGISTERED', token_no = NULL"],
    ["a new token on a WAITING visit", "WAITING", "token_no = token_no + 1"],
  ])("refuses %s", async (_, from, set) => {
    const v = from === "WAITING" ? await panelVisit() : await dueVisit();
    expect(await move(v.id, set, w.doctor.userId)).toBe("HIS11");
  });

  async function signNoteInSql(v, docUserId = w.doctor.userId) {
    const res = await inTx(app, docUserId, async (c) => {
      const reviewId = await insert(c, "allergy_review", { encounter_id: v.id, list_digest: "a".repeat(64) });
      const noteId = await insert(c, "consultation_note", { encounter_id: v.id, doctor_staff_id: v.doctor_staff_id });
      await c.query("UPDATE consultation_note SET status = 'SIGNED', current_version = 1, version = version + 1 WHERE id = $1", [noteId]);
      const verId = await insert(c, "consultation_note_version", { note_id: noteId, version_no: 1, allergy_review_id: reviewId });
      await insert(c, "consultation_diagnosis", { note_version_id: verId, icd10_code: "J06.9", is_principal: true, line_no: 1 });
      return noteId;
    });
    if (res.error) throw new Error(`signNoteInSql: ${res.error.code} ${res.error.message}`);
    return res.value;
  }

  /** Records a "no follow-up needed" outcome as the visit's doctor (finishing needs one, slice 7). */
  async function outcomeInSql(v, docUserId = w.doctor.userId) {
    const res = await inTx(app, docUserId, (c) =>
      insert(c, "visit_outcome", { encounter_id: v.id, patient_id: v.patient_id, kind: "NONE", decided_by_staff_id: v.doctor_staff_id }),
    );
    if (res.error) throw new Error(`outcomeInSql: ${res.error.code} ${res.error.message}`);
    return res.value;
  }

  it("calling in and finishing: only by the visit's own doctor; finishing needs a signed note and an outcome; the database stamps the times", async () => {
    const v = await panelVisit();
    const other = await doctorIn(ctx, w.department.id);
    expect(await move(v.id, "status = 'IN_CONSULTATION'", other.userId)).toBe("HIS11");
    expect(await move(v.id, "status = 'IN_CONSULTATION'", frontOfficeId)).toBe("HIS11");
    expect(await move(v.id, "status = 'IN_CONSULTATION'", w.doctor.userId)).toBeNull();
    // Refused without a signed note (HIS11, C8).
    expect(await move(v.id, "status = 'COMPLETED'", w.doctor.userId)).toBe("HIS11");
    await signNoteInSql(v);
    // ... and without the visit's outcome (HIS11, slice 7).
    expect(await move(v.id, "status = 'COMPLETED'", w.doctor.userId)).toBe("HIS11");
    await outcomeInSql(v);
    expect(await move(v.id, "status = 'COMPLETED'", other.userId)).toBe("HIS11");
    expect(await move(v.id, "status = 'COMPLETED'", w.doctor.userId)).toBeNull();
    const [row] = await q(owner, "SELECT status::text, version, called_at <= completed_at AS ordered FROM encounter WHERE id = $1", [v.id]);
    expect(row).toEqual({ status: "COMPLETED", version: 2, ordered: true });
    expect(await move(v.id, "status = 'WAITING'", w.doctor.userId)).toBe("HIS11");
  });

  it("a visit is cancelled from REGISTERED or WAITING (keeping its token), never once called in or paid", async () => {
    const waiting = await panelVisit();
    expect(await cancelInSql(waiting.id, frontOfficeId, { reverse: false })).toBe("HIS11");
    expect(await cancelInSql(waiting.id, frontOfficeId)).toBeNull();
    const [row] = await q(owner, "SELECT status::text, token_no, token_issued_at IS NOT NULL AS issued, cancelled_at IS NOT NULL AS stamped FROM encounter WHERE id = $1", [waiting.id]);
    expect(row).toEqual({ status: "CANCELLED", token_no: waiting.token_no, issued: true, stamped: true });
    const called = await panelVisit();
    expect(await move(called.id, "status = 'IN_CONSULTATION'", w.doctor.userId)).toBeNull();
    expect(await move(called.id, "status = 'CANCELLED', cancel_reason = 'Left early'")).toBe("HIS11");
    await signNoteInSql(called);
    await outcomeInSql(called);
    expect(await move(called.id, "status = 'COMPLETED'", w.doctor.userId)).toBeNull();
    expect(await move(called.id, "status = 'CANCELLED', cancel_reason = 'Left early'")).toBe("HIS11");
    // Paid (WAITING with its receipt): it needs a refund.
    const paid = await dueVisit();
    const c = await cashier();
    expect((await payInSql(c.userId, c.sessionId, paid)).code).toBeNull();
    expect(await move(paid.id, "status = 'CANCELLED', cancel_reason = 'Left early'")).toBe("HIS11");
  });

  it("calling in is today-only, while finishing an IN_CONSULTATION visit works on a later day once signed (C8)", async () => {
    const yesterday = addDays(today, -1);
    const base = await visitCols({ status: "WAITING", payer_kind: "PANEL", price_list_id: w.panel.id, panel_reference: "TPA 4", service_date: yesterday });
    const { value: v, error } = await inTx(app, frontOfficeId, async (c) => {
      const cols = { ...base, token_no: await nextToken(c, base.doctor_staff_id, yesterday) };
      const id = await insert(c, "encounter", cols);
      await insert(c, "charge_exception", {
        patient_id: cols.patient_id,
        encounter_id: id,
        source_type: "OPD_CONSULTATION",
        source_id: id,
        service_id: cols.consultation_service_id,
        price_list_id: cols.price_list_id,
        service_date: yesterday,
        reason: "NOT_IN_LIST",
      });
      return { ...cols, id };
    });
    expect(error).toBeNull();
    expect(await move(v.id, "status = 'IN_CONSULTATION'", w.doctor.userId)).toBe("HIS11");
    // Yesterday's IN_CONSULTATION visit: finished today cleanly once a signed note exists (rolled back).
    const finish = await ownerCode(
      async (c) => {
        await c.query("UPDATE encounter SET status = 'IN_CONSULTATION', called_at = now() WHERE id = $1", [v.id]);
        await c.query("ALTER TABLE encounter ENABLE TRIGGER encounter_guard");
        await c.query("SELECT set_config('app.user_id', $1, true)", [w.doctor.userId]);
        const reviewId = await insert(c, "allergy_review", { encounter_id: v.id, list_digest: "b".repeat(64) });
        const noteId = await insert(c, "consultation_note", { encounter_id: v.id, doctor_staff_id: v.doctor_staff_id });
        await c.query("UPDATE consultation_note SET status = 'SIGNED', current_version = 1, version = version + 1 WHERE id = $1", [noteId]);
        const verId = await insert(c, "consultation_note_version", { note_id: noteId, version_no: 1, allergy_review_id: reviewId });
        await insert(c, "consultation_diagnosis", { note_version_id: verId, icd10_code: "J06.9", is_principal: true, line_no: 1 });
        await insert(c, "visit_outcome", { encounter_id: v.id, patient_id: v.patient_id, kind: "NONE", decided_by_staff_id: v.doctor_staff_id });
        await c.query("UPDATE encounter SET status = 'COMPLETED', version = version + 1 WHERE id = $1", [v.id]);
      },
      { disable: [["encounter", "encounter_guard"]], userId: w.doctor.userId },
    );
    expect(finish).toBeNull();
  });

  it("the version moves by one; what the visit is never changes; the app may not touch the other columns", async () => {
    const v = await dueVisit();
    expect(await sqlCode("UPDATE encounter SET status = 'CANCELLED', cancel_reason = 'Left early', version = 7 WHERE id = $1", [v.id], frontOfficeId)).toBe("HIS11");
    for (const set of ["visit_no = '1234567897'", "patient_id = patient_id", "called_at = now()", "service_date = service_date + 1"]) {
      expect(await sqlCode(`UPDATE encounter SET ${set} WHERE id = $1`, [v.id], frontOfficeId), set).toBe("42501");
    }
    // The payer columns are granted since slice 27 (the approved payer change writes them); the guard refuses them outside an approved change, on an OPD visit always.
    expect(await sqlCode("UPDATE encounter SET price_list_id = price_list_id WHERE id = $1", [v.id], frontOfficeId)).toBe("HIS11");
    // As the owner (past the grants), the guard still refuses a change of what the visit is.
    const otherDoctor = (await doctorIn(ctx, w.department.id)).staffId;
    expect(await ownerCode((c) => c.query("UPDATE encounter SET doctor_staff_id = $2, version = version + 1 WHERE id = $1", [v.id, otherDoctor]))).toBe("HIS11");
    expect(await ownerCode((c) => c.query("UPDATE encounter SET service_date = service_date + 1, version = version + 1 WHERE id = $1", [v.id]))).toBe("HIS11");
  });

  it("a paid visit is never cancelled (it needs a refund)", async () => {
    const v = await dueVisit();
    const c = await cashier();
    expect((await payInSql(c.userId, c.sessionId, v)).code).toBeNull();
    // Back to REGISTERED behind the guard's back (rolled back), then a cancel: refused because a receipt exists.
    const code = await ownerCode(async (cl) => {
      await cl.query("UPDATE encounter SET status = 'REGISTERED', token_no = NULL, token_issued_at = NULL WHERE id = $1", [v.id]);
      await cl.query("ALTER TABLE encounter ENABLE TRIGGER encounter_guard");
      await cl.query("UPDATE encounter SET status = 'CANCELLED', cancel_reason = 'Left early', version = version + 1 WHERE id = $1", [v.id]);
    }, { disable: [["encounter", "encounter_guard"]] });
    expect(code).toBe("HIS11");
  });
});

// ---- Charges and exceptions

describe("encounter: closing a visit as not seen (HIS11, HIS12; slice 9)", () => {
  const yesterday = () => addDays(today, -1);

  /**
   * A committed visit of yesterday: "due" (REGISTERED cash) or "panel" (WAITING with a token), with its charge. Made as
   * today's (the tariff is in force from today), then moved a day back by the owner with the two guards off.
   */
  async function oldVisit(kind) {
    const v = kind === "due" ? await dueVisit() : await panelVisit();
    const date = yesterday();
    // The guards go off and the dates change in one transaction; they come back in the next (pending trigger events forbid ALTER TABLE).
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      await owner.query("ALTER TABLE encounter DISABLE TRIGGER encounter_guard");
      await owner.query("ALTER TABLE charge DISABLE TRIGGER charge_guard");
      await owner.query("UPDATE encounter SET service_date = $2::date WHERE id = $1", [v.id, date]);
      await owner.query("UPDATE charge SET service_date = $2::date WHERE encounter_id = $1", [v.id, date]);
      await owner.query("COMMIT");
    } catch (e) {
      await owner.query("ROLLBACK");
      throw e;
    } finally {
      await owner.query("ALTER TABLE encounter ENABLE TRIGGER encounter_guard");
      await owner.query("ALTER TABLE charge ENABLE TRIGGER charge_guard");
    }
    return { ...v, service_date: date };
  }

  const reverseSql = (c, id) =>
    c.query(
      `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, service_id, doctor_staff_id, price_list_id, tariff_id, amount_paise, service_date, description, quantity)
       SELECT patient_id, encounter_id, source_type, source_id, 'REVERSAL', service_id, doctor_staff_id, price_list_id, tariff_id, amount_paise, service_date, description, quantity
         FROM charge WHERE source_type = 'OPD_CONSULTATION' AND source_id = $1 AND entry_type = 'CHARGE'`,
      [id],
    );

  /** The closing as the API writes it: the status change, then the reversal; `set` replaces the SET list, `reverse` false skips the reversal. */
  const closeInSql = (v, { set, reverse = true, userId = frontOfficeId } = {}) =>
    appCode(async (c) => {
      await c.query(`UPDATE encounter SET ${set ?? `status = 'NOT_SEEN', not_seen_reason = 'Never came back', not_seen_by_id = '${userId}'`}, version = version + 1 WHERE id = $1`, [v.id]);
      if (reverse) await reverseSql(c, v.id);
    }, userId);

  it("an earlier day's REGISTERED or WAITING visit closes with a reason, the acting user and the reversal; the database stamps the time and the token stays", async () => {
    const due = await oldVisit("due");
    expect(await closeInSql(due)).toBeNull();
    const [row] = await q(owner, "SELECT status::text, token_no, not_seen_reason, not_seen_by_id::text AS by, not_seen_at IS NOT NULL AS stamped, updated_by_id::text AS updater FROM encounter WHERE id = $1", [due.id]);
    expect(row).toEqual({ status: "NOT_SEEN", token_no: null, not_seen_reason: "Never came back", by: frontOfficeId, stamped: true, updater: frontOfficeId });
    expect(await q(owner, "SELECT entry_type::text AS kind FROM charge WHERE encounter_id = $1 ORDER BY entry_type", [due.id])).toEqual([{ kind: "CHARGE" }, { kind: "REVERSAL" }]);
    const panel = await oldVisit("panel");
    expect(await closeInSql(panel)).toBeNull();
    expect((await q(owner, "SELECT token_no, status::text FROM encounter WHERE id = $1", [panel.id]))[0]).toEqual({ token_no: expect.any(Number), status: "NOT_SEEN" });
  });

  it("not on the visit's own day, and not without a reason, the acting user's own name, or the token it had (HIS11)", async () => {
    const todays = await dueVisit();
    expect(await closeInSql(todays)).toBe("HIS11");
    const v = await oldVisit("due");
    expect(await closeInSql(v, { set: "status = 'NOT_SEEN', not_seen_by_id = '" + frontOfficeId + "'" })).toBe("HIS11");
    expect(await closeInSql(v, { set: "status = 'NOT_SEEN', not_seen_reason = 'Never came back', not_seen_by_id = '" + cashierId + "'" })).toBe("HIS11");
    expect(await closeInSql(v, { set: "status = 'NOT_SEEN', not_seen_reason = 'Never came back', not_seen_by_id = '" + frontOfficeId + "', token_no = 3" })).toBe("HIS11");
    expect(await closeInSql(v, { set: "status = 'NOT_SEEN', not_seen_reason = 'Never came back', not_seen_by_id = '" + frontOfficeId + "', cancel_reason = 'Left'" })).toBe("HIS11");
    expect((await q(owner, "SELECT status::text FROM encounter WHERE id = $1", [v.id]))[0].status).toBe("REGISTERED");
  });

  it("the unpaid fee is reversed in the same transaction (HIS11 at commit), and a reversal is only of a not-seen visit's fee (HIS12)", async () => {
    const v = await oldVisit("due");
    expect(await closeInSql(v, { reverse: false })).toBe("HIS11");
    expect((await q(owner, "SELECT status::text FROM encounter WHERE id = $1", [v.id]))[0].status).toBe("REGISTERED");
    const open = await oldVisit("due");
    expect(await appCode((c) => reverseSql(c, open.id), frontOfficeId)).toBe("HIS12"); // a visit still REGISTERED
    const todays = await panelVisit();
    expect(await appCode((c) => reverseSql(c, todays.id), frontOfficeId)).toBe("HIS12");
  });

  it("is final: no move out of NOT_SEEN, and its columns are refused on any other status", async () => {
    const v = await oldVisit("panel");
    expect(await closeInSql(v)).toBeNull();
    for (const set of ["status = 'WAITING'", "status = 'REGISTERED'", "status = 'CANCELLED', cancel_reason = 'Left early'", "status = 'NOT_SEEN'"]) {
      expect(await sqlCode(`UPDATE encounter SET ${set}, version = version + 1 WHERE id = $1`, [v.id], frontOfficeId), set).toBe("HIS11");
    }
    const open = await oldVisit("due");
    expect(await sqlCode("UPDATE encounter SET not_seen_reason = 'Never came back', version = version + 1 WHERE id = $1", [open.id], frontOfficeId)).toMatch(/^(23514|HIS11)$/);
    // The CHECK itself (the guard off): the three columns are set exactly when the status is NOT_SEEN, the reason is clean and 3+ characters.
    const checked = (set) => ownerCode((c) => c.query(`UPDATE encounter SET ${set} WHERE id = $1`, [open.id]), { disable: [["encounter", "encounter_guard"]] });
    expect(await checked("not_seen_reason = 'Never came back'")).toBe("23514");
    expect(await checked(`status = 'NOT_SEEN', not_seen_reason = 'Never came back', not_seen_by_id = '${frontOfficeId}'`)).toBe("23514"); // no time
    expect(await checked(`status = 'NOT_SEEN', not_seen_at = now(), not_seen_reason = 'no', not_seen_by_id = '${frontOfficeId}'`)).toBe("23514");
    expect(await checked(`status = 'NOT_SEEN', not_seen_at = now(), not_seen_reason = 'Never came back', not_seen_by_id = '${frontOfficeId}'`)).toBeNull(); // a consistent row: only the guard (on) says when
    expect(await sqlCode("UPDATE encounter SET status = 'NOT_SEEN', not_seen_reason = 'no', not_seen_by_id = $2, version = version + 1 WHERE id = $1", [open.id, frontOfficeId], frontOfficeId)).toMatch(/^(23514|HIS11)$/);
  });

  it("the fee of an earlier day's visit is not collected: REGISTERED -> WAITING is refused (HIS11)", async () => {
    const v = await oldVisit("due");
    const c = await cashier();
    expect((await payInSql(c.userId, c.sessionId, v)).code).toBe("HIS11");
    expect((await q(owner, "SELECT status::text FROM encounter WHERE id = $1", [v.id]))[0].status).toBe("REGISTERED");
  });

  it("grants: the app updates only the three new columns more; reports read the time, never the reason or who", async () => {
    const priv = async (role, col, p) => (await owner.query("SELECT has_column_privilege($1, 'encounter', $2, $3) AS ok", [role, col, p])).rows[0].ok;
    for (const col of ["not_seen_at", "not_seen_reason", "not_seen_by_id"]) expect(await priv("his_app", col, "UPDATE"), col).toBe(true);
    expect(await priv("his_report", "not_seen_at", "SELECT")).toBe(true);
    expect(await priv("his_report", "not_seen_reason", "SELECT")).toBe(false);
    expect(await priv("his_report", "not_seen_by_id", "SELECT")).toBe(false);
  });
});

describe("charge and charge_exception (HIS12)", () => {
  it("a charge is never changed or deleted: no grant, and the guard refuses even the owner", async () => {
    const v = await dueVisit();
    expect(await sqlCode("UPDATE charge SET amount_paise = 1 WHERE id = $1", [v.chargeId])).toBe("42501");
    expect(await sqlCode("DELETE FROM charge WHERE id = $1", [v.chargeId])).toBe("42501");
    expect(await ownerCode((c) => c.query("UPDATE charge SET amount_paise = 1 WHERE id = $1", [v.chargeId]))).toBe("HIS12");
  });

  it("one charge per source and entry (charge_source_unique)", async () => {
    const v = await dueVisit();
    const { error } = await inTx(app, frontOfficeId, (c) => insert(c, "charge", chargeCols(v)));
    expect(error).toMatchObject({ code: "23505", constraint: "charge_source_unique" });
  });

  it.each([
    ["an amount the tariff does not say", { amount_paise: 49_999 }],
    ["a tariff of another list", { tariff_id: "PANEL_TARIFF" }],
    ["another patient", { patient_id: "OTHER_PATIENT" }],
    ["another date", { service_date: "2099-01-01" }],
    ["another consultation", { service_id: "FREE" }],
    ["a doctor who is not the visit's", { doctor_staff_id: "OTHER_DOCTOR" }],
  ])("refuses a charge with %s", async (_, over) => {
    const cols = await visitCols();
    const fill = { ...over };
    if (fill.tariff_id === "PANEL_TARIFF") fill.tariff_id = tariffs.panel;
    if (fill.patient_id === "OTHER_PATIENT") fill.patient_id = (await createPatient(ctx.prisma)).id;
    if (fill.service_id === "FREE") fill.service_id = w.services.free.id;
    if (fill.doctor_staff_id === "OTHER_DOCTOR") fill.doctor_staff_id = (await doctorIn(ctx, w.department.id)).staffId;
    const code = await appCode(async (c) => {
      const id = await insert(c, "encounter", cols);
      await insert(c, "charge", chargeCols({ ...cols, id }, fill));
    }, frontOfficeId);
    expect(code).toBe("HIS12");
  });

  it("a cash charge above zero only on a visit still waiting for its fee", async () => {
    const base = await visitCols({ status: "WAITING" });
    const code = await appCode(async (c) => {
      const cols = { ...base, token_no: await nextToken(c) };
      const id = await insert(c, "encounter", cols);
      await insert(c, "charge", chargeCols({ ...cols, id }));
    }, frontOfficeId);
    expect(code).toBe("HIS12");
  });

  it("an exception only where no price is in force, with the right reason, and never beside a charge", async () => {
    const exceptionOf = (v, over = {}) => ({
      patient_id: v.patient_id,
      encounter_id: v.id,
      source_type: "OPD_CONSULTATION",
      source_id: v.id,
      service_id: v.consultation_service_id,
      price_list_id: v.price_list_id,
      service_date: today,
      reason: "NOT_IN_LIST",
      ...over,
    });
    const withToken = async (c, cols) => ({ ...cols, token_no: await nextToken(c) });
    // Priced: an exception is refused.
    const priced = await visitCols({ status: "WAITING" });
    expect(await appCode(async (c) => {
      const cols = await withToken(c, priced);
      const id = await insert(c, "encounter", cols);
      await insert(c, "charge_exception", exceptionOf({ ...cols, id }));
    }, frontOfficeId)).toBe("HIS12");
    // Unpriced: the reason must say which lists were tried.
    const unpriced = await visitCols({ status: "WAITING", consultation_service_id: w.services.unpriced.id });
    expect(await appCode(async (c) => {
      const cols = await withToken(c, unpriced);
      const id = await insert(c, "encounter", cols);
      await insert(c, "charge_exception", exceptionOf({ ...cols, id }, { reason: "NOT_IN_LIST_OR_CASH" }));
    }, frontOfficeId)).toBe("HIS12");
    // A service priced per doctor: the exception names the visit's doctor (resolvePrices asks for that doctor's row).
    const perDoctorUnpriced = await visitCols({ status: "WAITING", consultation_service_id: perDoctor.unpriced.id });
    expect(await appCode(async (c) => {
      const cols = await withToken(c, perDoctorUnpriced);
      const id = await insert(c, "encounter", cols);
      await insert(c, "charge_exception", exceptionOf({ ...cols, id }));
    }, frontOfficeId)).toBe("HIS12");
    expect((await inTx(app, frontOfficeId, async (c) => {
      const cols = await withToken(c, perDoctorUnpriced);
      const id = await insert(c, "encounter", cols);
      await insert(c, "charge_exception", exceptionOf({ ...cols, id }, { doctor_staff_id: w.doctor.staffId }));
    })).error).toBeNull();
    const { value: ok } = await inTx(app, frontOfficeId, async (c) => {
      const cols = await withToken(c, unpriced);
      const id = await insert(c, "encounter", cols);
      const exceptionId = await insert(c, "charge_exception", exceptionOf({ ...cols, id }));
      return { id, exceptionId };
    });
    expect(ok?.exceptionId).toEqual(expect.any(String));
    // One per source; never changed or deleted.
    const twice = await inTx(app, frontOfficeId, (c) => insert(c, "charge_exception", exceptionOf({ ...unpriced, id: ok.id })));
    expect(twice.error).toMatchObject({ code: "23505", constraint: "charge_exception_source_unique" });
    expect(await sqlCode("UPDATE charge_exception SET reason = 'NOT_IN_LIST_OR_CASH' WHERE id = $1", [ok.exceptionId])).toBe("42501");
    expect(await sqlCode("DELETE FROM charge_exception WHERE id = $1", [ok.exceptionId])).toBe("42501");
    expect(await ownerCode((c) => c.query("UPDATE charge_exception SET reason = 'NOT_IN_LIST' WHERE id = $1", [ok.exceptionId]))).toBe("HIS12");
  });

  it("a charge uses the first price in force, in resolvePrices' order: on a panel that falls back to cash, its own row before CASH", async () => {
    // The world's paid consultation: the fallback panel's own row (70,000) and the CASH row (50,000) are both in force.
    const base = await visitCols({ status: "WAITING", payer_kind: "PANEL", price_list_id: fallback.id, panel_reference: "FB 1" });
    const charge = (over) =>
      appCode(async (c) => {
        const cols = { ...base, token_no: await nextToken(c) };
        const id = await insert(c, "encounter", cols);
        await insert(c, "charge", chargeCols({ ...cols, id }, over));
      }, frontOfficeId);
    expect(await charge({ tariff_id: tariffs.cash, amount_paise: w.cashPaise })).toBe("HIS12");
    expect(await charge({ tariff_id: tariffs.fallbackOwn, amount_paise: 70_000 })).toBeNull();
  });

  it("a service priced per doctor: the doctor's row before the generic one, on the list and on CASH; the charge names the doctor exactly then", async () => {
    const charge = (base, over) =>
      appCode(async (c) => {
        const cols = base.status === "WAITING" ? { ...base, token_no: await nextToken(c) } : base;
        const id = await insert(c, "encounter", cols);
        await insert(c, "charge", chargeCols({ ...cols, id }, over));
      }, frontOfficeId);
    const doctor = w.doctor.staffId;
    // A cash visit: the doctor's CASH row (60,000) is in force, so the generic one (40,000) is refused.
    const cash = await visitCols({ consultation_service_id: perDoctor.priced.id });
    expect(await charge(cash, { tariff_id: tariffs.doctorGeneric, amount_paise: 40_000, doctor_staff_id: doctor })).toBe("HIS12");
    expect(await charge(cash, { tariff_id: tariffs.doctorGeneric, amount_paise: 40_000 })).toBe("HIS12"); // no doctor named
    expect(await charge(cash, { tariff_id: tariffs.doctorOwn, amount_paise: 60_000 })).toBe("HIS12"); // the doctor's row without the doctor
    expect(await charge(cash, { tariff_id: tariffs.doctorOwn, amount_paise: 60_000, doctor_staff_id: doctor })).toBeNull();
    // A panel that falls back to cash and has no row of its own: the doctor's CASH row before the generic CASH row.
    const panel = await visitCols({ status: "WAITING", payer_kind: "PANEL", price_list_id: fallback.id, panel_reference: "FB 2", consultation_service_id: perDoctor.priced.id });
    expect(await charge(panel, { tariff_id: tariffs.doctorGeneric, amount_paise: 40_000, doctor_staff_id: doctor })).toBe("HIS12");
    expect(await charge(panel, { tariff_id: tariffs.doctorOwn, amount_paise: 60_000, doctor_staff_id: doctor })).toBeNull();
    // A service not priced per doctor names no doctor.
    const plain = await visitCols();
    expect(await charge(plain, { doctor_staff_id: doctor })).toBe("HIS12");
  });

  it("CHECKs: an amount below zero or above a tariff's range (as the owner, the guard off)", async () => {
    const v = await dueVisit();
    for (const amount of [-1, 1_000_000_001]) {
      expect(await ownerCode((c) => c.query("UPDATE charge SET amount_paise = $2 WHERE id = $1", [v.chargeId, amount]), { disable: [["charge", "charge_guard"]] })).toBe("23514");
    }
    expect(await ownerCode((c) => c.query("UPDATE charge SET source_id = gen_random_uuid() WHERE id = $1", [v.chargeId]), { disable: [["charge", "charge_guard"]] })).toBe("23514");
  });
});

// ---- Cashier sessions

describe("cashier_session (HIS12)", () => {
  it("a cashier opens only their own session, OPEN; one OPEN session per cashier", async () => {
    const { user } = await loginAs(ctx, { roles: ["cashier"] });
    const cols = { cashier_user_id: user.id, counter_name: "Counter 1", business_date: today, opening_float_paise: 0 };
    expect((await inTx(app, cashierId, (c) => insert(c, "cashier_session", cols))).error?.code).toBe("HIS12");
    expect((await inTx(app, user.id, (c) => insert(c, "cashier_session", { ...cols, status: "CLOSED" }))).error?.code).toBe("HIS12");
    expect((await inTx(app, user.id, (c) => insert(c, "cashier_session", cols))).error).toBeNull();
    expect((await inTx(app, user.id, (c) => insert(c, "cashier_session", cols))).error).toMatchObject({ code: "23505", constraint: "cashier_session_one_open" });
  });

  it.each([
    ["a counter name with double spaces", { counter_name: "Counter  1" }],
    ["a counter name starting with a symbol", { counter_name: "=SUM(A1)" }],
    ["a negative float", { opening_float_paise: -1 }],
    ["a float above ten lakh rupees", { opening_float_paise: 100_000_001 }],
  ])("CHECK refuses %s", async (_, over) => {
    const { user } = await loginAs(ctx, { roles: ["cashier"] });
    const cols = { cashier_user_id: user.id, counter_name: "Counter 1", business_date: today, opening_float_paise: 0, ...over };
    expect((await inTx(app, user.id, (c) => insert(c, "cashier_session", cols))).error?.code).toBe("23514");
  });

  it("closing: once, by the same cashier, with the database's expected cash; a difference needs a reason; then frozen", async () => {
    const c = await cashier();
    const v = await dueVisit();
    expect((await payInSql(c.userId, c.sessionId, v)).code).toBeNull();
    const close = (set, userId = c.userId) => sqlCode(`UPDATE cashier_session SET status = 'CLOSED', version = version + 1, ${set} WHERE id = $1`, [c.sessionId], userId);
    expect(await close(`counted_cash_paise = ${w.cashPaise}, expected_cash_paise = ${w.cashPaise}`, cashierId)).toBe("HIS12"); // another cashier
    expect(await close(`counted_cash_paise = 1, expected_cash_paise = 1, difference_reason = 'Short'`)).toBe("HIS12"); // wrong expected
    expect(await close(`counted_cash_paise = 1, expected_cash_paise = ${w.cashPaise}`)).toBe("23514"); // a difference without a reason
    expect(await sqlCode("UPDATE cashier_session SET counter_name = 'Other' WHERE id = $1", [c.sessionId], c.userId)).toBe("42501");
    expect(await sqlCode(`UPDATE cashier_session SET status = 'CLOSED', version = version + 5, counted_cash_paise = ${w.cashPaise}, expected_cash_paise = ${w.cashPaise} WHERE id = $1`, [c.sessionId], c.userId)).toBe("HIS12");
    expect(await close(`counted_cash_paise = ${w.cashPaise}, expected_cash_paise = ${w.cashPaise}`)).toBeNull();
    expect(await sqlCode("UPDATE cashier_session SET difference_reason = 'Later note', version = version + 1 WHERE id = $1", [c.sessionId], c.userId)).toBe("HIS12");
    expect(await sqlCode("UPDATE cashier_session SET status = 'OPEN', version = version + 1 WHERE id = $1", [c.sessionId], c.userId)).toBe("HIS12");
    expect(await sqlCode("DELETE FROM cashier_session WHERE id = $1", [c.sessionId], c.userId)).toBe("42501");
  });
});

// ---- Receipts and allocations

describe("receipt and receipt_allocation (HIS12)", () => {
  it("a receipt only in the writer's own OPEN session", async () => {
    const mine = await cashier();
    const other = await cashier();
    const v = await dueVisit();
    expect((await payInSql(mine.userId, other.sessionId, v)).code).toBe("HIS12");
    expect((await payInSql(frontOfficeId, mine.sessionId, v)).code).toBe("HIS12");
    // Closed: refused.
    await inTx(app, mine.userId, (c) => c.query("UPDATE cashier_session SET status = 'CLOSED', version = 1, counted_cash_paise = 0, expected_cash_paise = 0 WHERE id = $1", [mine.sessionId]));
    expect((await payInSql(mine.userId, mine.sessionId, v)).code).toBe("HIS12");
    expect((await payInSql(other.userId, other.sessionId, v)).code).toBeNull();
  });

  it("a receipt only in a session of today (the database's date); an earlier day's session still closes", async () => {
    const { user } = await loginAs(ctx, { roles: ["cashier"] });
    const opened = await inTx(app, user.id, (c) =>
      insert(c, "cashier_session", { cashier_user_id: user.id, counter_name: "Counter 8", business_date: addDays(today, -1), opening_float_paise: 0 }),
    );
    expect(opened.error).toBeNull();
    const v = await dueVisit();
    const stale = await payInSql(user.id, opened.value, v);
    expect(stale.code).toBe("HIS12");
    expect(stale.message).toMatch(/today/);
    expect(await sqlCode("UPDATE cashier_session SET status = 'CLOSED', version = version + 1, counted_cash_paise = 0, expected_cash_paise = 0 WHERE id = $1", [opened.value], user.id)).toBeNull();
  });

  it("a receipt only for a visit still waiting for its fee: never a cancelled one, even when the cancel commits while the receipt waits", async () => {
    const c = await cashier();
    const cancelled = await dueVisit();
    expect(await cancelInSql(cancelled.id, frontOfficeId)).toBeNull();
    expect((await payInSql(c.userId, c.sessionId, cancelled, { skipVisit: true })).code).toBe("HIS12");
    // The race: front office's cancel holds the visit; the receipt (as a raw writer would, without moving the visit) waits for it, then sees CANCELLED.
    const raced = await dueVisit();
    const desk = new pg.Client({ connectionString: testDb().appUrl });
    await desk.connect();
    try {
      await desk.query("BEGIN");
      await desk.query("SELECT set_config('app.user_id', $1, true)", [frontOfficeId]);
      await desk.query("UPDATE encounter SET status = 'CANCELLED', cancel_reason = 'Left early', version = version + 1 WHERE id = $1", [raced.id]);
      await reverseFeeSql(desk, raced.id);
      const [{ pid }] = await q(app, "SELECT pg_backend_pid() AS pid");
      const paying = payInSql(c.userId, c.sessionId, raced, { skipVisit: true });
      const waits = async () => (await q(owner, "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted) AS w", [pid]))[0].w;
      for (let i = 0; i < 100 && !(await waits()); i++) await new Promise((r) => setTimeout(r, 50));
      expect(await waits()).toBe(true); // the receipt waits for the visit
      await desk.query("COMMIT");
      expect((await paying).code).toBe("HIS12");
    } finally {
      await desk.end();
    }
    expect(await q(owner, "SELECT count(*)::int AS n FROM receipt WHERE encounter_id = ANY($1::uuid[])", [[cancelled.id, raced.id]])).toEqual([{ n: 0 }]);
  });

  it("a receipt for the visit's patient only", async () => {
    const c = await cashier();
    const v = await dueVisit();
    const stranger = await createPatient(ctx.prisma);
    expect((await payInSql(c.userId, c.sessionId, v, { receipt: { patient_id: stranger.id } })).code).toBe("HIS12");
  });

  it("a charge is paid once: a second allocation of it is refused (receipt_allocation_charge_id_key); a paid visit takes no other receipt", async () => {
    const c = await cashier();
    const v = await dueVisit();
    // Two receipts for the one charge in one transaction, the visit still waiting for its fee for both.
    const twice = await inTx(app, c.userId, async (cl) => {
      for (let i = 0; i < 2; i++) {
        const id = await insert(cl, "receipt", {
          receipt_no: await nextReceiptNo(cl),
          cashier_session_id: c.sessionId,
          patient_id: v.patient_id,
          encounter_id: v.id,
          amount_paise: w.cashPaise,
          mode: "CASH",
        });
        await insert(cl, "receipt_allocation", { receipt_id: id, charge_id: v.chargeId, amount_paise: w.cashPaise });
      }
    });
    expect(twice.error).toMatchObject({ code: "23505", constraint: "receipt_allocation_charge_id_key" });
    expect((await payInSql(c.userId, c.sessionId, v)).code).toBeNull();
    expect((await payInSql(c.userId, c.sessionId, v, { skipVisit: true })).code).toBe("HIS12"); // WAITING: nothing more to pay
    expect(await q(owner, "SELECT count(*)::int AS n FROM receipt_allocation WHERE charge_id = $1", [v.chargeId])).toEqual([{ n: 1 }]);
  });

  it("an allocation pays a cash charge of the receipt's visit, for exactly its amount", async () => {
    const c = await cashier();
    const v = await dueVisit();
    expect((await payInSql(c.userId, c.sessionId, v, { allocation: { amount_paise: w.cashPaise - 1 }, receipt: { amount_paise: w.cashPaise - 1 } })).code).toBe("HIS12");
    const panel = await panelVisit();
    expect((await payInSql(c.userId, c.sessionId, v, { allocation: { charge_id: panel.chargeId } })).code).toBe("HIS12");
    const another = await dueVisit();
    expect((await payInSql(c.userId, c.sessionId, v, { allocation: { charge_id: another.chargeId } })).code).toBe("HIS12");
  });

  it("a receipt's allocations add up to its amount, checked at commit", async () => {
    const c = await cashier();
    const v = await dueVisit();
    const none = await payInSql(c.userId, c.sessionId, v, { skipAllocation: true, skipVisit: true });
    expect(none.code).toBe("HIS12");
    expect(none.message).toMatch(/add up/);
    const over = await payInSql(c.userId, c.sessionId, v, { receipt: { amount_paise: w.cashPaise + 100 } });
    expect(over.code).toBe("HIS12");
  });

  it.each([
    ["a card payment without a reference", { mode: "CARD" }],
    ["a cash payment with a reference", { reference: "X1" }],
    ["a reference starting with a symbol", { mode: "UPI", reference: "-12" }],
    ["an amount of zero", { amount_paise: 0 }],
  ])("CHECK refuses %s", async (_, receipt) => {
    const c = await cashier();
    const v = await dueVisit();
    expect((await payInSql(c.userId, c.sessionId, v, { receipt })).code).toBe("23514");
  });

  it("CHECK receipt_no_shape refuses a number of another shape (as the owner, the guard off)", async () => {
    const c = await cashier();
    const v = await dueVisit();
    const cols = { receipt_no: "RC-26-1", cashier_session_id: c.sessionId, patient_id: v.patient_id, encounter_id: v.id, amount_paise: w.cashPaise, mode: "CASH" };
    expect(await ownerCode((cl) => insert(cl, "receipt", cols), { disable: [["receipt", "receipt_guard"]], userId: c.userId })).toBe("23514");
  });

  it("a receipt's number is the value its year's counter handed out in the same transaction", async () => {
    const c = await cashier();
    const v = await dueVisit();
    const label = financialYearLabel(today);
    const counter = (cl) => currentValue(cl, "billing.receipt", label);
    expect((await payInSql(c.userId, c.sessionId, v, { number: async (cl) => receiptNumber(label, (await nextValue(cl, "billing.receipt", label)) + 1) })).code).toBe("HIS12");
    expect((await payInSql(c.userId, c.sessionId, v, { number: async (cl) => receiptNumber(label, (await counter(cl)) + 1) })).code).toBe("HIS12"); // not taken
    expect((await payInSql(c.userId, c.sessionId, v, { number: async (cl) => receiptNumber("9899", await nextValue(cl, "billing.receipt", label)) })).code).toBe("HIS12");
    expect((await payInSql(c.userId, c.sessionId, v, { number: async (cl) => `RC-${label}-${String(await nextValue(cl, "billing.receipt", label)).padStart(7, "0")}` })).code).toBe("HIS12");
    const paid = await payInSql(c.userId, c.sessionId, v);
    expect(paid.code).toBeNull();
    // The counter still stands at that number, so the guard lets another receipt carry it too: the unique index refuses the repeat.
    const [{ receipt_no: no }] = await q(owner, "SELECT receipt_no FROM receipt WHERE id = $1", [paid.id]);
    expect((await payInSql(c.userId, c.sessionId, await dueVisit(), { number: async () => no })).code).toBe("23505");
  });

  it("a receipt or token counter moves only with its record, at commit; other series are free (HIS13)", async () => {
    const label = financialYearLabel(today);
    const before = await currentValue(owner, "billing.receipt", label);
    expect(await appCode((c) => nextValue(c, "billing.receipt", label))).toBe("HIS13");
    expect(await appCode((c) => nextValue(c, "billing.receipt", "9899"))).toBe("HIS13"); // a new period starts only with its receipt
    expect(await appCode((c) => nextToken(c))).toBe("HIS13");
    expect(await appCode((c) => nextToken(c, w.doctor.staffId, addDays(today, 2)))).toBe("HIS13");
    expect(await appCode((c) => nextValue(c, "opd.token.not-a-doctor", today))).toBe("HIS13");
    expect(await appCode((c) => nextValue(c, tokenSeries(w.doctor.staffId), "P1"))).toBe("HIS13");
    expect(await currentValue(owner, "billing.receipt", label)).toBe(before);
    // nextInSeries stays generic: a series no record carries moves freely.
    expect(await appCode((c) => nextValue(c, `test.free.${randomInt(1e9)}`, "P1"))).toBeNull();
  });

  it("every counter move is audited (audit full, keyed series:period)", async () => {
    const v = await panelVisit();
    const rows = await q(owner, "SELECT action, user_id::text AS \"userId\" FROM audit_event WHERE table_name = 'number_series_counter' AND row_id = $1", [
      `${tokenSeries(v.doctor_staff_id)}:${today}`,
    ]);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => r.userId === frontOfficeId)).toBe(true);
  });

  it("receipts and allocations are never changed or deleted", async () => {
    const c = await cashier();
    const v = await dueVisit();
    const { id } = await payInSql(c.userId, c.sessionId, v);
    expect(await sqlCode("UPDATE receipt SET amount_paise = 1 WHERE id = $1", [id], c.userId)).toBe("42501");
    expect(await sqlCode("DELETE FROM receipt WHERE id = $1", [id], c.userId)).toBe("42501");
    expect(await sqlCode("UPDATE receipt_allocation SET amount_paise = 1 WHERE receipt_id = $1", [id], c.userId)).toBe("42501");
    expect(await sqlCode("DELETE FROM receipt_allocation WHERE receipt_id = $1", [id], c.userId)).toBe("42501");
    expect(await ownerCode((cl) => cl.query("UPDATE receipt SET reference = NULL WHERE id = $1", [id]))).toBe("HIS12");
    expect(await ownerCode((cl) => cl.query("UPDATE receipt_allocation SET amount_paise = amount_paise WHERE receipt_id = $1", [id]))).toBe("HIS12");
  });
});

// ---- Grants

describe("grants", () => {
  const TABLES = ["number_series_counter", "encounter", "charge", "charge_exception", "cashier_session", "receipt", "receipt_allocation"];

  it("his_app: SELECT and INSERT on each; UPDATE only of the columns the services write; never DELETE", async () => {
    const { rows } = await owner.query(
      `SELECT t AS table, has_table_privilege('his_app', t, 'DELETE') AS del, has_table_privilege('his_app', t, 'UPDATE') AS upd,
              has_table_privilege('his_app', t, 'INSERT') AS ins, has_table_privilege('his_app', t, 'SELECT') AS sel
         FROM unnest($1::text[]) t`,
      [TABLES],
    );
    for (const r of rows) expect(r, r.table).toMatchObject({ del: false, upd: false, ins: true, sel: true });
    const cols = await owner.query(
      `SELECT table_name, array_agg(column_name::text ORDER BY column_name) AS cols FROM information_schema.column_privileges
        WHERE grantee = 'his_app' AND privilege_type = 'UPDATE' AND table_name = ANY($1::text[]) GROUP BY table_name ORDER BY table_name`,
      [TABLES],
    );
    expect(Object.fromEntries(cols.rows.map((r) => [r.table_name, r.cols]))).toEqual({
      cashier_session: ["counted_cash_paise", "difference_reason", "expected_cash_paise", "status", "version"],
      charge_exception: ["charge_id", "resolved_at", "resolved_by_id"], // priced once (slice 10b)
      encounter: ["cancel_reason", "doctor_staff_id", "not_seen_at", "not_seen_by_id", "not_seen_reason", "panel_reference", "payer_kind", "price_list_id", "status", "token_no", "version"], // the payer columns: slice 27, the approved payer change
      number_series_counter: ["last_value"],
    });
  });

  it("his_report reads amounts and counts, never free text or the visit number, and writes nothing", async () => {
    report = new pg.Client({ connectionString: testDb().appUrl.replace(/\/\/[^@]+@/, "//") });
    const priv = async (table, column) =>
      (await owner.query("SELECT has_column_privilege('his_report', $1, $2, 'SELECT') AS ok", [table, column])).rows[0].ok;
    expect(await priv("encounter", "visit_no")).toBe(false);
    expect(await priv("encounter", "panel_reference")).toBe(false);
    expect(await priv("encounter", "cancel_reason")).toBe(false);
    expect(await priv("encounter", "token_no")).toBe(true);
    expect(await priv("receipt", "reference")).toBe(false);
    expect(await priv("receipt", "amount_paise")).toBe(true);
    expect(await priv("cashier_session", "difference_reason")).toBe(false);
    expect(await priv("cashier_session", "counted_cash_paise")).toBe(true);
    expect(await priv("charge", "amount_paise")).toBe(true);
    for (const t of TABLES) {
      for (const p of ["INSERT", "UPDATE", "DELETE"]) {
        expect((await owner.query("SELECT has_table_privilege('his_report', $1, $2) AS ok", [t, p])).rows[0].ok, `${t} ${p}`).toBe(false);
      }
    }
  });
});

// ---- Slice 4 clinical DB guarantees

describe("vitals, allergy review and consultation note (HIS14)", () => {
  it("vitals enforce plausibility, computed BMI, ACTIVE->ENTERED_IN_ERROR transition and immutability", async () => {
    const v = await panelVisit();
    // Valid vitals with BMI computed
    const ok = await inTx(app, w.doctor.userId, (c) =>
      insert(c, "vitals", {
        encounter_id: v.id,
        height_mm: 1700,
        weight_g: 70000,
        bmi_tenths: 242,
        flags: JSON.stringify({ BMI: "NORMAL" }),
      }),
    );
    expect(ok.error).toBeNull();
    const vid = ok.value;

    // Wrong BMI refused by CHECK vitals_bmi_computed
    expect(await appCode((c) => insert(c, "vitals", { encounter_id: v.id, height_mm: 1700, weight_g: 70000, bmi_tenths: 200, flags: "{}" }), w.doctor.userId)).toBe("23514");
    // Diastolic >= systolic refused
    expect(await appCode((c) => insert(c, "vitals", { encounter_id: v.id, systolic: 110, diastolic: 110, flags: "{}" }), w.doctor.userId)).toBe("23514");
    // All null refused
    expect(await appCode((c) => insert(c, "vitals", { encounter_id: v.id, flags: "{}" }), w.doctor.userId)).toBe("23514");

    // Immutable measurements on UPDATE
    expect(await sqlCode("UPDATE vitals SET pulse = 80 WHERE id = $1", [vid], w.doctor.userId)).toBe("42501");
    // ENTERED_IN_ERROR transition works once, then stays locked
    expect(await sqlCode("UPDATE vitals SET status = 'ENTERED_IN_ERROR', error_reason = 'Wrong cuff', version = 1 WHERE id = $1", [vid], w.doctor.userId)).toBeNull();
    expect(await sqlCode("UPDATE vitals SET status = 'ACTIVE', error_reason = NULL, version = 2 WHERE id = $1", [vid], w.doctor.userId)).toBe("HIS14");
  });

  it("signed consultation note versions and diagnoses are frozen and enforce allergy review + principal diagnosis in SQL", async () => {
    const v = await panelVisit();
    const other = await doctorIn(ctx, w.department.id);
    expect(await sqlCode("UPDATE encounter SET status = 'IN_CONSULTATION', version = version + 1 WHERE id = $1", [v.id], w.doctor.userId)).toBeNull();

    // Another doctor cannot insert or review allergies in SQL (HIS14)
    expect(await appCode((c) => insert(c, "allergy_review", { encounter_id: v.id, list_digest: "c".repeat(64) }), other.userId)).toBe("HIS14");
    expect(await appCode((c) => insert(c, "consultation_note", { encounter_id: v.id, doctor_staff_id: w.doctor.staffId }), other.userId)).toBe("HIS14");

    // Valid allergy review & note creation
    const revId = (await inTx(app, w.doctor.userId, (c) => insert(c, "allergy_review", { encounter_id: v.id, list_digest: "c".repeat(64) }))).value;
    expect(await sqlCode("UPDATE allergy_review SET list_digest = $2 WHERE id = $1", [revId, "d".repeat(64)], w.doctor.userId)).toBe("42501");

    const noteId = (await inTx(app, w.doctor.userId, (c) => insert(c, "consultation_note", { encounter_id: v.id, doctor_staff_id: w.doctor.staffId }))).value;
    // Signing without any diagnosis fails at commit (HIS14)
    expect(
      await appCode(async (c) => {
        await c.query("UPDATE consultation_note SET status = 'SIGNED', current_version = 1, version = version + 1 WHERE id = $1", [noteId]);
        await insert(c, "consultation_note_version", { note_id: noteId, version_no: 1, allergy_review_id: revId });
      }, w.doctor.userId),
    ).toBe("HIS14");

    // Signing without principal diagnosis fails at commit (HIS14)
    expect(
      await appCode(async (c) => {
        await c.query("UPDATE consultation_note SET status = 'SIGNED', current_version = 1, version = version + 1 WHERE id = $1", [noteId]);
        const verId = await insert(c, "consultation_note_version", { note_id: noteId, version_no: 1, allergy_review_id: revId });
        await insert(c, "consultation_diagnosis", { note_version_id: verId, icd10_code: "J06.9", is_principal: false, line_no: 1 });
      }, w.doctor.userId),
    ).toBe("HIS14");

    // Signing cleanly with one principal diagnosis succeeds and version is frozen
    const verId = (
      await inTx(app, w.doctor.userId, async (c) => {
        await c.query("UPDATE consultation_note SET status = 'SIGNED', current_version = 1, version = version + 1 WHERE id = $1", [noteId]);
        const vid = await insert(c, "consultation_note_version", { note_id: noteId, version_no: 1, allergy_review_id: revId });
        await insert(c, "consultation_diagnosis", { note_version_id: vid, icd10_code: "J06.9", is_principal: true, line_no: 1 });
        return vid;
      })
    ).value;
    expect(verId).toBeTruthy();
    expect(await sqlCode("UPDATE consultation_note_version SET complaints = 'Edited' WHERE id = $1", [verId], w.doctor.userId)).toBe("42501");
    expect(await sqlCode("UPDATE consultation_diagnosis SET qualifier = 'Edited' WHERE note_version_id = $1", [verId], w.doctor.userId)).toBe("42501");
  });

  it("diagnoses can join a signed version only in the signing transaction (HIS14); vitals can be struck out after the visit is finished", async () => {
    const v = await panelVisit();
    expect(await sqlCode("UPDATE encounter SET status = 'IN_CONSULTATION', version = version + 1 WHERE id = $1", [v.id], w.doctor.userId)).toBeNull();
    const vitalsId = (await inTx(app, w.doctor.userId, (c) => insert(c, "vitals", { encounter_id: v.id, pulse: 72, flags: JSON.stringify({ PULSE: "NORMAL" }) }))).value;
    const revId = (await inTx(app, w.doctor.userId, (c) => insert(c, "allergy_review", { encounter_id: v.id, list_digest: "c".repeat(64) }))).value;
    const noteId = (await inTx(app, w.doctor.userId, (c) => insert(c, "consultation_note", { encounter_id: v.id, doctor_staff_id: w.doctor.staffId }))).value;
    // A new note starts at version 1 (the client's "no note yet" is 0).
    expect((await q(owner, "SELECT version FROM consultation_note WHERE id = $1", [noteId]))[0].version).toBe(1);
    const verId = (
      await inTx(app, w.doctor.userId, async (c) => {
        await c.query("UPDATE consultation_note SET status = 'SIGNED', current_version = 1, version = version + 1 WHERE id = $1", [noteId]);
        const vid = await insert(c, "consultation_note_version", { note_id: noteId, version_no: 1, allergy_review_id: revId });
        await insert(c, "consultation_diagnosis", { note_version_id: vid, icd10_code: "J06.9", is_principal: true, line_no: 1 });
        return vid;
      })
    ).value;
    // Later, even the signing doctor cannot append a diagnosis to the frozen version.
    expect(await appCode((c) => insert(c, "consultation_diagnosis", { note_version_id: verId, icd10_code: "R50.9", is_principal: false, line_no: 2 }), w.doctor.userId)).toBe("HIS14");
    // And not even in a transaction that signs nothing new.
    expect(await ownerCode((c) => insert(c, "consultation_diagnosis", { note_version_id: verId, icd10_code: "R50.9", is_principal: false, line_no: 2 }), { userId: w.doctor.userId })).toBe("HIS14");

    // Finish the visit, then the wrong vitals can still be marked entered in error; new vitals cannot be added.
    await inTx(app, w.doctor.userId, (c) => insert(c, "visit_outcome", { encounter_id: v.id, patient_id: v.patient_id, kind: "NONE", decided_by_staff_id: v.doctor_staff_id }));
    const done = await sqlCode("UPDATE encounter SET status = 'COMPLETED', version = version + 1 WHERE id = $1", [v.id], w.doctor.userId);
    expect(done).toBeNull();
    expect(await appCode((c) => insert(c, "vitals", { encounter_id: v.id, pulse: 80, flags: JSON.stringify({ PULSE: "NORMAL" }) }), w.doctor.userId)).toBe("HIS14");
    expect(await sqlCode("UPDATE vitals SET status = 'ENTERED_IN_ERROR', error_reason = 'Wrong patient', version = 1 WHERE id = $1", [vitalsId], w.doctor.userId)).toBeNull();
    expect(await sqlCode("UPDATE vitals SET status = 'ACTIVE', error_reason = NULL, version = 2 WHERE id = $1", [vitalsId], w.doctor.userId)).toBe("HIS14");
  });

  it("vital range sets are frozen: sets start PROVISIONAL, ranges only into a set made in the same transaction, never updated, status not updatable", async () => {
    const version = randomInt(1000, 2_000_000_000);
    const setCols = (over = {}) => ({ version, effective_from: "2040-01-01", ...over });
    expect(await appCode((c) => insert(c, "vital_range_set", setCols({ status: "APPROVED" })), w.doctor.userId)).toBe("HIS14");
    // A fresh set with its ranges in one transaction works.
    let setId;
    expect(
      await appCode(async (c) => {
        setId = await insert(c, "vital_range_set", setCols());
        await insert(c, "vital_range", { range_set_id: setId, measure: "PULSE", age_min_years: 0, low_scaled: 60, high_scaled: 100 });
      }, w.doctor.userId),
    ).toBeNull();
    const [row] = await q(owner, "SELECT id::text AS id FROM vital_range_set WHERE version = $1", [version]);
    // Later transaction: no new range into an existing set, not even the seeded one.
    const seeded = (await q(owner, "SELECT id::text AS id FROM vital_range_set WHERE version = 1"))[0].id;
    for (const id of [row.id, seeded]) {
      expect(await appCode((c) => insert(c, "vital_range", { range_set_id: id, measure: "SPO2", age_min_years: 0, low_scaled: 90, high_scaled: 100 }), w.doctor.userId)).toBe("HIS14");
    }
    // Ranges never change (the app has no UPDATE grant; the trigger refuses the owner too), and status is not updatable.
    expect(await sqlCode("UPDATE vital_range SET low_scaled = 1 WHERE range_set_id = $1", [seeded], w.doctor.userId)).toBe("42501");
    expect(await ownerCode((c) => c.query("UPDATE vital_range SET low_scaled = 1 WHERE range_set_id = $1", [seeded]))).toBe("HIS14");
    expect(await sqlCode("UPDATE vital_range_set SET status = 'APPROVED' WHERE id = $1", [row.id], w.doctor.userId)).toBe("42501");
  });

  it("ICD-10 titles are frozen for the app (a signed note shows the current title); a code can still be deactivated", async () => {
    expect(await sqlCode("UPDATE icd10_code SET title = 'Renamed' WHERE code = 'R05'", [], w.doctor.userId)).toBe("42501");
    expect(await sqlCode("UPDATE icd10_code SET active = true WHERE code = 'R05'", [], w.doctor.userId)).toBeNull();
  });

  it("reports cannot read patient clinical text or allergy tables", async () => {
    for (const t of ["patient_allergy", "patient_allergy_state", "vitals", "allergy_review", "consultation_note", "consultation_note_version", "consultation_diagnosis"]) {
      const { rows } = await owner.query("SELECT has_table_privilege('his_report', $1, 'SELECT') AS ok", [t]);
      expect(rows[0].ok, t).toBe(false);
    }
    for (const t of ["vital_range_set", "vital_range", "icd10_code"]) {
      const { rows } = await owner.query("SELECT has_table_privilege('his_report', $1, 'SELECT') AS ok", [t]);
      expect(rows[0].ok, t).toBe(true);
    }
  });
});
