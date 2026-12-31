// Regressions of the slice 30 review probes (Hospital HR 3 to 5). Each test is named for the finding it holds:
//   WF-M1 a person suspended after being rostered no longer counts toward a shift's target (service and database publish guard)
//   WF-M2 nobody punches for themselves through the punch-file import (service and database)
//   WF-M3 a cover or swap partner whose shift is still ON_LEAVE from a cancelled leave is refused up front, never a stuck request
//   WF-M4 a NIGHT shift on the last working date keeps its out-punch the next morning (service rule and database guard)
//   WF-M5 a draft roster's entry takes no punch from a published shift
//   WF-M6 a cover is named in the leave's own transaction (the database refuses it later)
//   WF-M7 / WF-P3 the database lets only HR or the keeper of a roster the leave touched cancel an approved leave
//   WF-M8 a note on a published shift changes only inside an amendment
//   WF-P1 the approvals detail of a leave follows the leave's own readers
//   WF-P2 a head of department without a department reads no unit's attendance (the scope fails closed)
//   WF-P4 after the demo seed the emergency head of department decides an emergency doctor's leave
// Every date is relative to now (never a fixed instant compared with the real clock); every roster, unit and person is made here with unique codes.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { parseHospitalTime, punchProblem } from "@his/shared/attendance-rules";
import { createPrisma } from "#platform/db/client.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { runDemoSeed } from "../src/demo-seed.js";
import { createClock, createTestContext, loginAs, ownerExec, testDb } from "#test/helpers.js";
import { APPROVALS, decide, entryOf, personLogin, publishedRoster, rosterOf } from "#test/leave-fixtures.js";
import { HR, addShifts, key, makeRoster, monday, newStaff, nurseLogin, rosterWorld, setNorm, staffIdOf, unitWithBeds } from "#test/roster-fixtures.js";

const wk = monday(1);
const day = (n) => addDays(wk, n);

