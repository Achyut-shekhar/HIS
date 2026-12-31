// Regressions for the slice 21 handover and diet probe findings, each found by a probe that failed before its fix. One file, one test context.
//   HD-1  a nurse whose page showed no note for a patient (version 0) cannot silently overwrite the note another nurse saved meanwhile.
//   HD-2  a NIGHT shift that ended inside the 3-day look-back is read with its handover: no false "Handover not done", NOT_ACCEPTED kept.
//   HD-3  the nursing superintendent closes a shift left as a DRAFT with version null ("a shift with no submitted handover").
//   HD-4  save, submit and close answer every note of the handover: one ACCESS row per patient shown, like GET /handovers/:id.
//   HD-5  accepting or closing never rewrites who handed the handover over, or when (raw SQL as his_app).
//   HD-8  a ward nurse holding the ward permissions hospital-wide orders a diet as WARD_NURSE, never labelled Dietician.
//   K-NEW the kitchen's New is measured from the asOf of the list it saw, not the click of Mark changes seen: an order written between the two is
//         still New after the click; a future seenUpTo is clamped to now, one older than 24 hours is refused, the replay answers the same, and raw SQL as
//         his_app can neither UPDATE nor DELETE an acknowledgement.
//   HD-7  My ward's census answer carries the unit's handover block in `unit.handover`, where the contract and the screen put it.
// Ward A and ward B of this file's own world are used by these tests only; every test works on its own shift.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { nextShift, previousShift, shiftBounds, shiftKeyOf } from "@his/shared/shifts";
import { Browser, asSystem, createStaffUser, createTestContext, createUnit, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { ensureBeds } from "#modules/inpatient/index.js";
import { inWard } from "#test/inpatient-fixtures.js";
import { IP, backdateArrival, careWorld, key, wardPatient } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let app;
let nurse2;
let nurse3;
let nurse4;
let nurseB2;
let superintendent;
let p1;
let p2;
let pB; // alone in ward B

beforeAll(async () => {
  const month = 30 * 24 * 3600;
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: month, SESSION_IDLE_SEC: month, SESSION_MAX_SEC: month } });
  w = await careWorld(ctx);
  ctx.clock.set(new Date());
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  nurse2 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
  nurse3 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
  nurse4 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
  nurseB2 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardB.id });
  superintendent = await loginAs(ctx, { roles: ["nursing_superintendent"] });
  p1 = (await wardPatient(ctx, w)).admission;
  p2 = (await wardPatient(ctx, w)).admission;
  pB = (await inWard(ctx, w, w.bedsB.general[0], w.nurseB)).admission;
}, 300_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const MIN = 60_000;
/** The nth shift after the one running in real time, optionally the first of a given kind from there. */
function shift(n, kind = null) {
  let b = shiftBounds(shiftKeyOf(new Date()));
  for (let i = 0; i < n; i += 1) b = nextShift(b);
  while (kind && b.shift !== kind) b = nextShift(b);
  return b;
}
const at = (iso, minutes = 0) => ctx.clock.set(new Date(Date.parse(iso) + minutes * MIN));
const UA = () => `${IP}/wards/${w.wardA.id}/handover`;
const UB = () => `${IP}/wards/${w.wardB.id}/handover`;
const note = (b, version = 0, over = {}) => ({ shiftDate: b.date, shift: b.shift, version, situation: "Stable, comfortable", background: null, assessment: null, recommendation: null, ...over });
const staffOf = async (who) => (await ownerExec("SELECT staff_id::text AS s FROM app_user WHERE id = $1", [who.user.id])).rows[0].s;
const accessCount = async (who, admissionIds) =>
  Number((await ownerExec("SELECT count(*) AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = ANY($1::text[]) AND user_id = $2::uuid", [admissionIds, who.user.id])).rows[0].n);
const setFirstDate = (d) =>
  ownerExec(
    d === null ? "DELETE FROM app_setting WHERE key = 'handover_first_date'" : "INSERT INTO app_setting (key, value) VALUES ('handover_first_date', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    d === null ? [] : [d],
  );

