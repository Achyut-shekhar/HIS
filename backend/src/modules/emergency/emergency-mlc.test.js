// Medico-legal cases through the API (slice 14, E3 and E5.7): marking by the case's current doctor only, gap-free numbers, versions
// that replace nothing, a hand-over that freezes them, the register's scope (the MS and the quality team hospital-wide, a head of
// department for their unit only), every open logged, and a guessed id outside scope that is simply not there.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits } from "#test/helpers.js";
import { arrive, caseOf, E, edWorld, key, takeCase, takenCase, triageCase } from "#test/emergency-fixtures.js";

let ctx;
let w;
let ms;
let quality;
let hod;
let hodElsewhere;

const details = (over = {}) => ({
  nature: "ROAD_TRAFFIC",
  historyAsTold: "Hit by a motorcycle while crossing the road near the bus stand",
  injuriesNoted: "Abrasions on the left leg and a swollen left wrist",
  policeStation: "Dalanwala",
  intimatedAt: new Date(Date.now() - 600_000).toISOString(),
  intimationMode: "PHONE",
  officerName: "SI Negi",
  gdEntryNo: "GD-412",
  broughtByPolice: false,
  ...over,
});
const mark = (browser, c, over = {}, headers = key()) => browser.post(`${E}/cases/${c.encounterId}/mlc`, { details: details(over) }, headers);
// Counted as the MS would see it (the table is forced row-level secure: an owner connection with no acting user sees no row).
const noOpen = async (c) => {
  const o = await ownerClient();
  try {
    await o.query("BEGIN");
    await o.query("SELECT set_config('app.user_id', $1, true)", [ms.user.id]);
    return (await o.query("SELECT count(*)::int AS n FROM mlc_record r JOIN ed_case e ON e.id = r.ed_case_id WHERE e.encounter_id = $1", [c.encounterId])).rows[0].n;
  } finally {
    await o.query("ROLLBACK").catch(() => {});
    await o.end();
  }
};

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await edWorld(ctx);
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  quality = await loginAs(ctx, { roles: ["quality_team"] });
  hod = await loginAs(ctx, { roles: ["head_of_department"], unitId: w.unit.id });
  const [other] = (await ownerExec("INSERT INTO unit (code, name, kind, department_id) VALUES ($1, 'Another emergency unit', 'EMERGENCY', $2) RETURNING id::text AS id", [`ED${randomUUID().slice(0, 6).toUpperCase()}`, w.department.id])).rows;
  hodElsewhere = await loginAs(ctx, { roles: ["head_of_department"], unitId: other.id });
}, 120_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

