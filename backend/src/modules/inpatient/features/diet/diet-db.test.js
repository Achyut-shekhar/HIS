// The database's own guarantees for diet orders and the kitchen acknowledgement (slice 21, migration diet, HIS29), tried directly in SQL as the
// app role, every try rolled back: who may order for which patient, one ACTIVE order per admission, the frozen order and its one move,
// nil by mouth, the ranges, no DELETE, and the insert-only acknowledgement.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerExec, testDb } from "#test/helpers.js";
import { startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";
import { careWorld, wardPatient } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let app;
let p1;
let p2;
let notInWard;
let dietician;
let kitchen;
const user = {};
const staff = {};

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  dietician = await loginAs(ctx, { roles: ["dietician"] });
  kitchen = await loginAs(ctx, { roles: ["kitchen"] });
  const nurseA2 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
  p1 = (await wardPatient(ctx, w)).admission;
  p2 = (await wardPatient(ctx, w)).admission;
  const { requestId } = await waitingRequest(ctx, w);
  notInWard = await startAdmission(w, requestId, { panel: true });
  const people = { a: w.nurseA, a2: nurseA2, b: w.nurseB, diet: dietician, kit: kitchen, doctor: { user: { id: w.doctor.userId } } };
  for (const [k, p] of Object.entries(people)) {
    user[k] = p.user.id;
    staff[k] = (await ownerExec("SELECT staff_id::text AS s FROM app_user WHERE id = $1", [p.user.id])).rows[0].s;
  }
}, 300_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});

/** Runs fn as user `who` in a transaction that is always rolled back (or committed). Resolves to the SQLSTATE of the error, or null. */
async function inTx(who, fn, { commit = false } = {}) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [user[who]]);
    await fn(app);
    await app.query(commit ? "COMMIT" : "ROLLBACK");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}

