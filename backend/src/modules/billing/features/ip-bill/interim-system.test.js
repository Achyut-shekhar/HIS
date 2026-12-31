// The interim bill on a set day (slice 28, E6) at the service and API level: one admission at a time, so the files that share this worker's database do not meet (the job over every
// admission is tested in interim-job.test.js on a private copy of the database). Synthetic data; each test makes its own admission, back-dated by whole days.
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { INTERIM_DAYS_DEFAULT, systemInterimText } from "@his/shared/billing-control-rules";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { pgCode } from "#platform/db/tx.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits } from "#test/helpers.js";
import { BILLING, backdateArrival, careWorld, cashWardPatient, key } from "#test/ward-care-fixtures.js";
import { makeBillIn, makeSystemInterim } from "./ip-bill.service.js";

let ctx;
let w;
let exec;
const N = INTERIM_DAYS_DEFAULT;
const system = { userId: SYSTEM_USER_ID, requestId: "test" };

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "silent" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  exec = await loginAs(ctx, { roles: ["billing_executive"] });
}, 300_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
/** An admission in the ward whose stay started `days` whole days ago: { admission, startedOn }. */
async function stay(days) {
  const { admission } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, 24 * days);
  const [{ d }] = await rows("SELECT hospital_date(ward_arrived_at)::text AS d FROM admission WHERE id = $1::uuid", [admission.id]);
  return { admission, startedOn: d };
}
const runFor = (admission, runDate, everyDays = N) => withTx(ctx.prisma, system, (tx) => makeSystemInterim(tx, { admissionId: admission.id, runDate, everyDays, now: new Date() }));
const interims = (admission) => rows("SELECT id::text AS id, number, created_by_id::text AS by, hospital_date(made_at)::text AS day FROM ip_bill WHERE admission_id = $1::uuid AND kind = 'INTERIM' ORDER BY made_at", [admission.id]);
const account = async (a) => (await exec.browser.get(`${BILLING}/admissions/${a.id}/bill`)).body.account;