/** Ward A: nurse A writes both notes of shift b and `submitter` hands it over near the end; returns the submitted handover. */
async function handedOverA(b, submitter = w.nurseA) {
  at(b.start, 30);
  await w.nurseA.browser.put(`${UA()}/notes/${p1.id}`, note(b));
  const two = await w.nurseA.browser.put(`${UA()}/notes/${p2.id}`, note(b, 0));
  expect(two.status).toBe(200);
  const one = await w.nurseA.browser.put(`${UA()}/notes/${p1.id}`, note(b, 1));
  expect(one.status).toBe(200);
  at(b.end, -60);
  const res = await submitter.browser.post(`${UA()}/submit`, { shiftDate: b.date, shift: b.shift, version: one.body.handover.version }, key());
  if (res.status !== 200) throw new Error(`submit -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.handover;
}

/** Runs fn as `who` (his_app, app.user_id set) and always rolls back: { code } of the error, or { row } fn returned. */
async function asApp(who, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [who.user.id]);
    return { code: null, row: await fn(app) };
  } catch (e) {
    return { code: e.code ?? "ERR", row: null };
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}

describe("HD-1 a new note does not overwrite a note saved meanwhile", () => {
  it("refuses the second nurse's first save (version 0) once another nurse saved that patient's note, and keeps the first note", async () => {
    const b = shift(1);
    at(b.start, 10);
    const seen = (await nurse2.browser.get(UA())).body.patients.find((p) => p.admissionId === p1.id);
    expect(seen.note).toBeNull();
    const first = await w.nurseA.browser.put(`${UA()}/notes/${p1.id}`, note(b, 0, { situation: "Chest pain at 09:10, ECG done, cardiology informed" }));
    expect(first.status).toBe(200);
    expect(first.body.note.version).toBe(1);
    const second = await nurse2.browser.put(`${UA()}/notes/${p1.id}`, note(b, seen.note?.version ?? 0, { situation: "Comfortable" }));
    expect([second.status, second.body.code]).toEqual([409, "note_version_stale"]);
    const [row] = (await ownerExec("SELECT situation FROM ip_handover_note WHERE id = $1::uuid", [first.body.note.id])).rows;
    expect(row.situation).toBe("Chest pain at 09:10, ECG done, cardiology informed");
    // a save at the version the page last saw still works
    const third = await w.nurseA.browser.put(`${UA()}/notes/${p1.id}`, note(b, 1, { situation: "Pain settled" }));
    expect([third.status, third.body.note.version]).toEqual([200, 2]);
  });
});

describe("HD-2 the 3-day look-back reads the handover of the oldest night shift", () => {
  it("keeps NOT_ACCEPTED and never shows 'Handover not done' for a night shift whose handover exists, before 08:00 three days on", async () => {
    const b = shift(1, "NIGHT");
    at(b.start, 30);
    const n = await w.nurseB.browser.put(`${UB()}/notes/${pB.id}`, note(b));
    expect(n.status).toBe(200);
    at(b.end, -60);
    const sub = await w.nurseB.browser.post(`${UB()}/submit`, { shiftDate: b.date, shift: b.shift, version: n.body.handover.version }, key());
    expect(sub.status).toBe(200);
    const h = sub.body.handover;
    const flagsOf = async () => (await nurseB2.browser.get(UB())).body.flags.filter((f) => f.date === b.date && f.shift === b.shift);
    at(b.end, 3 * 24 * 60 - 60);
    expect(await flagsOf()).toMatchObject([{ flag: "NOT_ACCEPTED", handoverId: h.id, status: "SUBMITTED" }]);
    at(b.end, -30);
    expect((await nurseB2.browser.post(`${IP}/handovers/${h.id}/accept`, { version: h.version, comment: null })).status).toBe(200);
    await setFirstDate(b.date);
    try {
      at(b.end, 3 * 24 * 60 - 60);
      expect(await flagsOf()).toEqual([]);
      const census = await nurseB2.browser.get(`${IP}/wards/${w.wardB.id}/census`);
      expect(census.body.unit.handover.flags.filter((f) => f.date === b.date && f.shift === b.shift)).toEqual([]);
      const over = await superintendent.browser.get(`${IP}/handovers?unitId=${w.wardB.id}`);
      expect(over.body.rows.filter((r) => r.date === b.date && r.shift === b.shift)).toMatchObject([{ handoverId: h.id, status: "ACCEPTED", flag: null }]);
    } finally {
      await setFirstDate(null);
    }
  });
});

describe("HD-3 closing a shift left as a draft", () => {
  it("closes a DRAFT at its own version, as the Handovers page sends it", async () => {
    const b = shift(2);
    at(b.start, 10);
    const draft = await w.nurseA.browser.put(`${UA()}/notes/${p1.id}`, note(b));
    expect(draft.body.handover.status).toBe("DRAFT");
    at(b.end, 31);
    const res = await superintendent.browser.post(`${UA()}/close`, { shiftDate: b.date, shift: b.shift, version: draft.body.handover.version, reason: "Handover given on paper" }, key());
    expect(res.status).toBe(200);
    expect(res.body.handover).toMatchObject({ id: draft.body.handover.id, status: "CLOSED", closeReason: "Handover given on paper" });
  });
});

describe("HD-4 ACCESS rows for the notes in a save, submit or close answer", () => {
  it("writes one ACCESS row per patient whose note the answer shows, for the submitter and the superintendent", async () => {
    const b = shift(3);
    const ids = [p1.id, p2.id];
    const reader = await loginAs(ctx, { roles: ["nursing_superintendent"] });
    expect(await accessCount(nurse3, ids)).toBe(0);
    const h = await handedOverA(b, nurse3);
    expect(h.notes.map((x) => x.admissionId).sort()).toEqual([...ids].sort());
    expect(h.notes[0].patient.uhid).toBeTruthy();
    expect(await accessCount(nurse3, ids)).toBe(2);
    expect(await accessCount(reader, ids)).toBe(0);
    at(b.end, 31);
    const closed = await reader.browser.post(`${UA()}/close`, { shiftDate: b.date, shift: b.shift, version: h.version, reason: "Same nurse continued on a double shift" }, key());
    expect(closed.status).toBe(200);
    expect(closed.body.handover.notes).toHaveLength(2);
    expect(await accessCount(reader, ids)).toBe(2);
  });

  it("writes an ACCESS row for every other patient whose note a save answers with", async () => {
    const b = shift(6);
    at(b.start, 10);
    await w.nurseA.browser.put(`${UA()}/notes/${p2.id}`, note(b));
    const nurse5 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
    const saved = await nurse5.browser.put(`${UA()}/notes/${p1.id}`, note(b));
    expect(saved.status).toBe(200);
    expect(saved.body.handover.notes.find((n) => n.admissionId === p2.id).patient.uhid).toBeTruthy();
    expect(await accessCount(nurse5, [p2.id])).toBe(1);
  });
});

describe("HD-5 the submitter and the time of handing over are kept by the database (HIS29)", () => {
  it("refuses a new submitter or submission time written with an accept or a close", async () => {
    const b = shift(4);
    const h = await handedOverA(b);
    const before = (await ownerExec("SELECT submitted_by_staff_id::text AS by, submitted_at FROM ip_handover WHERE id = $1::uuid", [h.id])).rows[0];
    const n4 = await staffOf(nurse4);
    const read = (c) => c.query("SELECT status, submitted_by_staff_id::text AS by, submitted_at, accepted_by_staff_id::text AS acc FROM ip_handover WHERE id = $1::uuid", [h.id]).then((r) => r.rows[0]);
    const accepted = await asApp(nurse4, async (c) => {
      await c.query("UPDATE ip_handover SET status = 'ACCEPTED', version = version + 1, submitted_by_staff_id = $2::uuid, submitted_at = '2020-01-01T00:00:00Z' WHERE id = $1::uuid", [h.id, n4]);
      return read(c);
    });
    if (accepted.code === null) {
      expect(accepted.row.acc).toBe(n4);
      expect({ by: accepted.row.by, at: accepted.row.submitted_at.toISOString() }).toEqual({ by: before.by, at: before.submitted_at.toISOString() });
    } else expect(accepted.code).toBe("HIS29");
    const closed = await asApp(superintendent, async (c) => {
      await c.query("UPDATE ip_handover SET status = 'CLOSED', version = version + 1, close_reason = 'Not accepted', submitted_by_staff_id = $2::uuid WHERE id = $1::uuid", [h.id, n4]);
      return read(c);
    });
    if (closed.code === null) expect(closed.row.by).toBe(before.by);
    else expect(closed.code).toBe("HIS29");
    const d = shift(5);
    at(d.start, 10);
    const draft = (await w.nurseA.browser.put(`${UA()}/notes/${p1.id}`, note(d))).body.handover;
    const closedDraft = await asApp(superintendent, async (c) => {
      await c.query("UPDATE ip_handover SET status = 'CLOSED', version = version + 1, close_reason = 'Done on paper', submitted_by_staff_id = $2::uuid, submitted_at = now() WHERE id = $1::uuid", [draft.id, n4]);
      return read(c);
    });
    if (closedDraft.code === null) expect([closedDraft.row.by, closedDraft.row.submitted_at]).toEqual([null, null]);
    else expect(closedDraft.code).toBe("HIS29");
  });
});

describe("HD-7 the handover block of My ward", () => {
  it("is in the census answer's unit (the contract's 'each unit gains { handover }', read by My ward as data.unit.handover)", async () => {
    const b = shift(7);
    at(b.start, 5);
    const res = await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/census`);
    expect(res.status).toBe(200);
    expect(res.body.handover).toBeUndefined();
    expect(res.body.unit.handover).toMatchObject({ status: null, statusText: "Not started", shift: { date: b.date, shift: b.shift }, youCan: { write: true } });
  });
});