describe("slice 30 review probes", () => {
  let ctx;
  let w;
  let app;
  beforeAll(async () => {
    ctx = await createTestContext();
    w = await rosterWorld(ctx);
    app = new pg.Client({ connectionString: testDb().appUrl });
    await app.connect();
  }, 120_000);
  afterAll(async () => {
    await app?.end();
    await ctx?.close();
  });

  /** Runs fn as `userId` in a transaction: the SQLSTATE of the failure or null; committed only when `commit`. */
  async function as(userId, fn, { commit = false } = {}) {
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
      await fn(app);
      await app.query(commit ? "COMMIT" : "ROLLBACK");
      return null;
    } catch (e) {
      await app.query("ROLLBACK").catch(() => {});
      return e.code ?? String(e);
    }
  }
  const ask = (who, body) => who.browser.post(`${HR}/me/leave`, { type: "CASUAL", reason: null, covers: [], ...body }, key());

  it("WF-M1: a rostered person who is then suspended no longer counts toward the target; Publish is refused by the service and by the database", async () => {
    const unit = await unitWithBeds(ctx, { beds: 0 });
    await setNorm(w.ns, { unitId: unit.id }, { shift: "MORNING", minimumStaff: 1, validFrom: wk });
    const nurse = await newStaff(ctx);
    const draft = await makeRoster(w.ns, { unitId: unit.id }, wk);
    const filled = await addShifts(w.ns, draft, Array.from({ length: 7 }, (_, i) => ({ staffId: nurse.id, date: day(i), shift: "MORNING" })));
    expect(filled.shortfalls).toEqual([]);
    const rec = await w.hrm.browser.get(`${HR}/staff/${nurse.id}`);
    expect(rec.status).toBe(200);
    const sus = await w.hrm.browser.patch(`${HR}/staff/${nurse.id}`, { version: rec.body.staff.version, status: "SUSPENDED" });
    expect(sus.status).toBe(200);

    const seen = (await w.ns.browser.get(`${HR}/rosters/${draft.id}`)).body.roster;
    expect(seen.shortfalls.filter((s) => s.shift === "MORNING")).toHaveLength(7);
    expect(seen.warnings.filter((x) => x.kind === "NOT_ROSTERABLE")).toHaveLength(7);
    const listed = (await w.ns.browser.get(`${HR}/rosters?unitId=${unit.id}`)).body.rosters.find((r) => r.id === draft.id);
    expect(listed.shortfallCount).toBe(7);

    let code = null;
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [w.ns.user.id]);
      await app.query("UPDATE hr_roster SET status = 'PUBLISHED', published_at = now(), published_by_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [draft.id, w.ns.user.id]);
    } catch (e) {
      code = e.code;
    } finally {
      await app.query("ROLLBACK");
    }
    expect(code).toBe("HIS39");

    const pub = await w.ns.browser.post(`${HR}/rosters/${draft.id}/publish`, { version: seen.version, acknowledgements: [] });
    expect(pub.status).toBe(409);
    expect(pub.body.code).toBe("roster_shortfall");
  });

  it("WF-M2: the importer's own row is refused, and the database refuses a file punch for the acting user's own staff record", async () => {
    const hrm = await loginAs(ctx, { roles: ["hr_manager"] });
    const own = await staffIdOf(hrm.user.id);
    const [{ employee_no: no }] = (await ownerExec("SELECT employee_no FROM staff WHERE id = $1::uuid", [own])).rows;
    const yesterday = addDays(hospitalDate(new Date()), -1);
    const res = await hrm.browser.post(`${HR}/attendance/imports`, { fileName: `self-${randomUUID().slice(0, 6)}.csv`, csv: `${no},${yesterday} 08:01,DOOR-1` }, key());
    expect(res.status).toBe(201);
    expect(res.body.import).toMatchObject({ added: 0, refused: 1 });
    expect(res.body.import.refusedRows).toEqual([{ line: 1, reason: "OWN_PUNCH" }]);
    expect((await ownerExec("SELECT count(*)::int AS n FROM hr_attendance_punch WHERE staff_id = $1::uuid", [own])).rows[0].n).toBe(0);

    const code = await as(hrm.user.id, async (c) => {
      const imp = randomUUID();
      await c.query("INSERT INTO hr_attendance_import (id, file_name, added, already_there, refused) VALUES ($1::uuid, 'self.csv', 1, 0, 0)", [imp]);
      await c.query("INSERT INTO hr_attendance_punch (staff_id, punched_at, source, device_code, import_id) VALUES ($1::uuid, now() - interval '1 day', 'DEVICE_FILE', 'DOOR-1', $2::uuid)", [own, imp]);
    });
    expect(code).toBe("HIS39");
  });

  /** p and c both on MORNING of day 3 of a published ward roster; c's leave for that day approved, then cancelled (her shift stays ON_LEAVE, WF11). */
  async function leftOnLeave() {
    const [p, c] = [await nurseLogin(ctx), await nurseLogin(ctx)];
    const { roster } = await publishedRoster(ctx, w.ns, [
      { staffId: p.staffId, day: 3, shift: "MORNING" },
      { staffId: c.staffId, day: 3, shift: "MORNING" },
    ]);
    const cl = await ask(c, { from: day(3), to: day(3) });
    expect(cl.status).toBe(201);
    expect((await decide(w.ns, cl.body.approvalRequest.id)).status).toBe(200);
    const cancel = await w.hrm.browser.post(`${HR}/leave/${cl.body.leave.id}/cancel`, { reason: "Needed on the ward after all" });
    expect(cancel.status).toBe(200);
    const r = await rosterOf(w.ns, roster.id);
    expect(entryOf(r, c.staffId, day(3), "MORNING").status).toBe("ON_LEAVE");
    return { p, c, roster: r, pEntry: entryOf(r, p.staffId, day(3), "MORNING").id };
  }

  it("WF-M3: a cover whose own shift is still ON_LEAVE from a cancelled leave is not offered and is refused at asking (cover_unavailable)", async () => {
    const { p, c, pEntry } = await leftOnLeave();
    const options = await p.browser.post(`${HR}/me/leave/cover-options`, { from: day(3), to: day(3) });
    if (options.status === 200) {
      const mine = options.body.shifts?.find((s) => s.entryId === pEntry);
      expect((mine?.options ?? []).map((x) => x.id)).not.toContain(c.staffId);
    }
    const asked = await ask(p, { from: day(3), to: day(3), covers: [{ entryId: pEntry, coverStaffId: c.staffId }] });
    expect(asked.status).toBe(409);
    expect(asked.body.code).toBe("cover_unavailable");
  });

  it("WF-M3: a swap handing that shift to them is refused when proposed (swap_unavailable, DOUBLE_BOOKED)", async () => {
    const { p, c, pEntry } = await leftOnLeave();
    const prop = await p.browser.post(`${HR}/swaps`, { entryId: pEntry, partnerStaffId: c.staffId, partnerEntryId: null }, key());
    expect(prop.status).toBe(409);
    expect(prop.body).toMatchObject({ code: "swap_unavailable", reason: "DOUBLE_BOOKED" });
  });

  it("WF-M4: a NIGHT shift on the last working date keeps its out-punch the next morning, in the service rule and the database guard", async () => {
    const last = day(2);
    const nurse = await newStaff(ctx, { lastWorkingDate: last });
    const unit = await unitWithBeds(ctx, { beds: 0 });
    const draft = await makeRoster(w.ns, { unitId: unit.id }, wk);
    const add = await w.ns.browser.post(`${HR}/rosters/${draft.id}/entries`, { version: draft.version, entries: [{ staffId: nurse.id, date: last, shift: "NIGHT" }] }, key());
    expect(add.status).toBe(200);
    const outAt = parseHospitalTime(`${addDays(last, 1)} 08:04`);
    expect(punchProblem(outAt, parseHospitalTime(`${addDays(last, 1)} 09:00`), last)).toBeNull();
    expect(punchProblem(parseHospitalTime(`${addDays(last, 1)} 12:01`), parseHospitalTime(`${addDays(last, 1)} 13:00`), last)).toBe("AFTER_LAST_WORKING_DAY");
    const hrm = await loginAs(ctx, { roles: ["hr_manager"] });
    const file = (at) => async (c) => {
      const imp = randomUUID();
      await c.query("INSERT INTO hr_attendance_import (id, file_name, added, already_there, refused) VALUES ($1::uuid, 'night.csv', 1, 0, 0)", [imp]);
      await c.query("INSERT INTO hr_attendance_punch (staff_id, punched_at, source, device_code, import_id) VALUES ($1::uuid, $2::timestamptz, 'DEVICE_FILE', 'D1', $3::uuid)", [nurse.id, at, imp]);
    };
    expect(await as(hrm.user.id, file(outAt))).toBeNull();
    expect(await as(hrm.user.id, file(parseHospitalTime(`${addDays(last, 1)} 12:01`)))).toBe("HIS39");
  });

  it("WF-M6: a cover named after the leave's approval was asked for is refused by the database, so the signed request can still be decided", async () => {
    const [p, c] = [await nurseLogin(ctx), await nurseLogin(ctx)];
    const { roster } = await publishedRoster(ctx, w.ns, [
      { staffId: p.staffId, day: 5, shift: "MORNING" },
      { staffId: p.staffId, day: 6, shift: "MORNING" },
    ]);
    const asked = await ask(p, { from: day(5), to: day(6) });
    expect(asked.status).toBe(201);
    const later = entryOf(roster, p.staffId, day(6), "MORNING").id;
    const code = await as(p.user.id, (x) => x.query("INSERT INTO hr_leave_cover (leave_id, entry_id, cover_staff_id) VALUES ($1::uuid, $2::uuid, $3::uuid)", [asked.body.leave.id, later, c.staffId]), { commit: true });
    const approve = await decide(w.ns, asked.body.approvalRequest.id);
    expect({ code, approve: approve.status }).toEqual({ code: "HIS39", approve: 200 });
  });

  it("WF-M7 and WF-P3: the database refuses the cancellation of an approved leave by a roster keeper who keeps none of its rosters; HR may", async () => {
    const doctor = await personLogin(ctx, { departmentId: w.dept1.id });
    const from = addDays(wk, 28);
    const asked = await ask(doctor, { from, to: from });
    expect(asked.status).toBe(201);
    expect((await decide(w.hod1, asked.body.approvalRequest.id)).status).toBe(200);
    const id = asked.body.leave.id;
    for (const outsider of [w.hod2, w.ns]) expect([403, 404]).toContain((await outsider.browser.post(`${HR}/leave/${id}/cancel`, { reason: "Not needed any more" })).status);
    const cancelSql = (uid) => (c) =>
      c.query("UPDATE hr_leave SET status = 'CANCELLED', cancel_reason = 'Not needed any more', cancelled_by_id = $2::uuid, cancelled_at = now() WHERE id = $1::uuid", [id, uid]);
    expect(await as(w.hod2.user.id, cancelSql(w.hod2.user.id))).toBe("HIS39");
    expect(await as(w.ns.user.id, cancelSql(w.ns.user.id))).toBe("HIS39");
    expect(await as(w.hrm.user.id, cancelSql(w.hrm.user.id))).toBeNull();
  });

  it("WF-M7: the keeper of the roster the leave took a shift off may cancel it in SQL", async () => {
    const n = await nurseLogin(ctx);
    await publishedRoster(ctx, w.ns, [{ staffId: n.staffId, day: 4, shift: "MORNING" }]);
    const asked = await ask(n, { from: day(4), to: day(4) });
    expect(asked.status).toBe(201);
    expect((await decide(w.ns, asked.body.approvalRequest.id)).status).toBe(200);
    const sql = (c) => c.query("UPDATE hr_leave SET status = 'CANCELLED', cancel_reason = 'Not needed now', cancelled_by_id = $2::uuid, cancelled_at = now() WHERE id = $1::uuid", [asked.body.leave.id, w.ns.user.id]);
    expect(await as(w.hod2.user.id, (c) => c.query("UPDATE hr_leave SET status = 'CANCELLED', cancel_reason = 'Not needed now', cancelled_by_id = $2::uuid, cancelled_at = now() WHERE id = $1::uuid", [asked.body.leave.id, w.hod2.user.id]))).toBe("HIS39");
    expect(await as(w.ns.user.id, sql)).toBeNull();
  });

  it("WF-M8: a note written on a PUBLISHED shift outside an amendment is refused by the database", async () => {
    const n = await nurseLogin(ctx);
    const { roster } = await publishedRoster(ctx, w.ns, [{ staffId: n.staffId, day: 1, shift: "MORNING" }]);
    const id = entryOf(roster, n.staffId, day(1), "MORNING").id;
    expect(await as(w.ns.user.id, (c) => c.query("UPDATE hr_roster_entry SET note = 'Changed without a reason' WHERE id = $1::uuid", [id]))).toBe("HIS39");
  });

  it("WF-P1: a head of another department and the nursing superintendent cannot open a doctor's leave request through the approvals; its decider can", async () => {
    const doctor = await personLogin(ctx, { departmentId: w.dept1.id });
    const from = addDays(wk, 21);
    const asked = await ask(doctor, { type: "MATERNITY", from, to: addDays(from, 2) });
    expect(asked.status).toBe(201);
    const { leave, approvalRequest } = asked.body;
    expect((await w.hod2.browser.get(`${HR}/leave/${leave.id}`)).status).toBe(404);
    expect((await w.ns.browser.get(`${HR}/leave/${leave.id}`)).status).toBe(404);
    expect((await w.hod1.browser.get(`${HR}/leave/${leave.id}`)).status).toBe(200);
    for (const outsider of [w.hod2, w.ns]) {
      const detail = await outsider.browser.get(`${APPROVALS}/${approvalRequest.id}`);
      expect(detail.body?.request?.detail?.leave?.type).toBeUndefined();
      expect([403, 404]).toContain(detail.status);
    }
    const decider = await w.hod1.browser.get(`${APPROVALS}/${approvalRequest.id}`);
    expect(decider.status).toBe(200);
    expect(decider.body.request.detail.leave.id).toBe(leave.id);
  });

  it("WF-P2: a head of department with no department of their own reads no unit's attendance and no Staff this shift card", async () => {
    const headWithoutDepartment = await loginAs(ctx, { roles: ["head_of_department"] });
    const nurse = await newStaff(ctx);
    const { unit } = await publishedRoster(ctx, w.ns, [{ staffId: nurse.id, day: 1, shift: "MORNING" }]);
    const range = { from: wk, to: day(6) };
    expect((await w.hod1.browser.post(`${HR}/attendance/search`, { unitId: unit.id, ...range })).status).toBe(404);
    expect((await w.hod1.browser.get(`${HR}/units/${unit.id}/shift-staff`)).status).toBe(404);
    expect((await headWithoutDepartment.browser.post(`${HR}/attendance/search`, { unitId: unit.id, ...range })).status).toBe(404);
    const everything = await headWithoutDepartment.browser.post(`${HR}/attendance/search`, range);
    const rows = everything.status === 200 ? everything.body.rows : [];
    expect(rows.map((r) => r.staff.id)).not.toContain(nurse.id);
    expect((await headWithoutDepartment.browser.get(`${HR}/units/${unit.id}/shift-staff`)).status).toBe(404);
  });
});