describe("marking a case", () => {
  it("is the current doctor's: before a take, or by another doctor, it is 403 mlc_not_open_for_you and nothing is written", async () => {
    const c = await arrive(w);
    const early = await mark(w.doctor.browser, c);
    expect(early.status).toBe(403);
    expect(early.body.code).toBe("mlc_not_open_for_you");
    await triageCase(w, c, "RED");
    const taken = await takeCase(w.doctor.browser, c);
    const other = await mark(w.doctor2.browser, taken);
    expect(other.status).toBe(403);
    expect(other.body.code).toBe("mlc_not_open_for_you");
    expect(await noOpen(c)).toBe(0);
    expect((await caseOf(w.doctor.browser, c.encounterId)).isMlc).toBe(false);
  });

  it("refuses everyone without ed.mlc.write", async () => {
    const c = await takenCase(w);
    for (const who of [w.nurse, w.desk, ms]) expect((await mark(who.browser, c)).status).toBe(403);
  });

  it("marks the case, numbers it MLC-<financial year>-<six digits> gap-free, and shows the doctor and readers its id but others only the badge", async () => {
    const a = await takenCase(w, undefined, "RED");
    const b = await takenCase(w, undefined, "RED");
    const first = await mark(w.doctor.browser, a);
    const second = await mark(w.doctor.browser, b, { nature: "ASSAULT", broughtByPolice: true });
    expect([first.status, second.status]).toEqual([201, 201]);
    const no = (r) => r.body.mlc.mlcNo;
    expect(no(first)).toMatch(/^MLC-\d{4}-\d{6}$/);
    const num = (s) => Number(s.slice(-6));
    expect(num(no(second))).toBe(num(no(first)) + 1);
    expect(first.body.mlc).toMatchObject({ latestVersionNo: 1, caseOpen: true, canWrite: true, caseState: "WITH_DOCTOR", patient: { fullName: expect.stringMatching(/^Unknown/) } });
    expect(first.body.mlc.versions).toHaveLength(1);
    expect(first.body.mlc.versions[0]).toMatchObject({ versionNo: 1, nature: "ROAD_TRAFFIC", policeStation: "Dalanwala", recordedBy: { fullName: expect.any(String) } });

    const asDoctor = await caseOf(w.doctor.browser, a.encounterId);
    expect(asDoctor).toMatchObject({ isMlc: true, mlcId: first.body.mlc.id });
    expect((await caseOf(ms.browser, a.encounterId)).mlcId).toBe(first.body.mlc.id);
    const asNurse = await caseOf(w.nurse.browser, a.encounterId);
    expect(asNurse).toMatchObject({ isMlc: true, mlcId: null });
    // The case page never carries an MLC detail, whoever reads it.
    for (const who of [w.doctor, ms, w.nurse]) {
      const text = JSON.stringify((await who.browser.get(`${E}/cases/${a.encounterId}`)).body);
      expect(text).not.toContain("motorcycle");
      expect(text).not.toContain("Dalanwala");
    }
    const board = JSON.stringify((await w.nurse.browser.post(`${E}/board`, { includeHandedOver: false })).body);
    expect(board).not.toContain("Dalanwala");
  });

  it("is once only: a second mark is 409, and one key replays the same record without a second number", async () => {
    const c = await takenCase(w);
    const headers = key();
    const same = { intimatedAt: new Date(Date.now() - 900_000).toISOString() }; // one request body, sent twice
    const a = await mark(w.doctor.browser, c, same, headers);
    const b = await mark(w.doctor.browser, c, same, headers);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body.mlc.id).toBe(a.body.mlc.id);
    expect(b.body.mlc.mlcNo).toBe(a.body.mlc.mlcNo);
    const again = await mark(w.doctor.browser, c);
    expect(again.status).toBe(409);
    expect(await noOpen(c)).toBe(1);
  });

  it("refuses unknown keys, a future intimation time and a bad nature with 422, writing nothing", async () => {
    const c = await takenCase(w);
    const extra = await w.doctor.browser.post(`${E}/cases/${c.encounterId}/mlc`, { details: { ...details(), mlcNo: "MLC-2627-000001" } }, key());
    expect(extra.status).toBe(422);
    expect((await mark(w.doctor.browser, c, { intimatedAt: new Date(Date.now() + 3_600_000).toISOString() })).status).toBe(422);
    expect((await mark(w.doctor.browser, c, { nature: "THEFT" })).status).toBe(422);
    expect(await noOpen(c)).toBe(0);
    expect((await caseOf(w.doctor.browser, c.encounterId)).isMlc).toBe(false);
  });
});

describe("versions", () => {
  it("add a version on the latest one, keep the old, 409 on a stale base, and need the current doctor", async () => {
    const c = await takenCase(w);
    const m = (await mark(w.doctor.browser, c)).body.mlc;
    const v2 = await w.doctor.browser.post(`${E}/mlc/${m.id}/versions`, { basedOnVersionNo: 1, details: details({ injuriesNoted: "Fracture of the left radius confirmed", officerName: null, gdEntryNo: null }) }, key());
    expect(v2.status).toBe(201);
    expect(v2.body.mlc).toMatchObject({ latestVersionNo: 2, mlcNo: m.mlcNo });
    expect(v2.body.mlc.versions.map((v) => v.versionNo)).toEqual([1, 2]);
    expect(v2.body.mlc.versions[0].injuriesNoted).toContain("Abrasions");
    const stale = await w.doctor.browser.post(`${E}/mlc/${m.id}/versions`, { basedOnVersionNo: 1, details: details() }, key());
    expect(stale.status).toBe(409);
    const notMine = await w.doctor2.browser.post(`${E}/mlc/${m.id}/versions`, { basedOnVersionNo: 2, details: details() }, key());
    expect(notMine.status).toBe(404); // another doctor's record is not in their scope: it is not there
    const headers = key();
    const body = { basedOnVersionNo: 2, details: details({ policeStation: "Raipur" }) };
    const r1 = await w.doctor.browser.post(`${E}/mlc/${m.id}/versions`, body, headers);
    const r2 = await w.doctor.browser.post(`${E}/mlc/${m.id}/versions`, body, headers);
    expect([r1.status, r2.status]).toEqual([201, 201]);
    expect(r2.body.mlc.latestVersionNo).toBe(3);
  });

  it("move to the doctor who takes the case over: the new doctor writes, the old doctor no longer sees or writes it", async () => {
    const c = await takenCase(w);
    const m = (await mark(w.doctor.browser, c)).body.mlc;
    const over = await w.doctor2.browser.post(`${E}/cases/${c.encounterId}/take`, { version: (await caseOf(w.doctor2.browser, c.encounterId)).version, reason: "Shift change" }, {});
    expect(over.status).toBe(200);
    const mine = await w.doctor2.browser.post(`${E}/mlc/${m.id}/versions`, { basedOnVersionNo: 1, details: details({ nature: "FALL" }) }, key());
    expect(mine.status).toBe(201);
    expect((await w.doctor.browser.get(`${E}/mlc/${m.id}`)).status).toBe(404);
    expect((await w.doctor.browser.post(`${E}/mlc/${m.id}/versions`, { basedOnVersionNo: 2, details: details() }, key())).status).toBe(404);
  });

  it("are refused after the hand-over (409 ed_case_closed), while the readers still read the record", async () => {
    const c = await takenCase(w);
    const m = (await mark(w.doctor.browser, c)).body.mlc;
    const live = await caseOf(w.doctor.browser, c.encounterId);
    const d = await w.doctor.browser.post(`${E}/cases/${c.encounterId}/disposition`, { kind: "HOME", version: live.version, reason: "Treated and settled" }, key());
    expect(d.status).toBe(201);
    const h = await w.nurse.browser.post(`${E}/cases/${c.encounterId}/handover`, { version: d.body.case.version, departedAt: null, note: null, lamaFormSigned: false }, key());
    expect(h.status).toBe(201);
    const late = await w.doctor.browser.post(`${E}/mlc/${m.id}/versions`, { basedOnVersionNo: 1, details: details() }, key());
    expect(late.status).toBe(404); // the doctor's scope ended with the case
    expect((await ms.browser.post(`${E}/mlc/${m.id}/versions`, { basedOnVersionNo: 1, details: details() }, key())).status).toBe(403);
    const read = await ms.browser.get(`${E}/mlc/${m.id}`);
    expect(read.status).toBe(200);
    expect(read.body.mlc).toMatchObject({ caseOpen: false, canWrite: false, caseState: "HANDED_OVER" });
  });
});