describe("HD-8 the role a diet order is written under", () => {
  it("labels a ward nurse with a hospital-wide grant (a nurse covering every ward) WARD_NURSE, not DIETICIAN", async () => {
    ctx.clock.set(new Date());
    const floatNurse = await loginAs(ctx, { roles: ["ward_nurse"] });
    const { admission } = await inWard(ctx, w, w.bedsB.general[1], w.nurseB);
    const res = await floatNurse.browser.post(`${IP}/admissions/${admission.id}/diet-orders`, { replacesOrderId: null, dietType: "SOFT", modifiers: ["DIABETIC"], foodPreference: "VEG" }, key());
    expect(res.status).toBe(201);
    expect(res.body.order.orderedByRole).toBe("WARD_NURSE");
  });
});

/** Extra vacant beds in ward B for the HV-1 tests (the world's own are taken by the tests above). */
async function spareBeds(n) {
  const tag = randomUUID().slice(0, 5).toUpperCase();
  await ensureBeds(ctx.prisma, [{ unitId: w.wardB.id, bedClass: "GENERAL", codes: Array.from({ length: n }, (_, i) => `${tag}-V${i + 1}`) }]);
  return (await ownerExec("SELECT id::text AS id FROM bed WHERE unit_id = $1 AND code LIKE $2 ORDER BY code", [w.wardB.id, `${tag}-V%`])).rows.map((r) => r.id);
}
const dietBody = (over = {}) => ({ replacesOrderId: null, dietType: "SOFT", modifiers: ["DIABETIC"], foodPreference: "VEG", ...over });

