// The database's own guarantees for slice 6 (migration pharmacy_prescriptions),
// tried directly in SQL as the app role: a prescription written only by the
// visit's own doctor, in consultation, after an allergy review; lines only in
// the transaction that writes their prescription and only for an active
// formulary drug in its own unit; one generic once per visit; a dose check
// that names its rule and says what the numbers say; frozen prescriptions
// (only SIGNED -> CANCELLED); frozen dose rule sets; append-only grants; what
// reports may read (HIS15).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedPharmacy } from "#modules/pharmacy/index.js";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createTestContext, loginAs, ownerClient, testDb } from "#test/helpers.js";
import { consultVisit, opdWorld, openSession, recordOutcome, signVisitNote } from "#test/opd-fixtures.js";

let ctx;
let w;
let owner;
let app;
let ruleSetId;
let item; // code -> id
let rule; // "PARA-TABLET" -> id
let cashierId;

beforeAll(async () => {
  ctx = await createTestContext();
  await seedPharmacy(ctx.prisma);
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  w = await opdWorld(ctx);
  cashierId = w.cashier.user.id;
  expect((await openSession(w.cashier.browser)).status).toBe(201);
  item = Object.fromEntries((await owner.query("SELECT code, id::text AS id FROM drug_item")).rows.map((r) => [r.code, r.id]));
  ruleSetId = (await owner.query("SELECT id::text AS id FROM dose_rule_set WHERE version = 1")).rows[0].id;
  const rules = (
    await owner.query(
      `SELECT r.id::text AS id, g.name, r.dose_unit::text AS unit FROM dose_rule r JOIN drug_generic g ON g.id = r.generic_id WHERE r.rule_set_id = $1`,
      [ruleSetId],
    )
  ).rows;
  rule = Object.fromEntries(rules.map((r) => [`${r.name}-${r.unit}`, r.id]));
});

afterAll(async () => {
  await app.end();
  await owner.end();
  await ctx.close();
});

async function inTx(client, userId, fn, { commit = true } = {}) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const value = await fn(client);
    await client.query(commit ? "COMMIT" : "ROLLBACK");
    return { value, error: null };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    return { value: undefined, error: { code: e.code, message: e.message } };
  }
}
const q = async (c, sql, params = []) => (await c.query(sql, params)).rows;
const code = async (fn, userId) => (await inTx(app, userId, fn)).error?.code ?? null;

const rx = (c, v, over = {}) =>
  q(
    c,
    `INSERT INTO prescription (encounter_id, patient_id, doctor_staff_id, dose_rule_set_id) VALUES ($1, $2, $3, $4) RETURNING id::text AS id`,
    [over.encounterId ?? v.visit.id, over.patientId ?? v.patient.id, over.doctorStaffId ?? v.doctor.staffId, over.ruleSetId ?? ruleSetId],
  ).then((r) => r[0].id);

const DEFAULT_LINE = { dose: 1, dose_unit: "TABLET", route: "ORAL", frequency: "TDS", duration_days: 3, allergy_check: "NONE", dose_check: "IN_RANGE" };
async function ln(c, v, prescriptionId, code_, over = {}) {
  const cols = { prescription_id: prescriptionId, encounter_id: v.visit.id, patient_id: v.patient.id, item_id: item[code_], position: 1, ...DEFAULT_LINE, dose_rule_id: rule["Paracetamol-TABLET"], ...over };
  const names = Object.keys(cols);
  return q(c, `INSERT INTO prescription_line (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id::text AS id`, Object.values(cols));
}
/** A prescription and a paracetamol line, as the doctor, in one transaction (committed unless `over` breaks it). */
const sign = (v, lineOver = {}, code_ = "PARA-500") =>
  inTx(app, v.doctor.userId, async (c) => {
    const id = await rx(c, v);
    await ln(c, v, id, code_, lineOver);
    return id;
  });