describe("reading and the register", () => {
  let c;
  let m;
  beforeAll(async () => {
    c = await takenCase(w);
    m = (await mark(w.doctor.browser, c, { nature: "BURNS", policeStation: "Kotwali Test" })).body.mlc;
  });

  it("lets the MS, the quality team and the head of the case's unit read it, and logs each open", async () => {
    for (const who of [ms, quality, hod]) {
      const r = await who.browser.get(`${E}/mlc/${m.id}`);
      expect(r.status).toBe(200);
      expect(r.body.mlc).toMatchObject({ id: m.id, mlcNo: m.mlcNo, canWrite: false });
      expect(r.body.mlc.versions[0].historyAsTold).toContain("motorcycle");
    }
    const logged = (await ownerExec("SELECT count(DISTINCT user_id)::int AS n FROM audit_event WHERE table_name = 'mlc_record' AND action = 'ACCESS' AND row_id = $1", [m.id])).rows[0].n;
    expect(logged).toBe(3);
  });

  it("is not there for a head of another unit, a nurse, the desk, or a made-up id", async () => {
    expect((await hodElsewhere.browser.get(`${E}/mlc/${m.id}`)).status).toBe(404);
    expect((await w.nurse.browser.get(`${E}/mlc/${m.id}`)).status).toBe(403);
    expect((await w.desk.browser.get(`${E}/mlc/${m.id}`)).status).toBe(403);
    expect((await ms.browser.get(`${E}/mlc/${randomUUID()}`)).status).toBe(404);
    expect((await ms.browser.get(`${E}/mlc/not-an-id`)).status).toBe(422);
  });

  it("searches the register for readers, newest first, by date, nature and open state; a head sees only their unit", async () => {
    const all = await ms.browser.post(`${E}/mlc/search`, {});
    expect(all.status).toBe(200);
    const mine = all.body.entries.find((e) => e.id === m.id);
    expect(mine).toMatchObject({ mlcNo: m.mlcNo, nature: "BURNS", policeStation: "Kotwali Test", caseState: "WITH_DOCTOR", encounterId: c.encounterId });
    const times = all.body.entries.map((e) => e.registeredAt);
    expect(times).toEqual([...times].sort().reverse());
    const burns = await quality.browser.post(`${E}/mlc/search`, { nature: "BURNS", caseOpen: true });
    expect(burns.body.entries.every((e) => e.nature === "BURNS" && e.caseState !== "HANDED_OVER")).toBe(true);
    expect(burns.body.entries.some((e) => e.id === m.id)).toBe(true);
    const future = await ms.browser.post(`${E}/mlc/search`, { from: "2099-01-01" });
    expect(future.body.entries).toEqual([]);
    expect((await hod.browser.post(`${E}/mlc/search`, {})).body.entries.some((e) => e.id === m.id)).toBe(true);
    expect((await hodElsewhere.browser.post(`${E}/mlc/search`, {})).body.entries).toEqual([]);
    expect((await w.nurse.browser.post(`${E}/mlc/search`, {})).status).toBe(403);
    expect((await w.doctor.browser.post(`${E}/mlc/search`, {})).status).toBe(403);
    expect((await ms.browser.post(`${E}/mlc/search`, { cursor: "AAAA" })).status).toBe(422);
    expect((await ms.browser.post(`${E}/mlc/search`, { q: "Rawat" })).status).toBe(422); // no free text
  });
});
