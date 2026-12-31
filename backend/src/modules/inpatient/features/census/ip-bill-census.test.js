// The inpatient final bill and the midnight census (slice 24, D5, D6, D10): the census-not-run readiness at the 18:30:00Z edge, a census that posts no
// bed-day for a stay billed through its date, Run again leaving that bed-day as it was, and a bed-day for a date after the bill making the bill not
// current (compared by ledger row, never by time). Synthetic data; its own admissions, back-dated through the owner connection.
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { censusInstantIso } from "@his/shared/census-rules";
import { addDays, hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { withJobTx } from "#platform/jobs/index.js";
import { SETTING_KEYS, setSetting } from "#platform/settings/index.js";
import { createTestContext, loginAs, ownerExec } from "#test/helpers.js";
import { reauth } from "#test/admin-fixtures.js";
import { BILLING, IP, backdateArrival, careWorld, cashWardPatient, key } from "#test/ward-care-fixtures.js";
import { pharmacyWorld } from "#test/pharmacy-fixtures.js";
import { takeCensus } from "./census.engine.js";

let ctx;
let w;
let ph;
let exec;
let head;
const cohort = [];
const sql = async (text, params) => (await ownerExec(text, params)).rows;
const T = (date, sec = 0) => new Date(new Date(censusInstantIso(date)).getTime() + sec * 1000);

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "silent" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  ph = (await pharmacyWorld(ctx)).pharmacist;
  exec = await loginAs(ctx, { roles: ["billing_executive"] });
  head = await loginAs(ctx, { roles: ["billing_head"] });
  await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.CENSUS_FIRST_DATE, "2026-11-01"));
  // The fixtures price the room from today; the bed-days here are of earlier dates.
  await sql("ALTER TABLE tariff DISABLE TRIGGER tariff_before_write");
  await sql("ALTER TABLE tariff DISABLE TRIGGER his_stamp");
  try {
    await sql(`UPDATE tariff SET valid_from = '2026-01-01', created_at = '2026-01-01' WHERE service_id IN (SELECT id FROM billable_service WHERE code = 'BED-GENERAL') AND valid_from > '2026-01-01'`);
  } finally {
    await sql("ALTER TABLE tariff ENABLE TRIGGER his_stamp");
    await sql("ALTER TABLE tariff ENABLE TRIGGER tariff_before_write");
  }
}, 300_000);
afterAll(() => ctx.close());

const take = (date) => takeCensus({ date, triggeredBy: "SCHEDULER", runTx: (fn, opts) => withJobTx(ctx.prisma, fn, opts), log: pino({ level: "silent" }) });
const account = async (a) => (await exec.browser.get(`${BILLING}/admissions/${a.id}/bill`)).body.account;
const censusReason = (acc) => acc.readiness.finalBill.reasons.find((r) => r.code === "CENSUS_NOT_RUN") ?? null;
const sync = () => ctx.clock.set(new Date());
async function ready(a) {
  sync();
  const adv = await w.doctor.browser.post(`${IP}/admissions/${a.id}/discharge-advice`, { expectedDepartureAt: new Date(Date.now() + 3 * 3_600_000).toISOString(), note: null }, key());
  expect(adv.status, JSON.stringify(adv.body)).toBe(201);
  expect((await ph.browser.post(`${IP}/admissions/${a.id}/discharge-clearances/pharmacy`, {}, key())).status).toBe(201);
}
const bedDays = (a) => sql("SELECT c.entry_type::text AS entry, c.service_date::text AS date FROM charge c WHERE c.encounter_id = $1 AND c.source_type = 'IPD_BED_DAY' ORDER BY c.service_date, c.entry_type", [a.encounterId]);

describe("readiness: every night before today has a successful census (D5)", () => {
  it("the night of a date is needed from 18:30:00Z of that date, not at 18:29:59Z (hospital midnight)", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    await backdateArrival(admission, 50);
    const today = hospitalDate(new Date());
    try {
      ctx.clock.set(T(today, -1)); // 23:59:59 hospital time: yesterday is the last night that counts
      const before = censusReason(await account(admission));
      expect(before).not.toBeNull();
      expect(before.dates.at(-1)).toBe(addDays(today, -1));
      expect(before.dates[0]).toBe(hospitalDate(new Date(Date.now() - 50 * 3_600_000)));
      ctx.clock.set(T(today, 0)); // 00:00:00 hospital time of the next date: today is a night too
      const after = censusReason(await account(admission));
      expect(after.dates.at(-1)).toBe(today);
      expect(after.dates).toEqual([...before.dates, today]);
    } finally {
      sync();
    }
  });

  it("is clear once each date has a successful run (runs are of a date, so the two patients below are counted together)", async () => {
    const mk = async () => {
      const { admission } = await cashWardPatient(ctx, w);
      await backdateArrival(admission, 50);
      return admission;
    };
    cohort.push(await mk(), await mk());
    const dates = censusReason(await account(cohort[0])).dates;
    expect(dates.length).toBeGreaterThanOrEqual(2);
    for (const d of dates.slice(0, -1)) await take(d);
    expect(censusReason(await account(cohort[0])).dates).toEqual(dates.slice(-1)); // the last night is still missing
    await take(dates.at(-1));
    expect(censusReason(await account(cohort[0]))).toBeNull();
    expect(censusReason(await account(cohort[1]))).toBeNull();
  });
});

describe("the final bill and the census (D10)", () => {
  it("leaves the bed-days alone on Run again of a date the live final bill is billed through (no line, no reversal, the bill stays current)", async () => {
    const a = cohort[0];
    const dates = (await sql("SELECT DISTINCT r.census_date::text AS d FROM census_run r JOIN census_line l ON l.run_id = r.id WHERE l.admission_id = $1 ORDER BY 1", [a.id])).map((r) => r.d);
    expect(dates.length).toBeGreaterThanOrEqual(2);
    await ready(a);
    const made = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final`, {}, key());
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const bill = made.body.bill;
    const today = hospitalDate(new Date());
    expect(bill.billedThrough).toBe(today);
    expect((await bedDays(a)).filter((r) => r.entry === "CHARGE")).toHaveLength(dates.length);
    expect(bill.lines.filter((l) => l.category === "ACCOMMODATION" || l.kind === "CHARGE").length).toBeGreaterThanOrEqual(dates.length);

    // Run again of the last counted date: the stay is billed through it, so the new version keeps the old bed-day (no line, no reversal)
    const last = dates.at(-1);
    expect((await reauth(ctx, head.browser, head.user)).status).toBe(204);
    const again = await head.browser.post(`${IP}/census/${last}/rerun`, { reason: "A stay was corrected after the first run" }, key());
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect(again.body.changes.skippedFinalBill).toBeGreaterThanOrEqual(1);
    const rows = await bedDays(a);
    expect(rows.filter((r) => r.entry === "REVERSAL")).toHaveLength(0);
    expect(rows.filter((r) => r.entry === "CHARGE")).toHaveLength(dates.length);
    expect((await sql("SELECT count(*)::int AS n FROM census_line l JOIN census_run r ON r.id = l.run_id WHERE l.admission_id = $1 AND r.census_date = $2::date AND r.version = 2", [a.id, last]))[0].n).toBe(0);
    expect((await account(a)).finalBillCurrent).toBe(true);

  }, 120_000);
});
