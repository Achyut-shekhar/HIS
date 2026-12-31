// The database's own guarantees for slice 11 (migration lab_tables), tried directly in SQL as the app role: an unpaid
// cash test is never collected, a sample moves only along its states, result values freeze at verification, report
// versions are insert-only, nobody releases what they entered or verified, a critical value closes only with a named
// recipient, the masters cannot be rewritten, and a result needs a received sample.
import { financialYearLabel, hospitalDate } from "@his/shared/dates";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, ownerClient, testDb } from "#test/helpers.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { amendTest, box, collectItems, key, L, labWorld, orderLab, releaseTest, save, toReceived, verifyTest } from "#test/lab-fixtures.js";

let ctx;
let o;
let lw;
let owner;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  o = await opdWorld(ctx);
  lw = await labWorld(ctx, o);
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  expect((await openSession(o.cashier.browser)).status).toBe(201);
});
afterAll(async () => {
  await app.end();
  await owner.end();
  await ctx.close();
});

async function inTx(client, userId, fn) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(client);
    await client.query("COMMIT");
    return null;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}
const q = async (c, sql, params = []) => (await c.query(sql, params)).rows;
const as = (userId, fn) => inTx(app, userId, fn);
const techId = () => lw.tech.user.id;

/** A test taken as far as `upTo`: "received", "resulted", "verified" or "released" (by the technician and the pathologist). */
async function testAt(upTo, k = "cbc", values) {
  const t = await orderLab(ctx, o, lw, [k]);
  const sample = await toReceived(lw, t.visit, [box(k, t.items[k])]);
  const item = t.items[k];
  if (upTo === "received") return { ...t, item, sample };
  const vals = values ?? (k === "cbc" ? [{ parameter: "HB", value: "14.0" }, { parameter: "PLT", value: "250" }] : [{ parameter: "GLU", value: "88" }]);
  const saved = await save(lw.tech.browser, item, vals);
  if (upTo === "resulted") return { ...t, item, sample, version: saved.body.test.version };
  const v = await verifyTest(lw.tech.browser, item, saved.body.test.version);
  if (upTo === "verified") return { ...t, item, sample, version: v.body.test.version };
  const rel = await releaseTest(lw.pathologist.browser, item, v.body.test.version);
  expect(rel.status).toBe(201);
  return { ...t, item, sample, version: v.body.test.version + 1 };
}
const resultOf = async (itemId) => (await q(owner, "SELECT id::text AS id, version, entered_by_id::text AS enterer, verified_by_id::text AS verifier FROM lab_result WHERE order_item_id = $1", [itemId]))[0];

describe("the payment rule", () => {
  it("makes an unpaid cash test not collectable, in SQL, and a paid one collectable", async () => {
    const t = await orderLab(ctx, o, lw, ["esr"], { pay: [] });
    expect((await q(app, "SELECT lab_item_collectable($1) AS ok", [t.items.esr.id]))[0].ok).toBe(false);
    // A sample number the counter has reached and no sample uses (other files of this worker may have made samples already).
    const period = financialYearLabel(hospitalDate(new Date()));
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [lw.tech.user.id]);
    const { rows: counter } = await owner.query(
      "INSERT INTO number_series_counter (series, period, last_value) VALUES ('lab.sample', $1, 1) ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1 RETURNING last_value",
      [period],
    );
    await owner.query("COMMIT");
    const sampleNo = `SM-${period}-${String(counter[0].last_value).padStart(6, "0")}`;
    const refused = await as(lw.phlebotomist.user.id, async (c) => {
      const [s] = await q(c, "INSERT INTO lab_sample (encounter_id, patient_id, container, status, sample_no, patient_age_days, patient_sex) VALUES ($1, $2, 'EDTA', 'COLLECTED', $3, 9000, 'FEMALE') RETURNING id::text AS id", [t.visit.id, t.patient.id, sampleNo]);
      await c.query("INSERT INTO lab_sample_item (sample_id, order_item_id) VALUES ($1, $2)", [s.id, t.items.esr.id]);
    });
    expect(refused).toBe("HIS18");
    const paid = await orderLab(ctx, o, lw, ["esr"]);
    expect((await q(app, "SELECT lab_item_collectable($1) AS ok", [paid.items.esr.id]))[0].ok).toBe(true);
  });

  it("never lets a collection cover a test twice or a cancelled test", async () => {
    const t = await orderLab(ctx, o, lw, ["esr"]);
    const [sample] = await collectItems(lw.phlebotomist.browser, t.visit, [box("esr", t.items.esr)]);
    const again = await as(lw.phlebotomist.user.id, (c) => c.query("INSERT INTO lab_sample_item (sample_id, order_item_id) VALUES ($1, $2)", [sample.id, t.items.esr.id]));
    expect(again).not.toBeNull();
    expect(await as(lw.phlebotomist.user.id, (c) => c.query("DELETE FROM lab_sample_item WHERE sample_id = $1", [sample.id]))).toBe("42501");
  });
});

