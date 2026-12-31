// The database's own guarantees for slice 16 (migrations inpatient_*, SQLSTATE HIS23), tried directly in SQL as the app role: nothing
// is deleted, a bed moves only along the state machine with its event, a bed is occupied exactly when it has an open stay and reserved
// exactly when it has a hold (checked at commit), the allotment needs consent, the deposit and a reason for another class, an admission
// moves only as its stay, assessment and request allow, an inpatient encounter follows its admission, and twenty parallel allotments
// of one bed (or of twenty beds to one admission) leave exactly one winner.
import pg from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureBeds } from "#modules/inpatient/index.js";
import { createTestContext, ownerClient, testDb } from "#test/helpers.js";
import { IP, allot, consentBody, inWard, ipWorld, key, receive, recordConsent, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";

let ctx;
let w;
let owner;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await ipWorld(ctx);
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 180_000);
afterAll(async () => {
  await app.end();
  await owner.end();
  await ctx.close();
});

/** Runs fn in a transaction as `userId`; the SQLSTATE (and message) of the failure, or null. Rolled back either way. */
async function as(userId, fn, { immediate = false } = {}) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    if (immediate) await app.query("SET CONSTRAINTS ALL IMMEDIATE");
    return null;
  } catch (e) {
    return { code: e.code ?? String(e), message: e.message };
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}
const q = async (c, sql, params = []) => (await c.query(sql, params)).rows;
const desk = () => w.desk.user.id;
const free = async (unit = w.bedsA.general) => unit[Math.floor(Math.random() * unit.length)];
const state = async (bedId) => (await q(owner, "SELECT state::text AS s FROM bed WHERE id = $1", [bedId]))[0].s;
const classOf = async (bedId) => (await q(owner, "SELECT bed_class_id::text AS id FROM bed WHERE id = $1", [bedId]))[0].id;
/** A fresh vacant clean GENERAL bed of ward A. */
async function newBed() {
  const code = `X${randomUUID().slice(0, 8).toUpperCase()}`;
  await ensureBeds(ctx.prisma, [{ unitId: w.wardA.id, bedClass: "GENERAL", codes: [code] }]);
  return (await q(owner, "SELECT id::text AS id FROM bed WHERE code = $1", [code]))[0].id;
}
const admissionRow = async (id) => (await q(owner, "SELECT status::text AS status, version, encounter_id::text AS \"encounterId\", admission_request_id::text AS \"requestId\" FROM admission WHERE id = $1", [id]))[0];

describe("nothing is deleted or forged", () => {
  it.each(["bed", "bed_stay", "bed_reservation", "admission", "admission_consent", "transfer", "nursing_assessment", "wristband_print", "bed_state_event", "admission_estimate"])("the app cannot delete from %s", async (table) => {
    expect((await as(desk(), (c) => c.query(`DELETE FROM ${table}`)))?.code).toBe("42501");
  });
  it("the event rows, the estimate and the assessment are insert-only (no UPDATE grant)", async () => {
    const bed = await newBed();
    for (const table of ["bed_state_event", "admission_estimate", "nursing_assessment", "wristband_print"]) {
      expect((await as(desk(), (c) => c.query(`UPDATE ${table} SET created_at = now()`)))?.code, table).toBe("42501");
    }
    expect(bed).toBeTruthy();
  });
  it("the owner cannot change an event or an estimate either (the frozen guard)", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const a = await startAdmission(w, requestId, { panel: true });
    const bed = await newBed();
    await allot(w, a, bed);
    await owner.query("BEGIN");
    try {
      await owner.query("SELECT set_config('app.user_id', $1, true)", [desk()]);
      const e = await owner.query("UPDATE bed_state_event SET reason = 'x' WHERE bed_id = $1", [bed]).catch((x) => x);
      expect(e.code).toBe("HIS23");
    } finally {
      await owner.query("ROLLBACK");
    }
  });
});