describe("prescription_guard (HIS15)", () => {
  it("lets the visit's own doctor write a prescription with a line, as SIGNED, version 0, signed now", async () => {
    const v = await consultVisit(ctx, w);
    const out = await sign(v);
    expect(out.error).toBeNull();
    const [row] = (await owner.query("SELECT status::text AS status, version, signed_at = created_at AS same, cancelled_at FROM prescription WHERE id = $1", [out.value])).rows;
    expect(row).toEqual({ status: "SIGNED", version: 0, same: true, cancelled_at: null });
  });

  it("refuses anyone but the visit's doctor, another doctor, and a doctor named for someone else", async () => {
    const v = await consultVisit(ctx, w);
    expect(await code((c) => rx(c, v), cashierId)).toBe("HIS15");
    const other = await loginAs(ctx, { roles: ["doctor"] });
    expect(await code((c) => rx(c, v), other.user.id)).toBe("HIS15");
    expect(await code((c) => rx(c, v, { doctorStaffId: other.staffId }), v.doctor.userId)).toBe("HIS15");
  });

  it("refuses before the allergy review, outside consultation, another patient, and a new CANCELLED one", async () => {
    const unreviewed = await consultVisit(ctx, w, { review: false });
    expect(await code((c) => rx(c, unreviewed), unreviewed.doctor.userId)).toBe("HIS15");
    const v = await consultVisit(ctx, w);
    const other = await consultVisit(ctx, w);
    expect(await code((c) => rx(c, v, { patientId: other.patient.id }), v.doctor.userId)).toBe("HIS15");
    expect(await code((c) => c.query("INSERT INTO prescription (encounter_id, patient_id, doctor_staff_id, dose_rule_set_id, status, cancel_reason, cancelled_at) VALUES ($1, $2, $3, $4, 'CANCELLED', 'abc', now())", [v.visit.id, v.patient.id, v.doctor.staffId, ruleSetId]), v.doctor.userId)).toBe("HIS15");
    // A finished visit takes no new prescription (finishing needs a signed note).
    const done = await consultVisit(ctx, w);
    await signVisitNote(done.doctor.browser, done.visit);
    await recordOutcome(done.doctor.browser, done.visit);
    const fin = await done.doctor.browser.post(`/api/v1/opd/visits/${done.visit.id}/finish`, { version: done.visit.version });
    expect(fin.status).toBe(200);
    expect(await code((c) => rx(c, done), done.doctor.userId)).toBe("HIS15");
  });

  it("refuses a prescription with no line at commit", async () => {
    const v = await consultVisit(ctx, w);
    expect(await code((c) => rx(c, v), v.doctor.userId)).toBe("HIS15");
  });

  it("changes only SIGNED -> CANCELLED, by the visit's doctor, with a reason, version +1; everything else is refused", async () => {
    const v = await consultVisit(ctx, w);
    const id = (await sign(v)).value;
    const cancel = (userId, set = "status = 'CANCELLED', cancel_reason = 'Wrong drug', version = 1") => code((c) => c.query(`UPDATE prescription SET ${set} WHERE id = $1`, [id]), userId);
    expect(await cancel(cashierId)).toBe("HIS15");
    expect(await cancel(v.doctor.userId, "status = 'CANCELLED', cancel_reason = 'Wrong drug', version = 5")).toBe("HIS15");
    expect(await cancel(v.doctor.userId, "status = 'CANCELLED', version = 1")).toBe("23514"); // no reason
    expect(await cancel(v.doctor.userId, "status = 'CANCELLED', cancel_reason = 'ab', version = 1")).toBe("23514");
    expect(await cancel(v.doctor.userId, "doctor_staff_id = doctor_staff_id")).toBe("42501"); // not a granted column
    expect(await cancel(v.doctor.userId)).toBeNull();
    const [row] = (await owner.query("SELECT status::text AS status, cancelled_at IS NOT NULL AS stamped, version FROM prescription WHERE id = $1", [id])).rows;
    expect(row).toEqual({ status: "CANCELLED", stamped: true, version: 1 });
    // Never back, never again.
    expect(await code((c) => c.query("UPDATE prescription SET status = 'SIGNED', cancel_reason = NULL, version = 2 WHERE id = $1", [id]), v.doctor.userId)).toBe("HIS15");
    expect(await cancel(v.doctor.userId, "status = 'CANCELLED', cancel_reason = 'Again', version = 2")).toBe("HIS15");
  });

  it("cannot be deleted", async () => {
    const v = await consultVisit(ctx, w);
    const id = (await sign(v)).value;
    expect(await code((c) => c.query("DELETE FROM prescription WHERE id = $1", [id]), v.doctor.userId)).toBe("42501");
    expect(await code((c) => c.query("DELETE FROM prescription_line WHERE prescription_id = $1", [id]), v.doctor.userId)).toBe("42501");
  });
});