describe("HV-1 the role of a diet order follows the unit of the order", () => {
  it("a dietician granted for one ward can order a diet in that ward", async () => {
    ctx.clock.set(new Date());
    const wardDietician = await loginAs(ctx, { roles: ["dietician"], unitId: w.wardB.id });
    const { admission } = await inWard(ctx, w, (await spareBeds(1))[0], w.nurseB);
    const page = await wardDietician.browser.get(`${IP}/admissions/${admission.id}/diet`);
    expect([page.status, page.body.youCan?.order]).toEqual([200, true]);
    const res = await wardDietician.browser.post(`${IP}/admissions/${admission.id}/diet-orders`, dietBody(), key());
    expect([res.status, res.body.code]).toEqual([201, undefined]);
  });

  it("a ward nurse of ward A who is also the hospital's dietician orders as DIETICIAN in ward B and WARD_NURSE in ward A", async () => {
    ctx.clock.set(new Date());
    const u = await createStaffUser(ctx.prisma, { roles: ["ward_nurse"], unitId: w.wardA.id });
    await asSystem(ctx.prisma, async (tx) => {
      const role = await tx.role.findUniqueOrThrow({ where: { code: "dietician" }, select: { id: true } });
      await tx.userRole.create({ data: { userId: u.id, roleId: role.id, unitId: null }, select: { id: true } });
    });
    const browser = new Browser(ctx.app);
    expect((await browser.login(u.username, u.password)).status).toBe(200);
    const inB = (await inWard(ctx, w, (await spareBeds(1))[0], w.nurseB)).admission;
    const resB = await browser.post(`${IP}/admissions/${inB.id}/diet-orders`, dietBody(), key());
    expect(resB.status).toBe(201);
    const inA = (await wardPatient(ctx, w, { review: false })).admission;
    const resA = await browser.post(`${IP}/admissions/${inA.id}/diet-orders`, dietBody(), key());
    expect(resA.status).toBe(201);
    expect([resB.body.order.orderedByRole, resA.body.order.orderedByRole]).toEqual(["DIETICIAN", "WARD_NURSE"]);
  });
});