describe("slice 30 review probes: matching punches (WF-M5)", () => {
  let ctx;
  let w;
  const clock = createClock(Date.now());
  beforeAll(async () => {
    ctx = await createTestContext({ clock });
    w = await rosterWorld(ctx);
  }, 120_000);
  afterAll(async () => {
    await ctx?.close();
  });

  it("WF-M5: gives a published EVENING shift its in-punch even when the person has a MORNING shift on a draft roster that day", async () => {
    const d = day(1);
    const nurse = await newStaff(ctx);
    const [u1, u2] = [await unitWithBeds(ctx, { beds: 0 }), await unitWithBeds(ctx, { beds: 0 })];
    const r1 = await addShifts(w.ns, await makeRoster(w.ns, { unitId: u1.id }, wk), [{ staffId: nurse.id, date: d, shift: "EVENING" }]);
    expect((await w.ns.browser.post(`${HR}/rosters/${r1.id}/publish`, { version: r1.version, acknowledgements: [] })).status).toBe(200);
    await addShifts(w.ns, await makeRoster(w.ns, { unitId: u2.id }, wk), [{ staffId: nurse.id, date: d, shift: "MORNING" }]); // a draft, never published
    const imp = randomUUID();
    await ownerExec("INSERT INTO hr_attendance_import (id, file_name, added, already_there, refused) VALUES ($1::uuid, 'probe.csv', 2, 0, 0)", [imp]);
    for (const t of [`${d} 13:55`, `${d} 20:05`]) {
      await ownerExec("INSERT INTO hr_attendance_punch (staff_id, punched_at, source, device_code, import_id) VALUES ($1::uuid, $2::timestamptz, 'DEVICE_FILE', 'D1', $3::uuid)", [nurse.id, parseHospitalTime(t), imp]);
    }
    clock.set(parseHospitalTime(`${d} 21:00`));
    const hrm = await loginAs(ctx, { roles: ["hr_manager"] });
    const res = await hrm.browser.post(`${HR}/attendance/search`, { unitId: u1.id, from: d, to: d, filter: "ALL" });
    expect(res.status).toBe(200);
    const row = res.body.rows.find((r) => r.staff.id === nurse.id);
    expect({ status: row.status, inAt: row.inAt }).toEqual({ status: "PRESENT", inAt: parseHospitalTime(`${d} 13:55`) });
  });
});

