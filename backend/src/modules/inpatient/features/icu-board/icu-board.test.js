// The ICU board (slice 23, I6): every bed of one ICU unit with its patient, devices with their day, the hourly chart's state (overdue at 75
// minutes, not at 74, entries in error never counted), the latest band, the last ventilator mode, scope (a unit outside the grant is a 404),
// ACCESS rows. Past entries and devices are planted as the owner (the live rules allow two hours). Its own world and units.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { scoreObservation } from "@his/shared/ews-rules";
import { deviceBoardText, deviceDay } from "@his/shared/icu-rules";
import { Browser, createStaffUser, createTestContext, loginAs, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { icuWorld, IP } from "#test/icu-chart-fixtures.js";
import { plantIcu } from "../icu-chart/icu.plant.js";
import { loadScale } from "../nursing/scale.js";

let ctx;
let x;
let scale;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  x = await icuWorld(ctx);
  scale = await loadScale(ctx.prisma);
}, 300_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const MIN = 60_000;
/** The app's clock is fixed at this instant for the test; the returned function gives the instant `m` minutes before it. */
function fixNow() {
  const now = new Date();
  ctx.clock.set(now);
  return (m) => new Date(now.getTime() - m * MIN).toISOString();
}
const VITALS = { respiratoryRate: 18, spo2: 96, onOxygen: true, systolicBp: 120, diastolicBp: 70, pulse: 88, temperatureTenths: 371, consciousness: "ALERT" };
const entry = (admission, nurse, observedAt, over = {}) => ({
  type: "entry",
  admissionId: admission.id,
  userId: nurse.user.id,
  observedAt,
  recordedAt: observedAt,
  values: VITALS,
  icu: {},
  fluids: [],
  score: scoreObservation(VITALS, scale),
  scaleVersionId: scale.id,
  ...over,
});
const dev = (admission, nurse, kind, insertedAt, over = {}) => ({
  type: "device",
  admissionId: admission.id,
  userId: nurse.user.id,
  kind,
  detail: { VENTILATOR: "ENDOTRACHEAL_TUBE", CENTRAL_LINE: "INTERNAL_JUGULAR", URINARY_CATHETER: "URETHRAL" }[kind],
  side: kind === "CENTRAL_LINE" ? "RIGHT" : null,
  insertedAt,
  insertedWhere: "THIS_UNIT",
  insertedByStaffId: nurse.staffId,
  recordedAt: insertedAt,
  ...over,
});
const plant = (ops) => plantIcu({ url: testDb().ownerUrl, ops });
const board = (who, q = "") => who.browser.get(`${IP}/icu/board${q}`);
const bedOf = (body, admissionId) => body.beds.find((b) => b.patient?.admissionId === admissionId);