const cols = { diet_type: "'SOFT'", modifiers: "ARRAY['DIABETIC']::text[]" };
/** Inserts an order for `adm` as the staff member `by`. `over` replaces columns; a value is raw SQL. */
const insert = (c, adm, by, over = {}, role = "WARD_NURSE") => {
  const v = { ...cols, ...over };
  return c.query(
    `INSERT INTO ip_diet_order (admission_id, patient_id, ordered_by_staff_id, ordered_by_role, ${Object.keys(v).join(", ")})
     SELECT a.id, a.patient_id, '${staff[by]}'::uuid, '${role}', ${Object.values(v).join(", ")} FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
    [adm.id],
  );
};
const NBM = { diet_type: "'NIL_BY_MOUTH'", modifiers: "ARRAY[]::text[]", nbm_reason: "'For surgery'" };

describe("who may order (HIS29)", () => {
  it("allows a nurse of the ward, and a dietician with the hospital-wide grant, for a patient IN_WARD in a bed", async () => {
    expect(await inTx("a", (c) => insert(c, p1, "a"))).toBeNull();
    expect(await inTx("diet", (c) => insert(c, p1, "diet", {}, "DIETICIAN"))).toBeNull();
  });

  it("refuses a nurse of another ward, a doctor, the kitchen, a nurse labelled a dietician, another author, a patient not in a bed, another patient's id", async () => {
    for (const who of ["b", "doctor", "kit"]) expect(await inTx(who, (c) => insert(c, p1, who)), who).toBe("HIS29");
    expect(await inTx("a", (c) => insert(c, p1, "a", {}, "DIETICIAN"))).toBe("HIS29");
    expect(await inTx("a", (c) => insert(c, p1, "a2"))).toBe("HIS29");
    expect(await inTx("diet", (c) => insert(c, notInWard, "diet", {}, "DIETICIAN"))).toBe("HIS29");
    expect(await inTx("a", (c) => c.query("INSERT INTO ip_diet_order (admission_id, patient_id, diet_type, ordered_by_staff_id, ordered_by_role) SELECT $1::uuid, p.id, 'NORMAL', $3::uuid, 'WARD_NURSE' FROM patient p, admission a WHERE a.id = $2::uuid AND p.id <> a.patient_id LIMIT 1", [p1.id, p1.id, staff.a]))).toBe("HIS29");
  });

  it("starts ACTIVE, version 0, replaced by nothing", async () => {
    expect(await inTx("a", (c) => insert(c, p1, "a", { status: "'SUPERSEDED'", superseded_at: "now()" }))).toBe("HIS29");
    expect(await inTx("a", (c) => insert(c, p1, "a", { version: "3" }))).toBe("HIS29");
    expect(await inTx("a", (c) => insert(c, p1, "a", { superseded_at: "now()" }))).toBe("HIS29");
  });

  it("stamps the time of ordering itself", async () => {
    let at;
    expect(await inTx("a", async (c) => { at = (await c.query("INSERT INTO ip_diet_order (admission_id, patient_id, diet_type, ordered_by_staff_id, ordered_by_role, ordered_at) SELECT a.id, a.patient_id, 'NORMAL', $2::uuid, 'WARD_NURSE', '2020-01-01' FROM admission a WHERE a.id = $1::uuid RETURNING (ordered_at > now() - interval '1 minute') AS fresh", [p2.id, staff.a])).rows[0].fresh; })).toBeNull();
    expect(at).toBe(true);
  });
});

describe("one ACTIVE order per admission and the shape", () => {
  it("refuses a second ACTIVE order, and allows one on another admission", async () => {
    expect(await inTx("a", async (c) => { await insert(c, p2, "a"); await insert(c, p2, "a"); })).toBe("23505");
    expect(await inTx("a", async (c) => { await insert(c, p1, "a"); await insert(c, p2, "a"); })).toBeNull();
  });

  it("keeps nil by mouth: a reason, no modifiers, preference or fluid limit; no reason or end on another diet; an end at most 72 hours ahead", async () => {
    expect(await inTx("a", (c) => insert(c, p1, "a", NBM))).toBeNull();
    expect(await inTx("a", (c) => insert(c, p1, "a", { ...NBM, nbm_until: "now() + interval '72 hours'" }))).toBeNull();
    for (const over of [{ nbm_reason: "NULL" }, { modifiers: "ARRAY['DIABETIC']::text[]" }, { food_preference: "'VEG'" }, { fluid_limit_ml: "500" }, { nbm_until: "now() + interval '73 hours'" }, { nbm_until: "now() - interval '1 hour'" }]) {
      expect(await inTx("a", (c) => insert(c, p1, "a", { ...NBM, ...over })), JSON.stringify(over)).toBe("23514");
    }
    expect(await inTx("a", (c) => insert(c, p1, "a", { nbm_reason: "'x'" }))).toBe("23514");
    expect(await inTx("a", (c) => insert(c, p1, "a", { nbm_until: "now() + interval '1 hour'" }))).toBe("23514");
  });

  it("keeps the values and the ranges", async () => {
    const bad = [
      { diet_type: "'SPICY'" },
      { modifiers: "ARRAY['KETO']::text[]" },
      { modifiers: "ARRAY['DIABETIC','DIABETIC']::text[]" },
      { modifiers: "NULL" },
      { food_preference: "'HALAL'" },
      { fluid_limit_ml: "99" },
      { fluid_limit_ml: "5001" },
      { energy_kcal: "499" },
      { energy_kcal: "5001" },
      { protein_g: "9" },
      { protein_g: "301" },
      { food_allergies: "''" },
      { instructions: "E'a\\nb'" },
      { nbm_reason: "''", diet_type: "'NIL_BY_MOUTH'", modifiers: "ARRAY[]::text[]" },
    ];
    for (const over of bad) expect(await inTx("a", (c) => insert(c, p1, "a", over)), JSON.stringify(over)).toBe("23514");
    expect(await inTx("a", (c) => insert(c, p1, "a", { food_allergies: `'${"x".repeat(201)}'` }))).toBe("22001");
    expect(await inTx("a", (c) => insert(c, p1, "a", { fluid_limit_ml: "100", energy_kcal: "500", protein_g: "10", food_preference: "'JAIN'", instructions: "'Small portions'" }))).toBeNull();
  });
});

describe("frozen orders and their one move (HIS29)", () => {
  let first;
  beforeAll(async () => {
    expect(await inTx("a", async (c) => (first = (await insert(c, p1, "a")).rows[0].id), { commit: true })).toBeNull();
  });
  const supersede = (c, id = first, set = "") => c.query(`UPDATE ip_diet_order SET status = 'SUPERSEDED', version = version + 1 ${set} WHERE id = $1::uuid`, [id]);

  it("allows no UPDATE of what was written (no grant), and DELETE is refused", async () => {
    for (const set of ["diet_type = 'NORMAL'", "food_preference = 'JAIN'", "ordered_at = now()", "ordered_by_staff_id = ordered_by_staff_id", "nbm_reason = 'x'", "modifiers = ARRAY[]::text[]"]) {
      expect(await inTx("a", (c) => c.query(`UPDATE ip_diet_order SET ${set} WHERE id = $1::uuid`, [first])), set).toBe("42501");
    }
    expect(await inTx("a", (c) => c.query("DELETE FROM ip_diet_order WHERE id = $1::uuid", [first]))).toBe("42501");
    expect(await inTx("a", (c) => c.query("TRUNCATE ip_diet_order"))).toBe("42501");
  });

  it("moves ACTIVE to SUPERSEDED by a nurse of the ward or a dietician, with the version, stamping the time", async () => {
    expect(await inTx("a", (c) => supersede(c))).toBeNull();
    expect(await inTx("diet", (c) => supersede(c))).toBeNull();
    expect(await inTx("a", async (c) => { await supersede(c); const r = await c.query("SELECT superseded_at IS NOT NULL AS stamped FROM ip_diet_order WHERE id = $1::uuid", [first]); expect(r.rows[0].stamped).toBe(true); })).toBeNull();
  });

  it("refuses a move by a nurse of another ward, a doctor, the kitchen, a skipped version, and a move back to ACTIVE", async () => {
    for (const who of ["b", "doctor", "kit"]) expect(await inTx(who, (c) => supersede(c)), who).toBe("HIS29");
    expect(await inTx("a", (c) => c.query("UPDATE ip_diet_order SET status = 'SUPERSEDED', version = version + 2 WHERE id = $1::uuid", [first]))).toBe("HIS29");
    expect(await inTx("a", (c) => c.query("UPDATE ip_diet_order SET status = 'SUPERSEDED' WHERE id = $1::uuid", [first]))).toBe("HIS29");
    expect(await inTx("a", async (c) => { await supersede(c); await c.query("UPDATE ip_diet_order SET status = 'ACTIVE', superseded_at = NULL, version = version + 1 WHERE id = $1::uuid", [first]); })).toBe("HIS29");
  });

  it("names the successor once: a later order of the same admission by the same member of staff", async () => {
    // the change as the service writes it: supersede, insert, name
    let second;
    expect(await inTx("a", async (c) => {
      await supersede(c);
      second = (await insert(c, p1, "a", { diet_type: "'NORMAL'", modifiers: "ARRAY[]::text[]" })).rows[0].id;
      await c.query("UPDATE ip_diet_order SET replaced_by_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [first, second]);
      await c.query("UPDATE ip_diet_order SET replaced_by_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [first, second]); // named twice
    })).toBe("HIS29");
    expect(await inTx("a", async (c) => {
      await supersede(c);
      second = (await insert(c, p1, "a", { diet_type: "'NORMAL'", modifiers: "ARRAY[]::text[]" })).rows[0].id;
      await c.query("UPDATE ip_diet_order SET replaced_by_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [first, second]);
    })).toBeNull();
    // another admission's order, another author's order, and naming an order that is still ACTIVE (not superseded)
    expect(await inTx("a", async (c) => {
      await supersede(c);
      const other = (await insert(c, p2, "a", { diet_type: "'NORMAL'", modifiers: "ARRAY[]::text[]" })).rows[0].id;
      await c.query("UPDATE ip_diet_order SET replaced_by_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [first, other]);
    })).toBe("HIS29");
    expect(await inTx("a", async (c) => {
      await c.query("UPDATE ip_diet_order SET replaced_by_id = $1::uuid, version = version + 1 WHERE id = $1::uuid", [first]);
    })).toBe("HIS29");
  });
});

describe("the kitchen acknowledgement (HIS29)", () => {
  it("is inserted by the kitchen or a dietician, stamping the time and the person", async () => {
    for (const who of ["kit", "diet"]) {
      expect(await inTx(who, async (c) => {
        const r = await c.query("INSERT INTO ip_kitchen_ack (acked_by_staff_id, acked_at) VALUES ($1::uuid, '2020-01-01') RETURNING acked_by_staff_id::text AS by, (acked_at > now() - interval '1 minute') AS fresh", [staff.a]);
        expect(r.rows[0]).toEqual({ by: staff[who], fresh: true }); // a forged person and time are overridden
      }), who).toBeNull();
    }
  });

  it("keeps seen_up_to, clamps a future one to now and fills a missing one with now", async () => {
    expect(await inTx("kit", async (c) => {
      const r = await c.query(
        "INSERT INTO ip_kitchen_ack (acked_by_staff_id, seen_up_to) VALUES ($1::uuid, now() + interval '2 days'), ($1::uuid, now() - interval '3 hours'), ($1::uuid, NULL) RETURNING (seen_up_to <= now()) AS clamped, (seen_up_to < now() - interval '2 hours' AND seen_up_to > now() - interval '4 hours') AS kept",
        [staff.a],
      );
      expect(r.rows.map((x) => [x.clamped, x.kept])).toEqual([[true, false], [true, true], [true, false]]);
    })).toBeNull();
  });

  it("is refused to a ward nurse and a doctor, never changed and never deleted", async () => {
    for (const who of ["a", "doctor", "b"]) expect(await inTx(who, (c) => c.query("INSERT INTO ip_kitchen_ack (acked_by_staff_id) VALUES ($1::uuid)", [staff[who]])), who).toBe("HIS29");
    let id;
    expect(await inTx("kit", async (c) => (id = (await c.query("INSERT INTO ip_kitchen_ack (acked_by_staff_id) VALUES ($1::uuid) RETURNING id::text AS id", [staff.kit])).rows[0].id), { commit: true })).toBeNull();
    expect(await inTx("kit", (c) => c.query("UPDATE ip_kitchen_ack SET acked_at = now() WHERE id = $1::uuid", [id]))).toBe("42501");
    expect(await inTx("kit", (c) => c.query("UPDATE ip_kitchen_ack SET seen_up_to = now() WHERE id = $1::uuid", [id]))).toBe("42501");
    expect(await inTx("kit", (c) => c.query("DELETE FROM ip_kitchen_ack WHERE id = $1::uuid", [id]))).toBe("42501");
  });
});