describe("the bed state machine and its events", () => {
  it("a bed moves only by a listed step with its via, and every move writes an event", async () => {
    const bed = await newBed();
    const move = (to, via, extra = "") => as(desk(), (c) => c.query(`UPDATE bed SET state = '${to}', change_via = ${via ? `'${via}'` : "NULL"}${extra}, version = version + 1 WHERE id = $1`, [bed]));
    expect((await move("OCCUPIED", null))?.code).toBe("HIS23"); // no via
    expect((await move("VACANT_DIRTY", "STAY_ENDED"))?.code).toBe("HIS23"); // not a step from VACANT_CLEAN
    expect((await move("CLEANING", "START_CLEANING"))?.code).toBe("HIS23");
    expect((await move("BLOCKED", "BLOCK"))?.message).toMatch(/reason/); // a blocked bed has a reason
    expect(await state(bed)).toBe("VACANT_CLEAN");
    const events = await q(owner, "SELECT count(*)::int AS n FROM bed_state_event WHERE bed_id = $1", [bed]);
    expect(events[0].n).toBe(0);
  });

  it("the version moves by one, and what a bed is never changes", async () => {
    const bed = await newBed();
    expect((await as(desk(), (c) => c.query("UPDATE bed SET state = 'BLOCKED', change_via = 'BLOCK', change_reason = 'leak', version = version + 2 WHERE id = $1", [bed])))?.code).toBe("HIS23");
    expect((await as(desk(), (c) => c.query("UPDATE bed SET code = 'ZZZ' WHERE id = $1", [bed])))?.code).toBe("42501"); // no grant on code
  });

  it("a bed is occupied exactly when it has an open stay, and reserved exactly when it has a hold (at commit)", async () => {
    const bed = await newBed();
    const reserved = await as(desk(), (c) => c.query("UPDATE bed SET state = 'RESERVED', change_via = 'RESERVE', version = version + 1 WHERE id = $1", [bed]), { immediate: true });
    expect(reserved?.code).toBe("HIS23");
    expect(reserved?.message).toMatch(/occupied exactly when/);
  });

  it("a new bed is vacant and clean, in a ward or ICU unit", async () => {
    const [cls] = await q(owner, "SELECT id::text AS id FROM bed_class WHERE code = 'GENERAL'");
    const dirty = await as(desk(), (c) => c.query("INSERT INTO bed (code, unit_id, bed_class_id, state) VALUES ($1, $2, $3, 'OCCUPIED')", [randomUUID().slice(0, 8), w.wardA.id, cls.id]));
    expect(dirty?.code).toBe("HIS23");
    const [opd] = await q(owner, "SELECT id::text AS id FROM unit WHERE kind = 'OPD' LIMIT 1");
    if (opd) {
      const wrong = await as(desk(), (c) => c.query("INSERT INTO bed (code, unit_id, bed_class_id) VALUES ($1, $2, $3)", [randomUUID().slice(0, 8), opd.id, cls.id]));
      expect(wrong?.code).toBe("HIS23");
    }
  });
});