describe("what the board shows", () => {
  it("every bed with its patient, devices with their day, the last hourly entry, the last ventilator mode and the early-warning band", async () => {
    const ago = fixNow();
    const { admission, patient } = await x.icuPatient();
    const vent = ago(3 * 24 * 60);
    const line = ago(5 * 24 * 60);
    await plant([
      dev(admission, x.icuA.nurse, "VENTILATOR", vent),
      dev(admission, x.icuA.nurse, "CENTRAL_LINE", line),
      dev(admission, x.icuA.nurse, "URINARY_CATHETER", ago(10 * 24 * 60), { removed: { at: ago(26 * 60 + 5), reason: "REPLACED", userId: x.icuA.nurse.user.id } }), // removed: not on the board
      dev(admission, x.icuA.nurse, "URINARY_CATHETER", ago(26 * 60)),
      entry(admission, x.icuA.nurse, ago(150), { icu: { ventMode: "PSV", fio2: 35 } }),
      entry(admission, x.icuA.nurse, ago(30), { icu: { ventMode: "VC", fio2: 50, peep: 8 } }),
      entry(admission, x.icuA.nurse, ago(10), { icu: { glucoseMgDl: 120 }, error: { at: ago(5), reason: "Entered on the wrong patient", userId: x.icuA.nurse.user.id } }),
    ]);
    const res = await board(x.icuA.nurse);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ unit: { id: x.icuA.unit.id }, refreshSeconds: 60 });
    expect(res.body.units.map((u) => u.id)).toEqual([x.icuA.unit.id]);
    expect(res.body.beds).toHaveLength(x.icuA.beds.length);
    const b = bedOf(res.body, admission.id);
    expect(b).toMatchObject({ state: "OCCUPIED" });
    const p = b.patient;
    expect(p.patient).toMatchObject({ id: patient.id, uhid: patient.uhid, fullName: patient.fullName });
    expect(p.consultant.fullName).toBeTruthy();
    expect(p.department.name).toBeTruthy();
    expect(p.daysInUnit).toBeGreaterThanOrEqual(1);
    const texts = p.devices.map((d) => d.text).sort();
    expect(texts).toEqual(
      [
        deviceBoardText({ kind: "CENTRAL_LINE", detail: "INTERNAL_JUGULAR", side: "RIGHT" }, deviceDay(line, new Date())),
        deviceBoardText({ kind: "VENTILATOR", detail: "ENDOTRACHEAL_TUBE", side: null }, deviceDay(vent, new Date())),
        deviceBoardText({ kind: "URINARY_CATHETER", detail: "URETHRAL", side: null }, deviceDay(ago(26 * 60), new Date())),
      ].sort(),
    );
    expect(p.lastEntryAt).toBe(ago(30)); // the entry in error (10 minutes ago) is not counted
    expect(p.hourly).toMatchObject({ overdue: false, overdueSince: null });
    expect(p.lastVent).toEqual({ mode: "VC", fio2: 50 });
    expect(p.band).toBeTruthy();
    expect(typeof p.needsReview).toBe("boolean");
    expect(typeof p.notSeenToday).toBe("boolean");
    expect(p.youCan).toEqual({ recordEntry: true, openChart: true });
    // the empty beds say their state, with no patient
    const empty = res.body.beds.filter((e) => e.patient === null);
    expect(empty.length).toBeGreaterThan(0);
    expect(empty.every((e) => typeof e.state === "string" && e.code)).toBe(true);
  });

  it("'Hourly chart overdue': at 75 minutes since the last entry, not at 74; with no entry it counts from the arrival in the unit", async () => {
    const ago = fixNow();
    const late = await x.icuPatient();
    const ontime = await x.icuPatient();
    const none = await x.icuPatient({ hours: 3 });
    await plant([entry(late.admission, x.icuA.nurse, ago(75)), entry(ontime.admission, x.icuA.nurse, ago(74))]);
    const res = await board(x.icuA.nurse);
    const l = bedOf(res.body, late.admission.id).patient;
    expect(l.hourly).toEqual({ dueAt: ago(15), overdue: true, overdueSince: ago(15) }); // due 60 minutes after the entry, shown since then
    const o = bedOf(res.body, ontime.admission.id).patient;
    expect(o.hourly).toEqual({ dueAt: ago(14), overdue: false, overdueSince: null });
    const n = bedOf(res.body, none.admission.id).patient;
    expect(n.lastEntryAt).toBeNull();
    expect(n.hourly.overdue).toBe(true); // arrived 3 hours ago, nothing charted
    const [stay] = await rows("SELECT started_at FROM bed_stay WHERE admission_id = $1 AND ended_at IS NULL", [none.admission.id]);
    expect(n.hourly.overdueSince).toBe(new Date(stay.started_at.getTime() + 60 * MIN).toISOString());
  });

  it("the patient leaves the board when they leave the unit's beds", async () => {
    fixNow();
    const { admission } = await x.icuPatient();
    expect(bedOf((await board(x.icuA.nurse)).body, admission.id)).toBeTruthy();
    await x.moveTo(admission, x.wardC, x.wardC.beds[0], x.wardC.nurse, "GENERAL");
    expect(bedOf((await board(x.icuA.nurse)).body, admission.id)).toBeUndefined();
  });

  it("opening the board writes an ACCESS row for each patient shown", async () => {
    fixNow();
    const { admission } = await x.icuPatient();
    const count = async () => (await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = $1", [admission.id]))[0].n;
    const before = await count();
    await board(x.icuA.nurse);
    expect(await count()).toBeGreaterThan(before);
  });
});

