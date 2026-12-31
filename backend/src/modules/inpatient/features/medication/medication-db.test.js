// The database's own guarantees for medicine orders and the interaction master (slice 20, migrations medication_masters and medication_orders),
// tried directly in SQL as the app role, every try rolled back (HIS28, HIS08); and the SQL slot function against the shared JS rule.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateSlots } from "@his/shared/medication-rules";
import { seedPharmacy } from "#modules/pharmacy/index.js";
import { createTestContext, loginAs, ownerExec, testDb } from "#test/helpers.js";
import { IP, careWorld, key, wardPatient } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let app;
let item;
let ph1;
let ph2;
let placed; // an order PENDING_VERIFY
let staffOf;

const body = (code, over = {}) => ({ itemId: item[code], dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null, ...over });
const place = async (code, over = {}) => {
  const { admission } = await wardPatient(ctx, w);
  const res = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, body(code, over), key());
  expect(res.status).toBe(201);
  return { admission, order: res.body.order };
};

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  await seedPharmacy(ctx.prisma);
  item = Object.fromEntries((await ownerExec("SELECT code, id::text AS id FROM drug_item")).rows.map((r) => [r.code, r.id]));
  ph1 = await loginAs(ctx, { roles: ["pharmacist"] });
  ph2 = await loginAs(ctx, { roles: ["pharmacist"] });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  placed = await place("PARA-500");
  const staff = async (u) => (await ownerExec("SELECT staff_id::text AS s FROM app_user WHERE id = $1", [u])).rows[0].s;
  staffOf = { ph1: await staff(ph1.user.id), ph2: await staff(ph2.user.id) };
}, 240_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});

/** Runs fn as `userId` in a transaction that is always rolled back: the error's SQLSTATE, or null when fn succeeded. */
async function inTx(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    await app.query("ROLLBACK");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}

describe("ip_med_order (HIS28)", () => {
  it("freezes the order: no column but status, verification, stop and version can change, and nothing is deleted", async () => {
    const id = placed.order.id;
    expect(await inTx(ph1.user.id, (c) => c.query("UPDATE ip_med_order SET dose = 2 WHERE id = $1", [id]))).toBe("42501");
    expect(await inTx(ph1.user.id, (c) => c.query("UPDATE ip_med_order SET frequency = 'OD' WHERE id = $1", [id]))).toBe("42501");
    expect(await inTx(ph1.user.id, (c) => c.query("DELETE FROM ip_med_order WHERE id = $1", [id]))).toBe("42501");
  });

  it("lets a pharmacist verify once with the version raised, and refuses a version that does not move", async () => {
    const id = placed.order.id;
    const verify = (c, v = 1) =>
      c.query("UPDATE ip_med_order SET status = 'VERIFIED', verified_by_staff_id = $2, verified_at = now(), version = $3 WHERE id = $1", [id, staffOf.ph1, v]);
    expect(await inTx(ph1.user.id, (c) => verify(c))).toBeNull();
    expect(await inTx(ph1.user.id, (c) => verify(c, 5))).toBe("HIS28");
    expect(await inTx(ph1.user.id, (c) => verify(c, 0))).toBe("HIS28");
    // the guard stamps the verifier as the signed-in user, whatever the statement names
    let stamped = null;
    expect(
      await inTx(ph1.user.id, async (c) => {
        await c.query("UPDATE ip_med_order SET status = 'VERIFIED', verified_by_staff_id = $2, verified_at = now(), version = 1 WHERE id = $1", [id, staffOf.ph2]);
        stamped = (await c.query("SELECT verified_by_staff_id::text AS s FROM ip_med_order WHERE id = $1", [id])).rows[0].s;
      }),
    ).toBeNull();
    expect(stamped).toBe(staffOf.ph1);
    // a doctor, a ward nurse and a cashier cannot verify
    for (const who of [w.doctor.userId ?? w.doctor.user?.id, w.nurseA.user.id, w.o.cashier.user.id]) {
      expect(await inTx(who, (c) => verify(c))).toBe("HIS28");
    }
  });

  it("refuses a second active order of the same generic on one admission, and an insert that is not what the API writes", async () => {
    const { admission } = await place("PARA-500");
    const res = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, body("PARA-500", { dose: 1 }), key());
    expect(res.status).toBe(409);
    const n = (await ownerExec("SELECT count(*)::int AS n FROM ip_med_order WHERE admission_id = $1", [admission.id])).rows[0].n;
    expect(n).toBe(1);
    // raw insert as a pharmacist, and as a doctor of another department, is refused
    const insert = (c) =>
      c.query(
        `INSERT INTO ip_med_order (admission_id, encounter_id, patient_id, generic_id, item_id, dose, dose_unit, route, frequency, days, start_at, stop_at, ordered_by_staff_id, status, version)
         SELECT o.admission_id, o.encounter_id, o.patient_id, o.generic_id, o.item_id, 1, o.dose_unit, o.route, 'OD', 1, now(), now() + interval '1 day', o.ordered_by_staff_id, 'PENDING_VERIFY', 0
         FROM ip_med_order o WHERE o.admission_id = $1`,
        [admission.id],
      );
    expect(await inTx(ph1.user.id, insert)).toBe("HIS28");
    expect(await inTx(w.stranger.userId, insert)).toBe("HIS28");
  });
});