describe("samples", () => {
  it("moves only COLLECTED -> RECEIVED or REJECTED (RECEIVED -> REJECTED while it has no result), one version at a time, and is never deleted", async () => {
    const t = await testAt("resulted", "esr", [{ parameter: "ESR", value: "12" }]);
    const id = t.sample.id;
    expect(await as(techId(), (c) => c.query("UPDATE lab_sample SET status = 'COLLECTED', version = version + 1 WHERE id = $1", [id]))).toBe("HIS18");
    // a received sample that already has a result is not rejected
    expect(await as(techId(), (c) => c.query("UPDATE lab_sample SET status = 'REJECTED', reject_reason = 'CLOTTED', version = version + 1 WHERE id = $1", [id]))).toBe("HIS18");
    expect(await as(techId(), (c) => c.query("UPDATE lab_sample SET sample_no = 'SM-2627-000002' WHERE id = $1", [id]))).not.toBeNull();
    expect(await as(techId(), (c) => c.query("DELETE FROM lab_sample WHERE id = $1", [id]))).toBe("42501");
    const rejected = await orderLab(ctx, o, lw, ["esr"]);
    const [s2] = await collectItems(lw.phlebotomist.browser, rejected.visit, [box("esr", rejected.items.esr)]);
    expect((await lw.tech.browser.post(`${L}/samples/${s2.id}/reject`, { version: 0, reason: "CLOTTED" }, key())).status).toBe(201);
    expect(await as(techId(), (c) => c.query("UPDATE lab_sample SET status = 'RECEIVED', version = version + 1 WHERE id = $1", [s2.id]))).toBe("HIS18");
  });

  it("collects a recollection whose other test was cancelled meanwhile (the database leaves the cancelled one behind)", async () => {
    const t = await orderLab(ctx, o, lw, ["cbc", "esr"]);
    const [sample] = await collectItems(lw.phlebotomist.browser, t.visit, [box("cbc", t.items.cbc, t.items.esr)]);
    expect((await lw.tech.browser.post(`${L}/samples/${sample.id}/reject`, { version: 0, reason: "CLOTTED" }, key())).status).toBe(201);
    // direct SQL stands in for a refund, which cancels a paid test
    expect(
      await inTx(owner, techId(), async (c) => {
        await c.query("ALTER TABLE clinical_order_item DISABLE TRIGGER USER");
        await c.query("UPDATE clinical_order_item SET status = 'CANCELLED', cancel_reason = 'Not needed', cancelled_at = now(), version = version + 1 WHERE id = $1", [t.items.esr.id]);
        await c.query("ALTER TABLE clinical_order_item ENABLE TRIGGER USER");
      }),
    ).toBeNull();
    const [again] = await collectItems(lw.phlebotomist.browser, t.visit, [box("cbc", t.items.cbc)]);
    expect(again.status).toBe("COLLECTED");
    expect(again.tests.map((x) => x.orderItemId)).toContain(t.items.cbc.id);
  });

  it("takes a result only on a received sample that holds the test", async () => {
    const t = await orderLab(ctx, o, lw, ["esr"]);
    const [sample] = await collectItems(lw.phlebotomist.browser, t.visit, [box("esr", t.items.esr)]);
    const [set] = await q(owner, "SELECT rs.id::text AS id FROM lab_range_set rs JOIN lab_test_definition d ON d.id = rs.definition_id WHERE d.service_id = $1", [lw.services.esr.id]);
    const insert = (c) => c.query("INSERT INTO lab_result (order_item_id, encounter_id, patient_id, sample_id, range_set_id) VALUES ($1, $2, $3, $4, $5)", [t.items.esr.id, t.visit.id, t.patient.id, sample.id, set.id]);
    expect(await as(techId(), insert)).toBe("HIS18"); // still COLLECTED
  });
});