describe("prescription_line_guard (HIS15)", () => {
  it("never changes, and gains no line after its prescription's transaction", async () => {
    const v = await consultVisit(ctx, w);
    const id = (await sign(v)).value;
    expect(await code((c) => c.query("UPDATE prescription_line SET duration_days = 4 WHERE prescription_id = $1", [id]), v.doctor.userId)).toBe("42501");
    expect(await code((c) => ln(c, v, id, "CET-10", { position: 2, dose_rule_id: null, dose_check: "NO_RULE" }), v.doctor.userId)).toBe("HIS15");
  });

  it("is an active formulary drug in its own unit, and one generic once per visit", async () => {
    const v = await consultVisit(ctx, w);
    expect((await sign(v, { dose_unit: "MG" })).error.code).toBe("HIS15"); // paracetamol 500 is dosed in tablets
    await inTx(owner, SYSTEM_USER_ID, (c) => c.query("UPDATE drug_item SET in_formulary = false WHERE code = 'CET-10'"));
    try {
      expect((await sign(v, { dose_check: "NO_RULE", dose_rule_id: null }, "CET-10")).error.code).toBe("HIS15");
    } finally {
      await inTx(owner, SYSTEM_USER_ID, (c) => c.query("UPDATE drug_item SET in_formulary = true WHERE code = 'CET-10'"));
    }
    expect((await sign(v)).error).toBeNull();
    // The syrup is the same generic: refused against the earlier prescription, and within one.
    expect((await sign(v, { dose_unit: "ML", dose_check: "NO_RULE", dose_rule_id: null }, "PARA-SYR")).error.code).toBe("HIS15");
    const w2 = await consultVisit(ctx, w);
    const twice = await inTx(app, w2.doctor.userId, async (c) => {
      const id = await rx(c, w2);
      await ln(c, w2, id, "PARA-500");
      await ln(c, w2, id, "PARA-SYR", { position: 2, dose_unit: "ML", dose_check: "NO_RULE", dose_rule_id: null });
    });
    expect(twice.error.code).toBe("HIS15");
  });

  it("names its rule and says what the numbers say; NO_RULE names none; reasons match the checks", async () => {
    const v = await consultVisit(ctx, w);
    expect((await sign(v, { dose: 3 })).error.code).toBe("HIS15"); // 3 tablets is out of range, but says IN_RANGE
    expect((await sign(v, { dose: 3, dose_check: "OUT_OF_RANGE", dose_override_reason: "Severe pain" })).error).toBeNull();
    const v2 = await consultVisit(ctx, w);
    expect((await sign(v2, { dose_check: "OUT_OF_RANGE", dose_override_reason: "Because" })).error.code).toBe("HIS15"); // in range, says out
    expect((await sign(v2, { dose_rule_id: rule["Ibuprofen-TABLET"] })).error.code).toBe("HIS15"); // another generic's rule
    expect((await sign(v2, { dose_rule_id: null })).error.code).toBe("HIS15"); // IN_RANGE without a rule
    expect((await sign(v2, { dose_check: "NO_RULE" })).error.code).toBe("23514"); // NO_RULE with a rule
    expect((await sign(v2, { allergy_check: "MATCH" })).error.code).toBe("23514"); // a match without its reason
    expect((await sign(v2, { allergy_override_reason: "Because" })).error.code).toBe("23514"); // a reason without a match
    expect((await sign(v2, { dose: 0, dose_check: "NO_RULE", dose_rule_id: null })).error.code).toBe("23514");
    expect((await sign(v2, { duration_days: 91 })).error.code).toBe("23514");
    expect((await sign(v2, { frequency: "SOS", dose: 2 })).error).toBeNull(); // SOS: single dose only
  });
});