// ---- WF-P4: the demo seed's emergency head of department. Runs the whole demo seed on a private copy of the template, rolled back.
const PRIVATE_DB = `${process.env.HIS_TEST_DB_NAME || "his_test"}_dseed_hod`;
const TEMPLATE_DB = `${process.env.HIS_TEST_DB_NAME || "his_test"}_tpl`;
const urlFor = (base, db) => {
  const u = new URL(base);
  u.pathname = `/${db}`;
  return u.toString();
};
class Rollback extends Error {}
/** A client on `tx` that answers the demo seed's guard query as his_dev and runs every $transaction inline in `tx` (as src/demo-seed.test.js does). */
function asDemoDatabase(tx) {
  let guardAsked = false;
  const client = new Proxy(tx, {
    get(target, prop) {
      if (prop === "$transaction") return (fn) => fn(client);
      if (prop === "$queryRaw" && !guardAsked) {
        return (strings) => {
          guardAsked = true;
          if (!strings.join("?").includes("current_database()")) throw new Error("the first query was not the guard's");
          return Promise.resolve([{ db: "his_dev", role: "his_app" }]);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return client;
}

describe("slice 30 review probes: the demo seed (WF-P4)", () => {
  let prisma;
  let admin;
  beforeAll(async () => {
    const c = await createTestContext();
    await c.close();
    if (!/^his_test[a-z0-9_]*$/.test(PRIVATE_DB)) throw new Error("not a test database name");
    const { appUrl, ownerUrl } = testDb();
    admin = new pg.Client({ connectionString: urlFor(ownerUrl, "postgres") });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${PRIVATE_DB}`);
    await admin.query(`CREATE DATABASE ${PRIVATE_DB} TEMPLATE ${TEMPLATE_DB} OWNER his_owner`);
    await admin.query(`REVOKE ALL ON DATABASE ${PRIVATE_DB} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${PRIVATE_DB} TO his_app, his_report, his_maint`);
    await admin.query(`ALTER DATABASE ${PRIVATE_DB} SET TimeZone TO 'UTC'`);
    prisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 1 });
  }, 120_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS ${PRIVATE_DB}`);
      await admin.end();
    }
  });

  it("WF-P4: after the demo seed, the emergency head of department decides an emergency doctor's leave (WF14), not the HR manager", { timeout: 600_000 }, async () => {
    let decider;
    let headDecides;
    await expect(
      withTx(
        prisma,
        { userId: SYSTEM_USER_ID },
        async (tx) => {
          await runDemoSeed({ prisma: asDemoDatabase(tx), env: { NODE_ENV: "test" } });
          [{ decider }] = await tx.$queryRaw`SELECT hr_leave_decider(s.id) AS decider FROM staff s WHERE s.employee_no = 'EMP-1028'`;
          [{ headDecides }] = await tx.$queryRaw`
            SELECT hr_user_decides_leave(u.id, d.id) AS "headDecides"
              FROM app_user u JOIN staff h ON h.id = u.staff_id, staff d
             WHERE h.employee_no = 'EMP-1030' AND d.employee_no = 'EMP-1028'`;
          throw new Rollback();
        },
        { timeoutMs: 590_000 },
      ),
    ).rejects.toThrow(Rollback);
    expect(decider).toBe("HOD");
    expect(headDecides).toBe(true);
  });
});

// Verifier findings: WF-V1 (a hospital-wide OPD nurse reads no emergency roster) and WF-V2 (a shift worked before a suspension keeps its person in the count).
describe("slice 30 verifier probes", () => {
  let ctx;
  let w;
  const clock = createClock(Date.now());
  beforeAll(async () => {
    ctx = await createTestContext({ clock });
    w = await rosterWorld(ctx);
  }, 120_000);
  afterAll(async () => {
    await ctx?.close();
  });

  it("WF-V1: a hospital-wide OPD nurse does not read the emergency unit's published roster, its scope or its Staff this shift card", async () => {
    const ed = await unitWithBeds(ctx, { kind: "EMERGENCY", beds: 0 });
    const edStaff = await newStaff(ctx);
    const { roster } = await publishedRoster(ctx, w.ns, [{ staffId: edStaff.id, day: 2, shift: "MORNING" }], { unit: ed });
    const opdNurse = await loginAs(ctx, { roles: ["opd_nurse"] });
    const read = await opdNurse.browser.get(`${HR}/rosters/${roster.id}`);
    const scopes = (await opdNurse.browser.get(`${HR}/roster-scopes`)).body.scopes ?? [];
    const card = await opdNurse.browser.get(`${HR}/units/${ed.id}/shift-staff`);
    expect({
      roster: read.status,
      namesShown: (read.body?.roster?.entries ?? []).map((e) => e.staff.fullName),
      edInScopes: scopes.some((s) => s.id === ed.id),
      card: card.status,
    }).toEqual({ roster: 404, namesShown: [], edInScopes: false, card: 404 });
  });

  it("WF-V2: a past shift the person worked before a suspension is not turned into an open after-publishing shortfall", async () => {
    const week = monday(1);
    const unit = await unitWithBeds(ctx, { beds: 0 });
    await setNorm(w.ns, { unitId: unit.id }, { shift: "MORNING", minimumStaff: 1, validFrom: week });
    const nurse = await newStaff(ctx);
    const draft = await makeRoster(w.ns, { unitId: unit.id }, week);
    const filled = await addShifts(w.ns, draft, Array.from({ length: 7 }, (_, i) => ({ staffId: nurse.id, date: addDays(week, i), shift: "MORNING" })));
    expect(filled.shortfalls).toEqual([]);
    const pub = await w.ns.browser.post(`${HR}/rosters/${draft.id}/publish`, { version: filled.version, acknowledgements: [] });
    expect(pub.status).toBe(200);
    const imp = (await ownerExec("INSERT INTO hr_attendance_import (file_name, added, already_there, refused) VALUES ('v2.csv', 2, 0, 0) RETURNING id::text AS id")).rows[0].id;
    for (const t of [`${week} 07:58`, `${week} 14:03`]) {
      await ownerExec("INSERT INTO hr_attendance_punch (staff_id, punched_at, source, device_code, import_id) VALUES ($1::uuid, $2::timestamptz, 'DEVICE_FILE', 'D1', $3::uuid)", [nurse.id, parseHospitalTime(t), imp]);
    }
    const rec = await w.hrm.browser.get(`${HR}/staff/${nurse.id}`);
    expect((await w.hrm.browser.patch(`${HR}/staff/${nurse.id}`, { version: rec.body.staff.version, status: "SUSPENDED" })).status).toBe(200);
    clock.set(parseHospitalTime(`${addDays(week, 1)} 15:00`));
    const [hrm, ns] = [await loginAs(ctx, { roles: ["hr_manager"] }), await loginAs(ctx, { roles: ["nursing_superintendent"] })];
    const att = await hrm.browser.post(`${HR}/attendance/search`, { unitId: unit.id, from: week, to: week, filter: "ALL" });
    expect(att.status).toBe(200);
    expect(att.body.rows.find((r) => r.staff.id === nurse.id)?.status).toBe("PRESENT");
    const r = (await ns.browser.get(`${HR}/rosters/${draft.id}`)).body.roster;
    const first = r.coverage.find((c) => c.date === week && c.shift === "MORNING");
    const listed = (await ns.browser.get(`${HR}/rosters?unitId=${unit.id}`)).body.rosters.find((x) => x.id === draft.id);
    expect({
      mondayRostered: first?.rostered,
      mondayShortfall: r.shortfalls.some((s) => s.date === week && s.shift === "MORNING"),
      mondayWarned: r.warnings.some((x) => x.kind === "NOT_ROSTERABLE" && x.date === week),
      listCountsMonday: listed.shortfallCount > 6,
    }).toEqual({ mondayRostered: 1, mondayShortfall: false, mondayWarned: false, listCountsMonday: false });
  });
});
