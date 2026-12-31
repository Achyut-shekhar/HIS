// Regression tests from the slice 16 safety probe (decision 0020): P1 allotting another bed than the one held,
// P2 an outcome change while an admission is started, P3 a transfer hold released without the transfer moving,
// P4 turnaround counted once per vacate, P5 a cancel that must not release another admission's new hold.
// P6 lock order: two desks allotting each other's lapsed-hold beds must not deadlock.
// Each test asserts the correct behaviour; all failed before the fixes.
import pg from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureBeds } from "#modules/inpatient/index.js";
import { createTestContext, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { consultVisit, recordOutcome } from "#test/opd-fixtures.js";
import { IP, getAdmission, inWard, ipWorld, key, recordConsent, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";

import pino from "pino";

let ctx;
let w;
let app;
// Every warning and error the app logs, so a 500 can be traced to its SQLSTATE.
const logged = [];
const captureLogger = pino({ level: "warn" }, { write: (line) => logged.push(JSON.parse(line)) });

beforeAll(async () => {
  ctx = await createTestContext({ logger: captureLogger, config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await ipWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 180_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const sqlOf = async (sql, params) => (await ownerExec(sql, params)).rows;
const post = (who, path, body, headers = key()) => who.browser.post(`${IP}${path}`, body, headers);
async function newBed(unit = w.wardA, bedClass = "GENERAL") {
  const code = `Q${randomUUID().slice(0, 8).toUpperCase()}`;
  await ensureBeds(ctx.prisma, [{ unitId: unit.id, bedClass, codes: [code] }]);
  return (await sqlOf("SELECT id::text AS id FROM bed WHERE code = $1", [code]))[0].id;
}
const bedState = async (id) => (await sqlOf("SELECT state::text AS s FROM bed WHERE id = $1", [id]))[0].s;
async function setExpiry(bedId, sqlExpr, reservedExpr) {
  await ownerExec("ALTER TABLE bed_reservation DISABLE TRIGGER bed_reservation_guard");
  try {
    await ownerExec(`UPDATE bed_reservation SET expires_at = ${sqlExpr}, reserved_at = ${reservedExpr} WHERE bed_id = $1 AND released_at IS NULL`, [bedId]);
  } finally {
    await ownerExec("ALTER TABLE bed_reservation ENABLE TRIGGER bed_reservation_guard");
  }
}

describe("P1 allotting a bed other than the one the admission holds", () => {
  it("P1a with a live hold on another bed: a clean answer, never a 500", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const a = await startAdmission(w, requestId, { panel: true });
    await recordConsent(w, a.id);
    const [x, y] = [await newBed(), await newBed()];
    const held = await post(w.desk, `/admissions/${a.id}/reservations`, { bedId: x });
    expect(held.status).toBe(201);
    const cur = await getAdmission(w.desk.browser, a.id);
    const res = await post(w.desk, `/admissions/${a.id}/allotment`, { bedId: y, version: cur.version, classDifferenceReason: null });
    expect(res.status).not.toBe(500);
  });

  it("P1b with an EXPIRED hold on another bed (4 h passed): a clean answer, never a 500", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const a = await startAdmission(w, requestId, { panel: true });
    await recordConsent(w, a.id);
    const [x, y] = [await newBed(), await newBed()];
    expect((await post(w.desk, `/admissions/${a.id}/reservations`, { bedId: x })).status).toBe(201);
    await setExpiry(x, "now() - interval '1 second'", "now() - interval '4 hours 1 second'");
    const cur = await getAdmission(w.desk.browser, a.id);
    // The app clock is frozen at the test start, so the board still calls this hold live; the database clock has passed expires_at.
    const res = await post(w.desk, `/admissions/${a.id}/allotment`, { bedId: y, version: cur.version, classDifferenceReason: null });
    expect(res.status).not.toBe(500);
  });
});

describe("P2 the OPD doctor changes the outcome while a portal admission is started for its request", () => {
  it("answers a clean 409, never a 500", async () => {
    const c = await consultVisit(ctx, w.o);
    const outcome = await recordOutcome(c.doctor.browser, c.visit, {
      kind: "ADMISSION",
      admission: { departmentId: w.o.department.id, consultantStaffId: w.consultant.staffId, wardType: "GENERAL", urgency: "ROUTINE", diagnosisCode: "J18.9", note: "Needs admission" },
    });
    const a = await startAdmission(w, outcome.admission.id, { panel: true });
    expect(a.status).toBe("STARTED");
    const res = await c.doctor.browser.put(`/api/v1/opd/visits/${c.visit.id}/outcome`, { version: outcome.version, kind: "NONE", note: null });
    expect(res.status).not.toBe(500);
    expect(res.status).toBe(409);
  });
});

describe("P3 a transfer holds a bed exactly while it is BED_HELD (raw SQL as his_app)", () => {
  it("refuses releasing a transfer's hold without moving the transfer", async () => {
    const ward = await inWard(ctx, w, await newBed());
    const tr = await post(w.doctor, `/admissions/${ward.admission.id}/transfers`, { wardType: "GENERAL", unitId: w.wardB.id, reason: "Step down", urgency: "ROUTINE" });
    expect(tr.status).toBe(201);
    const target = await newBed(w.wardB);
    const held = await post(w.desk, `/transfers/${tr.body.transfer.id}/hold`, { bedId: target, version: tr.body.transfer.version, classDifferenceReason: null }, {});
    expect(held.status).toBe(200);
    expect(held.body.transfer.status).toBe("BED_HELD");

    // as the app role: release the hold and free the bed, leave the transfer BED_HELD
    let err = null;
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [w.desk.user.id]);
      await app.query("UPDATE bed_reservation SET release_reason = 'RELEASED', version = version + 1 WHERE transfer_id = $1 AND released_at IS NULL", [tr.body.transfer.id]);
      await app.query("UPDATE bed SET state = 'VACANT_CLEAN', change_via = 'RELEASE', version = version + 1 WHERE id = $1", [target]);
      await app.query("COMMIT");
    } catch (e) {
      err = e;
      await app.query("ROLLBACK").catch(() => {});
    }
    const [t] = await sqlOf("SELECT status::text AS status, (SELECT count(*)::int FROM bed_reservation r WHERE r.transfer_id = t.id AND r.released_at IS NULL) AS holds FROM transfer t WHERE t.id = $1", [tr.body.transfer.id]);
    // what the API then does with it
    const release = await post(w.desk, `/transfers/${tr.body.transfer.id}/release`, { version: held.body.transfer.version }, {});
    expect(err?.code).toBe("HIS23");
    expect(t).toEqual({ status: "BED_HELD", holds: 1 });
    expect(release.status).toBe(200);
  });
});

describe("P4 turnaround today counts vacated -> ready once per vacate", () => {
  it("a bed vacated once and readied twice (the second after a block) is one turnaround, not two", async () => {
    const oldBed = await newBed();
    const ward = await inWard(ctx, w, oldBed);
    const tr = await post(w.doctor, `/admissions/${ward.admission.id}/transfers`, { wardType: "GENERAL", unitId: w.wardB.id, reason: "Step down", urgency: "ROUTINE" });
    const target = await newBed(w.wardB);
    const held = await post(w.desk, `/transfers/${tr.body.transfer.id}/hold`, { bedId: target, version: tr.body.transfer.version, classDifferenceReason: null }, {});
    const recv = await post(w.nurseB, `/transfers/${tr.body.transfer.id}/receive`, { version: held.body.transfer.version, wristbandChecked: true }, {});
    expect(recv.status).toBe(200);
    expect(await bedState(oldBed)).toBe("VACANT_DIRTY");
    const ver = async () => (await sqlOf("SELECT version FROM bed WHERE id = $1", [oldBed]))[0].version;
    const step = async (who, path, body = {}) => {
      const r = await post(who, `/beds/${oldBed}/${path}`, { version: await ver(), ...body }, {});
      expect(r.status, `${path} ${JSON.stringify(r.body)}`).toBe(200);
    };
    await step(w.housekeeper, "cleaning/start");
    await step(w.housekeeper, "cleaning/done");
    const before = (await w.ms.browser.get(`${IP}/operations/board`)).body.turnaround.count;
    await step(w.nurseA, "block", { reason: "Broken side rail" });
    await step(w.nurseA, "unblock");
    await step(w.housekeeper, "cleaning/start");
    await step(w.housekeeper, "cleaning/done");
    const after = (await w.ms.browser.get(`${IP}/operations/board`)).body.turnaround.count;
    expect(after).toBe(before);
  });
});

describe("P5 cancelling an admission whose expired hold another admission is taking at the same moment", () => {
  it("never releases the OTHER admission's new hold", async () => {
    const a1 = await startAdmission(w, (await waitingRequest(ctx, w)).requestId, { panel: true });
    const a2 = await startAdmission(w, (await waitingRequest(ctx, w)).requestId, { panel: true });
    const x = await newBed();
    expect((await post(w.desk, `/admissions/${a1.id}/reservations`, { bedId: x })).status).toBe(201);
    await setExpiry(x, "now() - interval '1 second'", "now() - interval '4 hours 1 second'"); // A1's hold has expired (database clock)
    const a1now = await getAdmission(w.desk.browser, a1.id);

    // Another connection holds the bed's row lock, so both requests queue on it: the reserve first, then the cancel.
    const blocker = new pg.Client({ connectionString: testDb().ownerUrl });
    await blocker.connect();
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM bed WHERE id = $1 FOR UPDATE", [x]);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const reserve = post(w.desk, `/admissions/${a2.id}/reservations`, { bedId: x });
    await sleep(400);
    const cancel = post(w.desk, `/admissions/${a1.id}/cancel`, { version: a1now.version, reason: "Patient went to another hospital" }, {});
    await sleep(400);
    await blocker.query("COMMIT");
    await blocker.end();
    const [r, c] = await Promise.all([reserve, cancel]);
    const holds = await sqlOf(
      "SELECT admission_id::text AS adm, release_reason AS why, released_at IS NOT NULL AS released FROM bed_reservation WHERE bed_id = $1 ORDER BY reserved_at",
      [x],
    );
    expect(await bedState(x)).toBe("RESERVED");
    expect(r.status).toBe(201);
    expect(c.status).toBe(200);
    const a2hold = holds.find((h) => h.adm === a2.id);
    expect(a2hold.released, "A2's reservation must still be live").toBe(false);
    expect(await bedState(x)).toBe("RESERVED");
  });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function expireHold(bedId) {
  await ownerExec("ALTER TABLE bed_reservation DISABLE TRIGGER bed_reservation_guard");
  try {
    await ownerExec(
      "UPDATE bed_reservation SET expires_at = now() - interval '1 second', reserved_at = now() - interval '4 hours 1 second' WHERE bed_id = $1 AND released_at IS NULL",
      [bedId],
    );
  } finally {
    await ownerExec("ALTER TABLE bed_reservation ENABLE TRIGGER bed_reservation_guard");
  }
}

describe("P6 lock order: two desks allot each other's expired-hold beds at the same moment", () => {
  it("both allotments succeed (no deadlock between the two beds)", async () => {
    const a = await startAdmission(w, (await waitingRequest(ctx, w)).requestId, { panel: true });
    const b = await startAdmission(w, (await waitingRequest(ctx, w)).requestId, { panel: true });
    await recordConsent(w, a.id);
    await recordConsent(w, b.id);
    const x = await newBed();
    const y = await newBed();
    expect((await post(w.desk, `/admissions/${a.id}/reservations`, { bedId: x })).status).toBe(201);
    expect((await post(w.desk, `/admissions/${b.id}/reservations`, { bedId: y })).status).toBe(201);
    await expireHold(x);
    await expireHold(y);
    const av = await getAdmission(w.desk.browser, a.id);
    const bv = await getAdmission(w.desk.browser, b.id);
    // Hold both live reservation rows so each allotment has locked its target bed before it goes on to its own old bed.
    const blocker = new pg.Client({ connectionString: testDb().ownerUrl });
    await blocker.connect();
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM bed_reservation WHERE bed_id = ANY($1::uuid[]) AND released_at IS NULL FOR UPDATE", [[x, y]]);
    const before = logged.length;
    const allotA = post(w.desk, `/admissions/${a.id}/allotment`, { bedId: y, version: av.version, classDifferenceReason: null });
    const allotB = post(w.desk, `/admissions/${b.id}/allotment`, { bedId: x, version: bv.version, classDifferenceReason: null });
    await sleep(600);
    await blocker.query("COMMIT");
    await blocker.end();
    const [ra, rb] = await Promise.all([allotA, allotB]);
    const codes = logged.slice(before).map((l) => JSON.stringify(l).match(/40P01|deadlock detected/)?.[0]).filter(Boolean);
    expect({ a: ra.status, b: rb.status, codes }).toEqual({ a: 200, b: 200, codes: [] });
    expect(await bedState(x)).toBe("OCCUPIED");
    expect(await bedState(y)).toBe("OCCUPIED");
  });
});