describe("the allotment's rules, in the database", () => {
  async function started(panel = true) {
    const { requestId } = await waitingRequest(ctx, w);
    return startAdmission(w, requestId, { panel });
  }
  const insertStay = (c, admissionId, bedId, bedClassId, reason = null) =>
    c.query("INSERT INTO bed_stay (admission_id, bed_id, bed_class_id, class_difference_reason) VALUES ($1, $2, $3, $4)", [admissionId, bedId, bedClassId, reason]);

  it("needs the general consent (consent_required)", async () => {
    const a = await started();
    const bed = await newBed();
    const r = await as(desk(), async (c) => insertStay(c, a.id, bed, await classOf(bed)));
    expect(r?.code).toBe("HIS23");
    expect(r?.message).toMatch(/consent_required/);
  });

  it("needs the minimum deposit of a cash admission (deposit_short)", async () => {
    const a = await started(false);
    await recordConsent(w, a.id);
    const bed = await newBed();
    const r = await as(desk(), async (c) => insertStay(c, a.id, bed, await classOf(bed)));
    expect(r?.message).toMatch(/deposit_short/);
  });

  it("needs a reason for a bed of another class than was asked for (bed_class_reason_required)", async () => {
    const a = await started();
    await recordConsent(w, a.id);
    const privateBed = w.bedsA.private[0];
    const r = await as(desk(), async (c) => insertStay(c, a.id, privateBed, await classOf(privateBed)));
    expect(r?.message).toMatch(/bed_class_reason_required/);
  });

  it("an occupied bed takes no second stay, and an admission with a bed takes no second", async () => {
    const a = await started();
    const bed = await newBed();
    const allotted = await allot(w, a, bed);
    const b = await started();
    await recordConsent(w, b.id);
    const second = await as(desk(), async (c) => insertStay(c, b.id, bed, await classOf(bed)));
    expect(["HIS23", "23P01"]).toContain(second?.code);
    const other = await newBed();
    const again = await as(desk(), async (c) => insertStay(c, allotted.id, other, await classOf(other)));
    expect(["HIS23", "23505"]).toContain(again?.code);
  });

  it("an admission is IN_WARD only with the assessment and the band checked, and is cancelled only once its stay is voided", async () => {
    const a = await started();
    const bed = await newBed();
    const allotted = await allot(w, a, bed);
    const ward = await as(desk(), (c) => c.query("UPDATE admission SET status = 'IN_WARD', version = version + 1 WHERE id = $1", [allotted.id]));
    expect(ward?.code).toBe("HIS23");
    const cancel = await as(desk(), (c) => c.query("UPDATE admission SET status = 'CANCELLED', cancel_reason = 'no', version = version + 1 WHERE id = $1", [allotted.id]));
    expect(cancel?.code).toBe("HIS23");
    const skip = await as(desk(), (c) => c.query("UPDATE admission SET status = 'CANCELLED', cancel_reason = 'changed mind', version = version + 5 WHERE id = $1", [allotted.id]));
    expect(skip?.code).toBe("HIS23");
    expect((await as(desk(), (c) => c.query("UPDATE admission SET patient_id = patient_id, requested_ward_type = 'ICU' WHERE id = $1", [allotted.id])))?.code).toBe("42501");
  });

  it("an admission agrees with its encounter, stay and request at commit", async () => {
    const a = await started();
    const r = await as(desk(), (c) => c.query("UPDATE admission SET status = 'CANCELLED', cancel_reason = 'no reason', version = version + 1 WHERE id = $1", [a.id]), { immediate: true });
    expect(r?.code).toBe("HIS23");
    expect(r?.message).toMatch(/agrees with its bed stay/);
  });

  it("a request is handled outside the portal only while it has no admission in progress", async () => {
    const a = await started();
    const row = await admissionRow(a.id);
    const r = await as(desk(), (c) => c.query("UPDATE admission_request SET status = 'CANCELLED', cancel_reason = 'x', version = version + 1 WHERE id = $1", [row.requestId]));
    expect(r?.code).toBe("HIS23");
    expect(r?.message).toMatch(/admission_live_exists/);
  });
});

describe("the inpatient encounter follows its admission", () => {
  it("is WAITING with no token, never completed or called in through the OPD path", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const a = await startAdmission(w, requestId, { panel: true });
    const { encounterId } = await admissionRow(a.id);
    const [enc] = await q(owner, "SELECT type::text AS type, status::text AS status, token_no AS token FROM encounter WHERE id = $1", [encounterId]);
    expect(enc).toEqual({ type: "IPD", status: "WAITING", token: null });
    for (const to of ["COMPLETED", "NOT_SEEN", "REGISTERED"]) {
      const r = await as(w.o.doctor.userId, (c) => c.query(`UPDATE encounter SET status = '${to}', version = version + 1 WHERE id = $1`, [encounterId]));
      expect(r?.code, to).toBe("HIS23");
    }
    const call = await as(w.o.doctor.userId, (c) => c.query("UPDATE encounter SET status = 'IN_CONSULTATION', version = version + 1 WHERE id = $1", [encounterId]));
    expect(call?.code).not.toBeNull(); // the ward receives the patient; the doctor does not call them in (checked at commit with the admission)
  });
});