describe("who sees which unit", () => {
  it("a nurse or ICU doctor sees their own unit; a unit outside the grant, or a ward, is a 404; no permission is a 403", async () => {
    fixNow();
    expect((await board(x.icuA.nurse, `?unitId=${x.icuA.unit.id}`)).status).toBe(200);
    expect((await board(x.icuA.nurse, `?unitId=${x.icuB.unit.id}`)).status).toBe(404);
    expect((await board(x.icuB.nurse, `?unitId=${x.icuA.unit.id}`)).status).toBe(404);
    expect((await board(x.icuA.nurse, `?unitId=${x.wardC.unit.id}`)).status).toBe(404);
    expect((await board(x.icuA.doctor)).body.units.map((u) => u.id)).toEqual([x.icuA.unit.id]);
    expect((await board(x.icuA.doctor, `?unitId=${x.icuB.unit.id}`)).status).toBe(404);
    expect((await board(x.icuA.nurse, "?unitId=not-an-id")).status).toBe(422);
    const desk = await loginAs(ctx, { roles: ["billing_head"] });
    expect((await board(desk)).status).toBe(403);
    expect((await board(x.w.doctor)).status).toBe(403);
    // a ward nurse of a plain ward does not hold the ICU board permission at all (F5): her menu hides and the board answers 403
    expect((await board(x.wardC.nurse)).status).toBe(403);
    const me = await x.wardC.nurse.browser.get("/api/v1/auth/me");
    expect(me.body.permissions.map((p) => p.code)).not.toContain("inpatient.icu.board.read");
    expect((await x.icuA.nurse.browser.get("/api/v1/auth/me")).body.permissions.map((p) => p.code)).toContain("inpatient.icu.board.read");
  });

  it("a nurse granted on a ward and on an ICU sees the board with the ICU unit only", async () => {
    fixNow();
    const user = await createStaffUser(ctx.prisma, { roles: ["ward_nurse"], unitId: x.wardC.unit.id });
    await ownerExec(
      "INSERT INTO user_role (user_id, role_id, unit_id, created_by_id) SELECT $1::uuid, id, $2::uuid, $1::uuid FROM role WHERE code = 'ward_nurse'",
      [user.id, x.icuA.unit.id],
    );
    const browser = new Browser(ctx.app);
    expect((await browser.login(user.username, user.password)).status).toBe(200);
    const res = await board({ browser });
    expect(res.status).toBe(200);
    expect(res.body.units.map((u) => u.id)).toEqual([x.icuA.unit.id]);
    expect((await board({ browser }, `?unitId=${x.wardC.unit.id}`)).status).toBe(404);
  });

  it("the superintendents see every ICU unit, the first by name unless one is chosen", async () => {
    fixNow();
    const su = await loginAs(ctx, { roles: ["medical_superintendent"] });
    const res = await board(su);
    const ids = res.body.units.map((u) => u.id);
    expect(ids).toEqual(expect.arrayContaining([x.icuA.unit.id, x.icuB.unit.id]));
    expect(res.body.unit.id).toBe(res.body.units[0].id);
    const names = res.body.units.map((u) => u.name);
    expect(names).toEqual([...names].sort());
    expect((await board(su, `?unitId=${x.icuB.unit.id}`)).body.unit.id).toBe(x.icuB.unit.id);
    const ns = await loginAs(ctx, { roles: ["nursing_superintendent"] });
    expect((await board(ns, `?unitId=${x.icuA.unit.id}`)).status).toBe(200);
  });

  it("youCan: the unit's doctor may open the chart of a patient in the unit but records no entries without the permission's scope", async () => {
    fixNow();
    const { admission } = await x.icuPatient();
    const mine = bedOf((await board(x.icuA.doctor)).body, admission.id).patient;
    expect(mine.youCan.openChart).toBe(true);
    expect(mine.youCan.recordEntry).toBe(true);
    const su = await loginAs(ctx, { roles: ["medical_superintendent"] });
    const seen = bedOf((await board(su, `?unitId=${x.icuA.unit.id}`)).body, admission.id).patient;
    expect(seen.youCan.recordEntry).toBe(false);
  });
});