describe("HV-2 close with version null names only a missing handover", () => {
  it("is refused (409) for a draft a nurse started after the superintendent's page showed none", async () => {
    const p = (await wardPatient(ctx, w, { review: false })).admission;
    const b = shift(12);
    at(b.end, 31);
    const over = await superintendent.browser.get(`${IP}/handovers?unitId=${w.wardA.id}`);
    expect(over.body.rows.filter((r) => r.date === b.date && r.shift === b.shift && r.handoverId !== null)).toEqual([]);
    at(b.end, 32);
    const late = await w.nurseA.browser.put(`${UA()}/notes/${p.id}`, { shiftDate: b.date, shift: b.shift, version: 0, situation: "Late note: febrile at 19:40, paracetamol given", background: null, assessment: null, recommendation: null });
    expect([late.status, late.body.handover?.status]).toEqual([200, "DRAFT"]);
    at(b.end, 33);
    const closed = await superintendent.browser.post(`${UA()}/close`, { shiftDate: b.date, shift: b.shift, version: null, reason: "No nurse handed over this shift" }, key());
    expect([closed.status, closed.body.handover?.status]).toEqual([409, undefined]);
    const withVersion = await superintendent.browser.post(`${UA()}/close`, { shiftDate: b.date, shift: b.shift, version: late.body.handover.version, reason: "Handover given on paper" }, key());
    expect(withVersion.status).toBe(200);
  });
});

describe("HV-3 the oversight list's window", () => {
  it("lists the last 3 days at 03:00 as at 09:00: not a morning shift four days back", async () => {
    const wardC = await createUnit(ctx.prisma, { kind: "WARD" });
    await ensureBeds(ctx.prisma, [{ unitId: wardC.id, bedClass: "GENERAL", codes: [`HC-${randomUUID().slice(0, 5).toUpperCase()}`] }]);
    const c1 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: wardC.id });
    const c2 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: wardC.id });
    ctx.clock.set(new Date());
    const X = addDays(hospitalDate(ctx.clock.now()), 2);
    const m = shiftBounds({ date: X, shift: "MORNING" });
    at(m.end, -60);
    const sub = await c1.browser.post(`${IP}/wards/${wardC.id}/handover/submit`, { shiftDate: m.date, shift: m.shift, version: null }, key());
    expect(sub.status).toBe(200);
    at(m.end, -30);
    expect((await c2.browser.post(`${IP}/handovers/${sub.body.handover.id}/accept`, { version: sub.body.handover.version, comment: null })).status).toBe(200);
    const listedAt = async (hours) => {
      ctx.clock.set(new Date(startOfHospitalDay(addDays(X, 4)).getTime() + hours * 60 * MIN));
      const res = await superintendent.browser.get(`${IP}/handovers?unitId=${wardC.id}`);
      expect(res.status).toBe(200);
      return res.body.rows.filter((r) => r.date === X && r.shift === "MORNING").length;
    };
    expect(await listedAt(9)).toBe(0);
    expect(await listedAt(3)).toBe(0);
  });
});

