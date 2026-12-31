// The worker's interim bill job (slice 28, E6): billing.interim_bills over every admission in the ward. It runs on its own copy of this worker's database (made after the fixtures are
// built, with no connection open on the original), because it looks at every admission in the database and would otherwise make interim bills for other files' patients. The copy is dropped
// afterwards. Stays are placed on fixed hospital dates (noon) relative to the run date R, so the day of the stay is the same whenever the test runs; bills are made with the real clock.
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { INTERIM_DAYS_DEFAULT } from "@his/shared/billing-control-rules";
import { createPrisma } from "#platform/db/client.js";
import { runJob, withJobTx } from "#platform/jobs/index.js";
import { createTestContext, loginAs, ownerClient, testDb } from "#test/helpers.js";
import { BILLING, backdateArrival, careWorld, cashWardPatient, key } from "#test/ward-care-fixtures.js";
import { interimBillsJob } from "./interim.job.js";

const N = INTERIM_DAYS_DEFAULT;
const PRIVATE_DB = `${process.env.HIS_TEST_DB_NAME || "his_test"}_dbill`;
const urlFor = (base, db) => {
  const u = new URL(base);
  u.pathname = `/${db}`;
  return u.toString();
};
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
const logger = pino({ level: "silent" });
const R = hospitalDate(new Date()); // the run date
let admin;
let prisma;
let owner;
const adms = {};

/** Puts the stay's start at noon hospital time on `date` (the whole admission history moves, as backdateArrival does). */
async function startOn(admission, date) {
  const c = await ownerClient();
  let hours;
  try {
    const { rows } = await c.query("SELECT extract(epoch FROM (ward_arrived_at - ($2 || ' 12:00:00+05:30')::timestamptz)) / 3600 AS h FROM admission WHERE id = $1::uuid", [admission.id, date]);
    hours = Number(rows[0].h);
  } finally {
    await c.end();
  }
  await backdateArrival(admission, hours);
}

