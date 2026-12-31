// Ward rounds and "not seen today" (slice 19, W9): a patient is not seen when it is past the round due time (setting, default 12:00 IST),
// the patient arrived before it and no doctor's first signed note falls on the hospital date by then; a past date is recomputed as of
// that day's due time; a future date is never "not seen". The IST day edge (18:30 UTC) decides which date a note is on.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hospitalDate } from "@his/shared/dates";
import { createTestContext, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { IP, careWorld, wardPatient } from "#test/ward-care-fixtures.js";
import { plantRoundNote, seenFlags } from "../../index.js";

let ctx;
let w;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
}, 240_000);
afterAll(async () => {
  await ownerExec("DELETE FROM app_setting WHERE key = 'round_due_time'");
  await ctx.close();
});
beforeEach(async () => {
  await resetRateLimits(ctx.prisma);
  await ownerExec("DELETE FROM app_setting WHERE key = 'round_due_time'");
});

const plant = (admissionId, who, signedAt, over = {}) =>
  plantRoundNote({ url: testDb().ownerUrl, admissionId, authorUserId: who.userId, signedAt, assessment: "Stable overall", plan: "Continue the present plan", ...over });
const arrived = new Date("2026-03-01T00:00:00Z"); // well before every due time used here
const flags = async (admission, { now, date }) => (await seenFlags(ctx.prisma, [{ id: admission.id, status: "IN_WARD", wardArrivedAt: arrived }], { now: new Date(now), date })).get(admission.id);

describe("seenFlags (not seen today)", () => {
  it("is false before the due time, true after it without a first-signed note, false once any doctor of the department signs one", async () => {
    const { admission } = await wardPatient(ctx, w);
    expect((await flags(admission, { now: "2026-03-10T06:29:59Z", date: "2026-03-10" })).notSeenToday).toBe(false); // 11:59:59 IST
    expect((await flags(admission, { now: "2026-03-10T06:30:00Z", date: "2026-03-10" })).notSeenToday).toBe(true); // 12:00:00 IST
    await plant(admission.id, w.resident, "2026-03-10T05:00:00Z");
    const f = await flags(admission, { now: "2026-03-10T09:00:00Z", date: "2026-03-10" });
    expect(f).toMatchObject({ seenToday: true, notSeenToday: false, lastRoundBy: { staffId: w.resident.staffId } });
    expect(f.lastRoundAt).toBe("2026-03-10T05:00:00.000Z");
  });

  it("an amendment does not count as a round: only the first signature of a note", async () => {
    const { admission } = await wardPatient(ctx, w);
    await plant(admission.id, w.doctor, "2026-03-11T00:00:00Z", { amendments: [{ signedAt: "2026-03-12T05:00:00Z", assessment: "Amended assessment", plan: "Amended plan", reason: "Corrected the plan" }] });
    expect((await flags(admission, { now: "2026-03-12T09:00:00Z", date: "2026-03-12" })).notSeenToday).toBe(true);
  });

  it("a past date is recomputed as of that day's due time: a note first signed after it does not count", async () => {
    const { admission } = await wardPatient(ctx, w);
    await plant(admission.id, w.doctor, "2026-03-14T08:00:00Z"); // 13:30 IST, after 12:00
    expect((await flags(admission, { now: "2026-03-20T05:00:00Z", date: "2026-03-14" })).notSeenToday).toBe(true);
    expect((await flags(admission, { now: "2026-03-14T09:00:00Z", date: "2026-03-14" })).notSeenToday).toBe(false);
  });

  it("a future date is never not seen", async () => {
    const { admission } = await wardPatient(ctx, w);
    expect((await flags(admission, { now: "2026-03-10T09:00:00Z", date: "2026-03-11" })).notSeenToday).toBe(false);
  });

  it("the IST day edge: 18:29:59 UTC is still that hospital day, 18:30:00 UTC is the next", async () => {
    const { admission } = await wardPatient(ctx, w);
    await plant(admission.id, w.doctor, "2026-03-16T18:29:59Z"); // 23:59:59 IST on the 16th
    const sixteenth = await flags(admission, { now: "2026-03-16T18:29:59Z", date: "2026-03-16" });
    expect(sixteenth.notSeenToday).toBe(false);
    // The same note is not on the 17th: the 17th, after 12:00 IST, is not seen.
    expect((await flags(admission, { now: "2026-03-17T06:30:00Z", date: "2026-03-17" })).notSeenToday).toBe(true);
    await plant(admission.id, w.resident, "2026-03-16T18:30:00Z"); // 00:00:00 IST on the 17th
    expect((await flags(admission, { now: "2026-03-17T06:30:00Z", date: "2026-03-17" })).notSeenToday).toBe(false);
  });

  it("follows the round_due_time setting", async () => {
    const { admission } = await wardPatient(ctx, w);
    await ownerExec("INSERT INTO app_setting (key, value) VALUES ('round_due_time', '16:00')");
    expect((await flags(admission, { now: "2026-03-18T06:30:00Z", date: "2026-03-18" })).notSeenToday).toBe(false); // 12:00 IST, due at 16:00
    expect((await flags(admission, { now: "2026-03-18T10:30:00Z", date: "2026-03-18" })).notSeenToday).toBe(true); // 16:00 IST
  });

  it("a patient who arrived after the due time is not expected to be seen yet", async () => {
    const { admission } = await wardPatient(ctx, w);
    const f = (await seenFlags(ctx.prisma, [{ id: admission.id, status: "IN_WARD", wardArrivedAt: new Date("2026-03-19T08:00:00Z") }], { now: new Date("2026-03-19T09:00:00Z"), date: "2026-03-19" })).get(admission.id);
    expect(f.notSeenToday).toBe(false);
  });
});