describe("K-NEW the kitchen's New follows what the kitchen saw", () => {
  const seenPost = (who, body, k = key()) => who.browser.post(`${IP}/kitchen-list/seen`, body, k);
  const rowFor = (res, admissionId) => res.body.units.flatMap((u) => u.rows).find((r) => r.admissionId === admissionId);
  async function backdateOrder(admissionId, seconds) {
    const c = await ownerClient();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
      await c.query("ALTER TABLE ip_diet_order DISABLE TRIGGER ip_diet_order_guard");
      await c.query("UPDATE ip_diet_order SET ordered_at = ordered_at - make_interval(secs => $2) WHERE admission_id = $1::uuid", [admissionId, seconds]);
      await c.query("ALTER TABLE ip_diet_order ENABLE TRIGGER ip_diet_order_guard");
      await c.query("COMMIT");
    } finally {
      await c.end();
    }
  }

  it("an order whose transaction began before the list's asOf but committed after the list was read is still New after Mark changes seen (S21XV-2)", async () => {
    ctx.clock.set(new Date());
    const kitchen = await loginAs(ctx, { roles: ["kitchen"] });
    const { admission } = await inWard(ctx, w, (await spareBeds(1))[0], w.nurseB);
    const holder = await ownerClient();
    await holder.query("BEGIN");
    await holder.query("SELECT id FROM admission WHERE id = $1::uuid FOR UPDATE", [admission.id]);
    const ordering = w.nurseB.browser.post(`${IP}/admissions/${admission.id}/diet-orders`, dietBody(), key());
    await new Promise((r) => setTimeout(r, 400));
    ctx.clock.set(new Date());
    const list = await kitchen.browser.get(`${IP}/kitchen-list`);
    expect(rowFor(list, admission.id).noOrder).toBe(true);
    expect((await seenPost(kitchen, { seenUpTo: list.body.asOf })).status).toBe(201);
    await holder.query("COMMIT");
    await holder.end();
    expect((await ordering).status).toBe(201);
    ctx.clock.set(new Date());
    const row = rowFor(await kitchen.browser.get(`${IP}/kitchen-list`), admission.id);
    expect([row.dietType !== null, row.isNew]).toEqual([true, true]);
  });

  it("the kitchen list's rows carry no patient name even once an acknowledgement exists (S21XV-6)", async () => {
    ctx.clock.set(new Date());
    const kitchen = await loginAs(ctx, { roles: ["kitchen"] });
    expect((await seenPost(kitchen, { seenUpTo: new Date().toISOString() })).status).toBe(201);
    const res = await kitchen.browser.get(`${IP}/kitchen-list`);
    expect(JSON.stringify(res.body.units)).not.toMatch(/"(uhid|fullName|patient|patientId|diagnosis|allergies|sex|age)"/);
  });

  it("an order written between the list's asOf and the click is still New after the click", async () => {
    ctx.clock.set(new Date());
    const kitchen = await loginAs(ctx, { roles: ["kitchen"] });
    const { admission } = await inWard(ctx, w, (await spareBeds(1))[0], w.nurseB);
    await seenPost(kitchen, { seenUpTo: new Date().toISOString() }); // everything older is seen
    await new Promise((r) => setTimeout(r, 20));
    ctx.clock.set(new Date()); // the list's asOf follows the test clock
    const asOf = (await kitchen.browser.get(`${IP}/kitchen-list`)).body.asOf;
    await new Promise((r) => setTimeout(r, 20));
    expect((await w.nurseB.browser.post(`${IP}/admissions/${admission.id}/diet-orders`, dietBody(), key())).status).toBe(201);
    const click = await seenPost(kitchen, { seenUpTo: asOf });
    expect(click.status).toBe(201);
    expect(click.body.seenUpTo).toBe(asOf);
    expect(Date.parse(click.body.seenAt)).toBeGreaterThan(Date.parse(asOf));
    const after = await kitchen.browser.get(`${IP}/kitchen-list`);
    expect(rowFor(after, admission.id).isNew).toBe(true);
    expect(after.body.lastSeenUpTo).toBe(asOf);
    expect(after.body.lastSeenAt).toBe(click.body.seenAt);
    expect(after.body.lastSeenBy.fullName).toBeTruthy();
    // seeing a list that includes the order clears it
    ctx.clock.set(new Date());
    // the order is older than the 10 s grace (ordered_at is the start of the ordering transaction)
    await backdateOrder(admission.id, 20);
    const fresh = await kitchen.browser.get(`${IP}/kitchen-list`);
    await seenPost(kitchen, { seenUpTo: fresh.body.asOf });
    expect(rowFor(await kitchen.browser.get(`${IP}/kitchen-list`), admission.id).isNew).toBe(false);
  });

  it("clamps a future seenUpTo to now, refuses one older than 24 hours, and replays the same answer", async () => {
    ctx.clock.set(new Date());
    const kitchen = await loginAs(ctx, { roles: ["kitchen"] });
    const future = await seenPost(kitchen, { seenUpTo: new Date(Date.now() + 3 * 24 * 3600_000).toISOString() });
    expect(future.status).toBe(201);
    expect(Date.parse(future.body.seenUpTo)).toBeLessThanOrEqual(Date.now());
    expect(Date.parse(future.body.seenUpTo)).toBeGreaterThan(Date.now() - 60_000);
    const old = await seenPost(kitchen, { seenUpTo: new Date(Date.now() - 25 * 3600_000).toISOString() });
    expect([old.status, old.body.errors?.[0]?.field]).toEqual([422, "seenUpTo"]);
    expect((await seenPost(kitchen, { seenUpTo: new Date(Date.now() - 23 * 3600_000).toISOString() })).status).toBe(201);
    const k = key();
    const upTo = new Date().toISOString();
    const one = await seenPost(kitchen, { seenUpTo: upTo }, k);
    const again = await seenPost(kitchen, { seenUpTo: upTo }, k);
    expect([again.status, again.body]).toEqual([one.status, one.body]);
  });

  it("raw SQL as his_app can neither UPDATE nor DELETE an acknowledgement", async () => {
    ctx.clock.set(new Date());
    const kitchen = await loginAs(ctx, { roles: ["kitchen"] });
    await seenPost(kitchen, { seenUpTo: new Date().toISOString() });
    const [{ id }] = (await ownerExec("SELECT id::text AS id FROM ip_kitchen_ack ORDER BY acked_at DESC LIMIT 1")).rows;
    for (const sql of ["UPDATE ip_kitchen_ack SET seen_up_to = now() - interval '1 day' WHERE id = $1::uuid", "UPDATE ip_kitchen_ack SET acked_at = now() WHERE id = $1::uuid", "DELETE FROM ip_kitchen_ack WHERE id = $1::uuid"]) {
      await app.query("BEGIN");
      const err = await app.query(sql, [id]).then(() => null, (e) => e.code);
      await app.query("ROLLBACK");
      expect(err, sql).toBe("42501");
    }
  });
});