beforeAll(async () => {
  const ctx = await createTestContext({ logger: pino({ level: "silent" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  const w = await careWorld(ctx);
  const exec = await loginAs(ctx, { roles: ["billing_executive"] });
  const make = async (name, startDate) => {
    const { admission } = await cashWardPatient(ctx, w);
    await startOn(admission, startDate);
    adms[name] = admission;
  };
  await make("dayN", addDays(R, -(N - 1))); // R is day N
  await make("dayAfter", addDays(R, -N)); // R is day N + 1
  await make("hasBill", addDays(R, -(N - 1))); // R is day N, but an interim bill was made by hand today
  await make("day2N", addDays(R, -(2 * N - 1))); // R is day 2N
  await make("yesterdayN", addDays(R, -N)); // R - 1 was day N
  await make("early", addDays(R, -2)); // R is day 3
  const hand = await exec.browser.post(`${BILLING}/admissions/${adms.hasBill.id}/bill/interim`, {}, key());
  if (hand.status !== 201) throw new Error(`hand interim -> ${hand.status}`);
  const origin = new URL(testDb().ownerUrl).pathname.slice(1);
  await ctx.close(); // nothing may stay connected to the database that is copied
  if (!/^his_test[a-z0-9_]*$/.test(PRIVATE_DB)) throw new Error("not a test database name");
  admin = new pg.Client({ connectionString: urlFor(testDb().ownerUrl, "postgres") });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${PRIVATE_DB}`);
  await admin.query(`CREATE DATABASE ${PRIVATE_DB} TEMPLATE ${origin} OWNER his_owner`);
  await admin.query(`REVOKE ALL ON DATABASE ${PRIVATE_DB} FROM PUBLIC`);
  await admin.query(`GRANT CONNECT ON DATABASE ${PRIVATE_DB} TO his_app, his_report, his_maint`);
  await admin.query(`ALTER DATABASE ${PRIVATE_DB} SET TimeZone TO 'UTC'`);
  prisma = createPrisma({ url: urlFor(testDb().appUrl, PRIVATE_DB), poolMax: 2 });
  owner = new pg.Client({ connectionString: urlFor(testDb().ownerUrl, PRIVATE_DB) });
  await owner.connect();
}, 400_000);

afterAll(async () => {
  await prisma?.$disconnect();
  await owner?.end();
  if (admin) {
    await admin.query(`DROP DATABASE IF EXISTS ${PRIVATE_DB}`);
    await admin.end();
  }
});

const run = (runKey) => runJob({ prisma, config, logger, job: interimBillsJob(), runKey, workerId: `t-${runKey}` });
const systemBills = async (a) =>
  (await owner.query("SELECT number, hospital_date(made_at)::text AS day, net_charges_paise::text AS net FROM ip_bill WHERE admission_id = $1::uuid AND kind = 'INTERIM' AND created_by_id = '4e6f11f8-7568-4f99-a722-9781243261c1'", [a.id])).rows;
/** The handler itself, as the runner calls it, for a run date whose key is already done. */
const handler = (date) => interimBillsJob().handler({ date, prisma, logger, checkpoint: async () => {}, now: () => new Date(), withTx: (fn, opts) => withJobTx(prisma, fn, opts) });
const jobRow = async (runKey) => (await owner.query("SELECT status::text AS status, counts FROM job_run WHERE job = 'billing.interim_bills' AND run_key = $1", [runKey])).rows[0];

describe("billing.interim_bills", () => {
  it("makes an interim bill as the system for each admission on day N, 2N ... of its stay with none in the last N days, and for no other", async () => {
    const out = await run(R);
    expect(out.outcome).toBe("SUCCEEDED");
    expect(out.counts.made).toBeGreaterThanOrEqual(2);
    expect(await systemBills(adms.dayN)).toHaveLength(1);
    expect(await systemBills(adms.day2N)).toHaveLength(1);
    for (const name of ["dayAfter", "hasBill", "yesterdayN", "early"]) expect(await systemBills(adms[name]), name).toHaveLength(0);
    // the bill is the account as it stands: net charges as the ledger says, numbered IB-
    const [{ net }] = (await owner.query("SELECT admission_net_charges_paise($1::uuid)::text AS net", [adms.dayN.id])).rows;
    const [bill] = await systemBills(adms.dayN);
    expect(bill.number).toMatch(/^IB-\d{4}-\d{6,}$/);
    expect(bill.net).toBe(net);
    expect(await jobRow(R)).toMatchObject({ status: "SUCCEEDED", counts: { made: out.counts.made } });
  });

  it("run twice (the same key, then the handler itself again), it makes nothing more: one bill per admission per day", async () => {
    expect(await run(R)).toEqual({ outcome: "NOT_CLAIMED" }); // the key is done
    const again = await handler(R);
    expect(again.made).toBe(0);
    expect(await systemBills(adms.dayN)).toHaveLength(1);
    expect(await systemBills(adms.day2N)).toHaveLength(1);
  });

  it("a run for the date that has just ended, made after midnight, decides by its own date and makes the bill dated now; the next day's run adds nothing", async () => {
    const yesterday = addDays(R, -1);
    expect(await systemBills(adms.yesterdayN)).toHaveLength(0);
    const out = await run(yesterday); // R - 1 was day N of this stay; the clock is now past that midnight
    expect(out.outcome).toBe("SUCCEEDED");
    const made = await systemBills(adms.yesterdayN);
    expect(made).toHaveLength(1);
    expect(made[0].day).toBe(hospitalDate(new Date())); // dated when it was made
    // the admissions that were due on R were not touched again by the earlier date's run
    expect(await systemBills(adms.dayN)).toHaveLength(1);
    const next = await run(addDays(R, 1)); // the day after: none of these is on a set day, and yesterdayN has a bill dated today
    expect(next.outcome).toBe("SUCCEEDED");
    expect(await systemBills(adms.yesterdayN)).toHaveLength(1);
    expect(await systemBills(adms.dayN)).toHaveLength(1);
  });

  it("the setting N moves the set day: with N = 3 an admission on day 3 gets its bill", async () => {
    // billing_setting is the billing head's to change; as the owner with the guard off (the API is tried in settings.test.js)
    await owner.query("ALTER TABLE billing_setting DISABLE TRIGGER USER");
    await owner.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false)");
    await owner.query("UPDATE billing_setting SET interim_every_days = 3, version = version + 1");
    await owner.query("ALTER TABLE billing_setting ENABLE TRIGGER USER");
    try {
      expect(await systemBills(adms.early)).toHaveLength(0);
      expect(await run(R)).toEqual({ outcome: "NOT_CLAIMED" }); // the key R is done, so the handler is called directly
      const r = await handler(R);
      expect(r.made).toBeGreaterThanOrEqual(1);
      expect(await systemBills(adms.early)).toHaveLength(1); // day 3 of the stay, N = 3
      expect(await systemBills(adms.dayN)).toHaveLength(1); // day 7 is no multiple of 3 and it has a bill today anyway
    } finally {
      await owner.query("ALTER TABLE billing_setting DISABLE TRIGGER USER");
      await owner.query("UPDATE billing_setting SET interim_every_days = 7, version = version + 1");
      await owner.query("ALTER TABLE billing_setting ENABLE TRIGGER USER");
    }
  });
});