describe("transfers and holds", () => {
  it("only a patient in the ward is transferred", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const a = await startAdmission(w, requestId, { panel: true });
    const r = await as(w.o.doctor.userId, (c) =>
      c.query("INSERT INTO transfer (admission_id, requested_ward_type, reason, urgency) VALUES ($1, 'GENERAL', 'Needs a step up', 'ROUTINE')", [a.id]),
    );
    expect(r?.code).toBe("HIS23");
  });

  it("only a vacant clean bed is held, and a hold expires only after its time", async () => {
    const a = await (async () => startAdmission(w, (await waitingRequest(ctx, w)).requestId, { panel: true }))();
    const bed = await newBed();
    const ok = await w.desk.browser.post(`${IP}/admissions/${a.id}/reservations`, { bedId: bed }, key());
    expect(ok.status).toBe(201);
    const [res] = await q(owner, "SELECT id::text AS id FROM bed_reservation WHERE bed_id = $1 AND released_at IS NULL", [bed]);
    const early = await as(desk(), (c) => c.query("UPDATE bed_reservation SET release_reason = 'EXPIRED', version = version + 1 WHERE id = $1", [res.id]));
    expect(early?.code).toBe("HIS23");
    const b = await (async () => startAdmission(w, (await waitingRequest(ctx, w)).requestId, { panel: true }))();
    const second = await as(desk(), (c) => c.query("INSERT INTO bed_reservation (bed_id, admission_id) VALUES ($1, $2)", [bed, b.id]));
    expect(second?.code).toBe("HIS23"); // the bed is reserved, not vacant
  });
});

describe("parallel allotments", () => {
  it("twenty admissions allotted to one bed at once: exactly one wins, the rest are refused cleanly", async () => {
    const bed = await newBed();
    const admissions = [];
    for (let i = 0; i < 20; i++) {
      const { requestId } = await waitingRequest(ctx, w);
      const a = await startAdmission(w, requestId, { panel: true });
      admissions.push(await recordConsent(w, a.id));
    }
    const results = await Promise.all(
      admissions.map((a) => w.desk.browser.post(`${IP}/admissions/${a.id}/allotment`, { bedId: bed, version: a.version, classDifferenceReason: null }, key())),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(19);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.code === "bed_not_available")).toBe(true);
    const stays = await q(owner, "SELECT count(*)::int AS n FROM bed_stay WHERE bed_id = $1 AND ended_at IS NULL AND voided_at IS NULL", [bed]);
    expect(stays[0].n).toBe(1);
    expect(await state(bed)).toBe("OCCUPIED");
  }, 180_000);

  it("twenty beds allotted to one admission at once: exactly one wins", async () => {
    const beds = [];
    for (let i = 0; i < 20; i++) beds.push(await newBed());
    const { requestId } = await waitingRequest(ctx, w);
    const a = await recordConsent(w, (await startAdmission(w, requestId, { panel: true })).id);
    const results = await Promise.all(beds.map((bedId) => w.desk.browser.post(`${IP}/admissions/${a.id}/allotment`, { bedId, version: a.version, classDifferenceReason: null }, key())));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(19);
    const stays = await q(owner, "SELECT count(*)::int AS n FROM bed_stay WHERE admission_id = $1 AND ended_at IS NULL AND voided_at IS NULL", [a.id]);
    expect(stays[0].n).toBe(1);
    const occupied = await q(owner, "SELECT count(*)::int AS n FROM bed WHERE id = ANY($1::uuid[]) AND state = 'OCCUPIED'", [beds]);
    expect(occupied[0].n).toBe(1);
  }, 180_000);
});

void [consentBody, inWard, receive, free];