describe("GET /inpatient/rounds", () => {
  const rowsOf = (res, admission) => res.body.rows.filter((r) => r.admissionId === admission.id);

  it("lists the department's admitted patients with the round fields; a past round note shows as the last round", async () => {
    const { admission } = await wardPatient(ctx, w);
    await plant(admission.id, w.resident, new Date(Date.now() - 3 * 3600_000).toISOString());
    const res = await w.hod.browser.get(`${IP}/rounds`);
    expect(res.status).toBe(200);
    expect(res.body.date).toBe(hospitalDate(new Date()));
    const [row] = rowsOf(res, admission);
    expect(row).toMatchObject({ admissionId: admission.id, seenToday: expect.any(Boolean), lastRoundBy: { staffId: w.resident.staffId }, department: { id: w.o.department.id } });
    expect(JSON.stringify(res.body)).not.toMatch(/paise|deposit|price/i);
  });

  it("the head of another department gets nothing of this one (404 when asked for it), the superintendent sees all and may filter", async () => {
    const { admission } = await wardPatient(ctx, w);
    const own = await w.hodOther.browser.get(`${IP}/rounds`);
    expect(own.status).toBe(200);
    expect(rowsOf(own, admission)).toHaveLength(0);
    expect((await w.hodOther.browser.get(`${IP}/rounds?departmentId=${w.o.department.id}`)).status).toBe(404);
    const ms = await w.ms.browser.get(`${IP}/rounds?departmentId=${w.o.department.id}`);
    expect(ms.status).toBe(200);
    expect(rowsOf(ms, admission)).toHaveLength(1);
    expect((await w.ms.browser.get(`${IP}/rounds?departmentId=${w.otherDepartment.id}`)).body.rows.filter((r) => r.admissionId === admission.id)).toHaveLength(0);
  });

  it("is for those who oversee rounds only: a ward doctor, a nurse and the front office are refused", async () => {
    for (const who of [w.doctor, w.nurseA, w.o.frontOffice]) expect((await who.browser.get(`${IP}/rounds`)).status).toBe(403);
  });

  it("refuses a malformed date and a department that does not exist", async () => {
    expect((await w.hod.browser.get(`${IP}/rounds?date=2026-02-31`)).status).toBe(422);
    expect((await w.ms.browser.get(`${IP}/rounds?departmentId=00000000-0000-4000-8000-000000000000`)).status).toBe(404);
  });

  it("a future date lists the patients with nobody not seen", async () => {
    const { admission } = await wardPatient(ctx, w);
    const res = await w.hod.browser.get(`${IP}/rounds?date=2099-01-01`);
    expect(res.status).toBe(200);
    expect(rowsOf(res, admission)[0].notSeenToday).toBe(false);
  });
});