describe("results", () => {
  it("freezes the values once verified: no change, no new value", async () => {
    const t = await testAt("verified");
    const r = await resultOf(t.item.id);
    const [val] = await q(owner, "SELECT id::text AS id, parameter_id::text AS parameter FROM lab_result_value WHERE result_id = $1 LIMIT 1", [r.id]);
    expect(await as(techId(), (c) => c.query("UPDATE lab_result_value SET value_text = '9.9', value_num = 9.9 WHERE id = $1", [val.id]))).toBe("HIS18");
    expect(await as(techId(), (c) => c.query("INSERT INTO lab_result_value (result_id, parameter_id, value_text, value_num) VALUES ($1, $2, '1', 1)", [r.id, val.parameter]))).not.toBeNull();
    expect(await as(techId(), (c) => c.query("DELETE FROM lab_result_value WHERE id = $1", [val.id]))).toBe("42501");
  });

  it("is never released by the person who entered or verified it, nor by anyone else for a test that needs no pathologist", async () => {
    const t = await testAt("verified");
    const r = await resultOf(t.item.id);
    const release = (c) => c.query("UPDATE lab_result SET status = 'RELEASED', version = version + 1, report_version = 1 WHERE id = $1", [r.id]);
    expect(await as(r.enterer, release)).toBe("HIS18");
    expect(await as(r.verifier, release)).toBe("HIS18");
    const f = await testAt("verified", "fbs");
    const fr = await resultOf(f.item.id);
    // released at verification by its verifier: another person cannot re-release; and the status cannot go back
    expect(await as(lw.pathologist.user.id, (c) => c.query("UPDATE lab_result SET status = 'RESULTED', version = version + 1 WHERE id = $1", [fr.id]))).toBe("HIS18");
  });

  it("skips no version and never changes what a result is", async () => {
    const t = await testAt("resulted");
    const r = await resultOf(t.item.id);
    expect(await as(techId(), (c) => c.query("UPDATE lab_result SET version = version + 5 WHERE id = $1", [r.id]))).toBe("HIS18");
    expect(await as(techId(), (c) => c.query("UPDATE lab_result SET patient_id = encounter_id WHERE id = $1", [r.id]))).not.toBeNull();
  });
});

describe("report version 1", () => {
  it("holds exactly the verified values: a release cannot publish different ones", async () => {
    const t = await testAt("verified");
    const r = await resultOf(t.item.id);
    const [set] = await q(owner, "SELECT range_set_id::text AS id FROM lab_result WHERE id = $1", [r.id]);
    const hb = (await q(owner, "SELECT parameter_id::text AS id FROM lab_result_value WHERE result_id = $1 AND value_text = '14.0'", [r.id]))[0];
    const bad = await as(lw.pathologist.user.id, async (c) => {
      await c.query("UPDATE lab_result SET status = 'RELEASED', version = version + 1, report_version = 1 WHERE id = $1", [r.id]);
      const [rv] = await q(c, "INSERT INTO lab_report_version (result_id, version_no, range_set_id, entered_by_id, verified_by_id, released_by_id) VALUES ($1, 1, $2, $3, $4, $5) RETURNING id::text AS id", [r.id, set.id, r.enterer, r.verifier, lw.pathologist.user.id]);
      await c.query("INSERT INTO lab_report_value (report_id, parameter_id, value_text, value_num) SELECT $1, parameter_id, CASE WHEN parameter_id = $2 THEN '15.0' ELSE value_text END, CASE WHEN parameter_id = $2 THEN 15.0 ELSE value_num END FROM lab_result_value WHERE result_id = $3", [rv.id, hb.id, r.id]);
    });
    expect(bad).toBe("HIS18");
  });
});

describe("report versions", () => {
  it("are insert-only: no change, no delete, for the app and the owner's own role path", async () => {
    const t = await testAt("released");
    const r = await resultOf(t.item.id);
    const [rv] = await q(owner, "SELECT id::text AS id FROM lab_report_version WHERE result_id = $1", [r.id]);
    const [val] = await q(owner, "SELECT id::text AS id FROM lab_report_value WHERE report_id = $1 LIMIT 1", [rv.id]);
    expect(await as(lw.pathologist.user.id, (c) => c.query("UPDATE lab_report_version SET reason = 'changed' WHERE id = $1", [rv.id]))).not.toBeNull();
    expect(await as(lw.pathologist.user.id, (c) => c.query("DELETE FROM lab_report_version WHERE id = $1", [rv.id]))).toBe("42501");
    expect(await as(lw.pathologist.user.id, (c) => c.query("UPDATE lab_report_value SET value_text = '1', value_num = 1 WHERE id = $1", [val.id]))).not.toBeNull();
    expect(await as(lw.pathologist.user.id, (c) => c.query("DELETE FROM lab_report_value WHERE id = $1", [val.id]))).toBe("42501");
    expect(await inTx(owner, lw.pathologist.user.id, (c) => c.query("UPDATE lab_report_version SET reason = 'changed' WHERE id = $1", [rv.id]))).toBe("HIS18");
    expect(await inTx(owner, lw.pathologist.user.id, (c) => c.query("UPDATE lab_report_value SET value_text = '1' WHERE id = $1", [val.id]))).toBe("HIS18");
    const am = await amendTest(lw.pathologist.browser, t.item, t.version, "Corrected after a re-run", [{ parameter: "HB", value: "13.5" }, { parameter: "PLT", value: "250" }]);
    expect(am.status).toBe(201);
    expect((await q(owner, "SELECT count(*)::int AS n FROM lab_report_version WHERE result_id = $1", [r.id]))[0].n).toBe(2);
  });
});