describe("dose rule sets", () => {
  it("start PROVISIONAL, take rules only in their own transaction, and never change", async () => {
    const approved = await inTx(app, cashierId, (c) => c.query("INSERT INTO dose_rule_set (version, status, effective_from) VALUES (99, 'APPROVED', current_date)"));
    expect(approved.error.code).toBe("HIS15");
    const old = await inTx(app, cashierId, (c) =>
      c.query("INSERT INTO dose_rule (rule_set_id, generic_id, route, dose_unit, min_single, max_single, max_daily) SELECT $1, id, 'ORAL', 'MG', 1, 2, 3 FROM drug_generic LIMIT 1", [ruleSetId]),
    );
    expect(old.error.code).toBe("HIS15");
    expect(await code((c) => c.query("UPDATE dose_rule SET max_daily = 99999 WHERE rule_set_id = $1", [ruleSetId]), cashierId)).toBe("42501");
    expect(await code((c) => c.query("UPDATE dose_rule_set SET status = 'APPROVED' WHERE id = $1", [ruleSetId]), cashierId)).toBe("42501");
    // Another test file in this worker may have approved a newer set (the masters tests do): a new PROVISIONAL set is then refused (HIS20)
    // before the rule is tried, so the min-above-max check runs only while no approved set exists.
    const [{ approved: anyApproved }] = await q(owner, "SELECT EXISTS (SELECT 1 FROM dose_rule_set WHERE status = 'APPROVED') AS approved");
    if (anyApproved) return;
    const bad = await inTx(app, cashierId, async (c) => {
      const [{ id }] = await q(c, "INSERT INTO dose_rule_set (version, effective_from) VALUES (98, current_date) RETURNING id::text AS id");
      await c.query("INSERT INTO dose_rule (rule_set_id, generic_id, route, dose_unit, min_single, max_single, max_daily) SELECT $1, id, 'ORAL', 'MG', 5, 2, 3 FROM drug_generic LIMIT 1", [id]);
    });
    expect(bad.error.code).toBe("23514"); // min above max
  });
});

describe("grants", () => {
  it("his_app cannot change the drug master beyond its active flags, and his_report never reads instructions or reasons", async () => {
    expect(await code((c) => c.query("UPDATE drug_item SET code = 'X-1' WHERE code = 'CET-10'"), cashierId)).toBe("42501");
    expect(await code((c) => c.query("UPDATE drug_generic SET name = 'X' WHERE name = 'Cetirizine'"), cashierId)).toBe("42501");
    expect(await code((c) => c.query("DELETE FROM drug_item WHERE code = 'CET-10'"), cashierId)).toBe("42501");
    const priv = async (table, column) => (await owner.query("SELECT has_column_privilege('his_report', $1, $2, 'SELECT') AS ok", [table, column])).rows[0].ok;
    for (const [t, c] of [["prescription", "cancel_reason"], ["prescription_line", "instructions"], ["prescription_line", "allergy_override_reason"], ["prescription_line", "dose_override_reason"]]) {
      expect(await priv(t, c), `${t}.${c}`).toBe(false);
    }
    for (const [t, c] of [["prescription", "status"], ["prescription_line", "dose_check"], ["prescription_line", "item_id"]]) expect(await priv(t, c), `${t}.${c}`).toBe(true);
    for (const t of ["prescription", "prescription_line", "drug_item", "dose_rule"]) {
      for (const p of ["INSERT", "UPDATE", "DELETE"]) {
        expect((await owner.query("SELECT has_table_privilege('his_report', $1, $2) AS ok", [t, p])).rows[0].ok, `${t} ${p}`).toBe(false);
      }
    }
  });
});