describe("interaction master (HIS08)", () => {
  it("holds exactly the five provisional pairs of version 1", async () => {
    const sets = (await ownerExec("SELECT id::text AS id, version, status::text AS status FROM drug_interaction_set ORDER BY version")).rows;
    expect(sets[0]).toMatchObject({ version: 1, status: "PROVISIONAL" });
    const pairs = (await ownerExec("SELECT count(*)::int AS n FROM drug_interaction WHERE set_id = $1", [sets[0].id])).rows[0].n;
    expect(pairs).toBe(5);
  });

  it("is read-only for the app role, and frozen even for the owner", async () => {
    const set = (await ownerExec("SELECT id::text AS id FROM drug_interaction_set WHERE version = 1")).rows[0].id;
    const uid = ph1.user.id;
    expect(await inTx(uid, (c) => c.query("UPDATE drug_interaction SET advice = 'x' WHERE set_id = $1", [set]))).toBe("42501");
    expect(await inTx(uid, (c) => c.query("DELETE FROM drug_interaction WHERE set_id = $1", [set]))).toBe("42501");
    expect(await inTx(uid, (c) => c.query("INSERT INTO drug_interaction_set (version, status) VALUES (9, 'PROVISIONAL')"))).toBe("42501");
    const owner = async (sql) => {
      try {
        await ownerExec(sql, [set]);
        return null;
      } catch (e) {
        return e.code;
      }
    };
    expect(await owner("UPDATE drug_interaction SET advice = 'x' WHERE set_id = $1")).toBe("HIS08");
    expect(await owner("DELETE FROM drug_interaction WHERE set_id = $1")).toBe("HIS08");
    expect(await owner("UPDATE drug_interaction_set SET note = 'x' WHERE id = $1")).toBe("HIS08");
  });
});

describe("ip_med_slots equals the shared rule", () => {
  it("gives the same instants for every frequency across the IST midnight, with first dose now, and for a stopped order", async () => {
    for (const frequency of ["OD", "BD", "TDS", "QID", "HS", "STAT", "SOS"]) {
      const over =
        frequency === "STAT" ? { frequency, days: null } : frequency === "SOS" ? { frequency, days: 3, indication: "Pain", minIntervalHours: 6 } : { frequency, days: 3, firstDoseNow: frequency === "BD" };
      const { order } = await place("PARA-500", over);
      const r = (await ownerExec("SELECT start_at, stop_at, first_dose_now FROM ip_med_order WHERE id = $1", [order.id])).rows[0];
      const from = new Date(r.start_at.getTime() - 24 * 3600_000);
      const to = new Date(r.start_at.getTime() + 5 * 24 * 3600_000);
      const sql = (await ownerExec("SELECT s FROM ip_med_slots($1, $2, $3) AS s", [order.id, from, to])).rows.map((x) => x.s.toISOString());
      const js = generateSlots({ frequency, startAt: r.start_at, stopAt: r.stop_at, firstDoseNow: r.first_dose_now, from, to });
      expect(sql, frequency).toEqual(js);
    }
    // the midnight slot of QID is 18:30 UTC of the day before
    const { order } = await place("PARA-500", { frequency: "QID", days: 3 });
    const all = (await ownerExec("SELECT s FROM ip_med_slots($1, now() - interval '1 day', now() + interval '5 days') AS s", [order.id])).rows.map((x) => x.s.toISOString());
    expect(all.some((s) => s.endsWith("T18:30:00.000Z"))).toBe(true);
  });

  it("stops generating slots at the stop time and refuses a window over 31 days", async () => {
    const { order } = await place("PARA-500", { frequency: "TDS", days: 3 });
    const stop = await w.doctor.browser.post(`${IP}/medication-orders/${order.id}/stop`, { version: order.version, reason: "Not needed" }, key());
    expect(stop.status).toBe(200);
    const left = (await ownerExec("SELECT count(*)::int AS n FROM ip_med_slots($1, now() + interval '1 day', now() + interval '5 days')", [order.id])).rows[0].n;
    expect(left).toBe(0);
    await expect(ownerExec("SELECT * FROM ip_med_slots($1, now(), now() + interval '40 days')", [order.id])).rejects.toMatchObject({ code: "22023" });
  });
});