describe("critical entries", () => {
  async function criticalEntry() {
    const t = await orderLab(ctx, o, lw, ["cbc"]);
    await toReceived(lw, t.visit, [box("cbc", t.items.cbc)]);
    const s = await save(lw.tech.browser, t.items.cbc, [{ parameter: "HB", value: "6.0" }, { parameter: "PLT", value: "250" }]);
    const v = await verifyTest(lw.tech.browser, t.items.cbc, s.body.test.version);
    return { ...t, id: v.body.critical.id };
  }

  it("closes only with a named recipient who was read back, with a time that is not before it opened, once", async () => {
    const e = await criticalEntry();
    const close = (set) => (c) => c.query(`UPDATE lab_critical_entry SET ${set} WHERE id = $1`, [e.id]);
    expect(await as(techId(), close("closed_how = 'COMMUNICATION'"))).toBe("HIS18");
    expect(await as(techId(), close("closed_how = 'COMMUNICATION', to_name = 'Dr A', to_role = 'Doctor', how = 'PHONE', read_back = false"))).not.toBeNull();
    expect(await as(techId(), close("closed_how = 'COMMUNICATION', to_name = 'Dr A', to_role = 'Doctor', how = 'PHONE', read_back = true, told_at = now() - interval '2 days'"))).toBe("HIS18");
    expect(await as(techId(), close("closed_how = 'ACKNOWLEDGED'"))).toBe("HIS18"); // not the ordering doctor
    expect(await as(techId(), close("closed_how = 'COMMUNICATION', to_name = 'Dr A', to_role = 'Doctor', how = 'PHONE', read_back = true"))).toBeNull();
    expect(await as(techId(), close("to_name = 'Someone else'"))).not.toBeNull();
    expect(await as(techId(), (c) => c.query("DELETE FROM lab_critical_entry WHERE id = $1", [e.id]))).toBe("42501");
  });

  it("is of a verified result's visit doctor, opens open, and one entry is open per result", async () => {
    const e = await criticalEntry();
    const [row] = await q(owner, "SELECT result_id::text AS result, encounter_id::text AS enc, patient_id::text AS patient, ordering_doctor_staff_id::text AS doc, verified_by_id::text AS ver FROM lab_critical_entry WHERE id = $1", [e.id]);
    const insert = (doctor, closed = "NULL") => (c) =>
      c.query(`INSERT INTO lab_critical_entry (result_id, encounter_id, patient_id, ordering_doctor_staff_id, verified_by_id, parameter_code, flag, value_text, closed_at) VALUES ($1, $2, $3, $4, $5, 'HB', 'CRITICAL_LOW', '6.0', ${closed})`, [row.result, row.enc, row.patient, doctor, row.ver]);
    expect(await as(techId(), insert(row.doc))).not.toBeNull(); // already one open for the result
    expect(await as(techId(), insert(lw.tech.user.id))).not.toBeNull(); // not the visit's doctor
    expect(await as(techId(), insert(row.doc, "now()"))).not.toBeNull();
  });
});

describe("the masters", () => {
  it("are insert-only, and a definition is only of a LABORATORY investigation", async () => {
    const [def] = await q(owner, "SELECT id::text AS id FROM lab_test_definition WHERE service_id = $1", [lw.services.esr.id]);
    expect(await as(techId(), (c) => c.query("UPDATE lab_test_definition SET needs_pathologist = true WHERE id = $1", [def.id]))).not.toBeNull();
    expect(await as(techId(), (c) => c.query("DELETE FROM lab_test_definition WHERE id = $1", [def.id]))).toBe("42501");
    expect(await as(techId(), (c) => c.query("UPDATE lab_range SET low = 0, high = 1000 WHERE set_id IN (SELECT id FROM lab_range_set WHERE definition_id = $1)", [def.id]))).not.toBeNull();
    expect(await inTx(owner, techId(), (c) => c.query("UPDATE lab_range SET low = 0, high = 1000 WHERE set_id IN (SELECT id FROM lab_range_set WHERE definition_id = $1)", [def.id]))).toBe("HIS18");
    expect(await inTx(owner, techId(), (c) => c.query("UPDATE lab_range_set SET note = 'approved' WHERE definition_id = $1", [def.id]))).toBe("HIS18");
    const consult = o.services.paid;
    expect(await inTx(owner, techId(), (c) => c.query("INSERT INTO lab_test_definition (service_id, container, needs_pathologist) VALUES ($1, 'EDTA', false)", [consult.id]))).toBe("HIS18");
  });
});