describe("S21XV-4 the late hand-over of the previous shift", () => {
  it("does not require a note for a patient who arrived in the ward after the previous shift ended", async () => {
    ctx.clock.set(new Date());
    const prev = previousShift(shiftBounds(shiftKeyOf(new Date())));
    const beds = await spareBeds(2);
    const p1 = (await inWard(ctx, w, beds[0], w.nurseB)).admission;
    await backdateArrival(p1, Math.ceil((Date.now() - Date.parse(prev.start)) / 3_600_000) + 1);
    const p2 = (await inWard(ctx, w, beds[1], w.nurseB)).admission;
    ctx.clock.set(new Date());
    const U = `${IP}/wards/${w.wardB.id}/handover`;
    const put = (a) => w.nurseB.browser.put(`${U}/notes/${a.id}`, { shiftDate: prev.date, shift: prev.shift, version: 0, situation: "Stable overnight", background: null, assessment: null, recommendation: null });
    expect((await put(p1)).status).toBe(200);
    const page = (await w.nurseB.browser.get(U)).body;
    const late = await w.nurseB.browser.post(`${U}/submit`, { shiftDate: prev.date, shift: prev.shift, version: page.previous.version }, key());
    // the ward may hold other patients of this file; none of them may be p2
    const named = (late.body.beds ?? []).map((b) => b.admissionId);
    expect(named).not.toContain(p2.id);
  });
});