describe("the set day (one admission at a time)", () => {
  it("makes the interim bill on day N as the system user, once: a second run, and a run for the next day, make nothing", async () => {
    const { admission, startedOn } = await stay(N - 1);
    const dayN = addDays(startedOn, N - 1);
    expect(await runFor(admission, dayN)).toEqual({ made: true, dayNumber: N });
    const made = await interims(admission);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ by: SYSTEM_USER_ID });
    expect(made[0].number).toMatch(/^IB-\d{4}-\d{6,}$/);
    expect(await runFor(admission, dayN)).toEqual({ made: false, reason: "BILL_IN_LAST_DAYS" }); // the same run again
    expect(await runFor(admission, addDays(dayN, 1))).toEqual({ made: false, reason: "NOT_SET_DAY" });
    expect(await interims(admission)).toHaveLength(1);
  });

  it("makes nothing before day N, on a day that is not a multiple, or when an interim bill (the executive's too) is dated within the last N days", async () => {
    const { admission, startedOn } = await stay(2);
    expect(await runFor(admission, addDays(startedOn, N - 2))).toEqual({ made: false, reason: "NOT_SET_DAY" }); // day N-1
    expect(await runFor(admission, addDays(startedOn, N))).toEqual({ made: false, reason: "NOT_SET_DAY" }); // day N+1
    // The executive makes an interim bill by hand today: day N (a date that is today or later in this test) is then within N days of it, so the system makes none.
    const hand = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/interim`, {}, key());
    expect(hand.status, JSON.stringify(hand.body)).toBe(201);
    expect(await runFor(admission, addDays(startedOn, N - 1))).toEqual({ made: false, reason: "BILL_IN_LAST_DAYS" });
    expect((await interims(admission)).map((b) => b.by)).not.toContain(SYSTEM_USER_ID);
  });

  it("the set day N is a whole number of days between 2 and 30 (the rule refuses anything else)", async () => {
    const { admission, startedOn } = await stay(0);
    await expect(runFor(admission, addDays(startedOn, 1), 1)).rejects.toThrow(RangeError); // the rule refuses N = 1
    await expect(runFor(admission, addDays(startedOn, 1), 31)).rejects.toThrow(RangeError);
    expect(await runFor(admission, addDays(startedOn, 1), 2)).toEqual({ made: true, dayNumber: 2 }); // N = 2: day 2 is a set day
    const [{ status }] = await rows("SELECT status::text AS status FROM admission WHERE id = $1::uuid", [admission.id]);
    expect(status).toBe("IN_WARD");
  });

  it("the system bill goes through the executive's code: the same lines and totals as a hand-made bill, and the account says 'made by the system on day N'", async () => {
    const { admission } = await stay(N - 1);
    const hand = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/interim`, {}, key());
    expect(hand.status).toBe(201);
    // the hand-made bill is dated today, so the rule would see it: plant the system bill through the same code path directly instead of the rule
    const sysId = await withTx(ctx.prisma, system, async (tx) => (await makeBillIn(tx, { admissionId: admission.id, kind: "INTERIM", now: new Date(), facts: null })).resourceId);
    const acc = await account(admission);
    const bySystem = acc.interimBills.filter((b) => b.madeBySystem);
    const byHand = acc.interimBills.filter((b) => !b.madeBySystem);
    expect(bySystem).toHaveLength(1);
    expect(byHand).toHaveLength(1);
    expect(bySystem[0]).toMatchObject({ id: sysId, madeBySystem: true, systemDayNumber: expect.any(Number), madeOnDay: bySystem[0].systemDayNumber });
    expect(bySystem[0].systemDayNumber).toBe(N); // made today, the stay started N - 1 days ago: day N
    expect(byHand[0]).toMatchObject({ madeBySystem: false, systemDayNumber: null, madeOnDay: null });
    expect(systemInterimText(bySystem[0].systemDayNumber)).toBe(`Made by the system on day ${N} of the stay`);
    const bill = (await exec.browser.get(`${BILLING}/ip-bills/${sysId}`)).body.bill;
    expect(bill).toMatchObject({ kind: "INTERIM", madeBySystem: true, systemDayNumber: N });
    const handBill = (await exec.browser.get(`${BILLING}/ip-bills/${hand.body.bill?.id ?? hand.body.billId}`)).body.bill;
    expect(handBill).toMatchObject({ madeBySystem: false, systemDayNumber: null });
    expect(bill.totals).toEqual(handBill.totals);
    expect(bill.lines).toEqual(handBill.lines.map((l) => ({ ...l })));
  });

  it("the 'interim bills made today' filter lists exactly the admissions with an interim bill dated today", async () => {
    const withBill = await stay(1);
    const without = await stay(1);
    const hand = await exec.browser.post(`${BILLING}/admissions/${withBill.admission.id}/bill/interim`, {}, key());
    expect(hand.status).toBe(201);
    const all = async (body) => {
      const found = [];
      let cursor;
      do {
        const res = await exec.browser.post(`${BILLING}/ip-accounts/search`, { ...body, ...(cursor ? { cursor } : {}) });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        found.push(...res.body.entries.map((e) => e.admissionId));
        cursor = res.body.nextCursor ?? undefined;
      } while (cursor);
      return found;
    };
    const filtered = await all({ status: "IN_WARD", interimToday: true });
    expect(filtered).toContain(withBill.admission.id);
    expect(filtered).not.toContain(without.admission.id);
    const unfiltered = await all({ status: "IN_WARD" });
    expect(unfiltered).toEqual(expect.arrayContaining([withBill.admission.id, without.admission.id]));
    // an interim bill dated yesterday does not count as today's
    const owner = await ownerClient();
    try {
      await owner.query("BEGIN");
      await owner.query("ALTER TABLE ip_bill DISABLE TRIGGER USER");
      await owner.query("UPDATE ip_bill SET made_at = made_at - interval '1 day' WHERE admission_id = $1::uuid", [withBill.admission.id]);
      await owner.query("ALTER TABLE ip_bill ENABLE TRIGGER USER");
      await owner.query("COMMIT");
    } finally {
      await owner.end();
    }
    expect(await all({ status: "IN_WARD", interimToday: true })).not.toContain(withBill.admission.id);
  });
});

describe("one system interim bill per admission per day (the database's backstop)", () => {
  it("refuses a second system interim bill dated the same hospital day, but not a second one made by the executive", async () => {
    const { admission } = await stay(1);
    await withTx(ctx.prisma, system, (tx) => makeBillIn(tx, { admissionId: admission.id, kind: "INTERIM", now: new Date(), facts: null }));
    const err = await withTx(ctx.prisma, system, (tx) => makeBillIn(tx, { admissionId: admission.id, kind: "INTERIM", now: new Date(), facts: null })).catch((e) => e);
    expect(pgCode(err)).toBe("23505");
    expect(await interims(admission)).toHaveLength(1);
    for (let i = 0; i < 2; i += 1) expect((await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/interim`, {}, key())).status).toBe(201);
    expect(await interims(admission)).toHaveLength(3);
  });
});
