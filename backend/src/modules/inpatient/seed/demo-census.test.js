// The demo census seed run end to end (slice 17, W13): the real platform seed and the whole demo seed (which ends with seedDemoInpatient,
// seedDemoCensus and seedDemoSetupProposals) twice on a private copy of the test database, with the owner connection the census seed
// needs. The copy is made from the test template (his_test* names only) and dropped afterwards, so the demo rows never reach other test files.
// The guard of the demo seed is answered as his_dev by a thin proxy on the real client: every statement still runs for real.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createPrisma } from "#platform/db/client.js";
import { testDb } from "#test/helpers.js";
import { runDemoSeed } from "../../../demo-seed.js";

const NAME = `${process.env.HIS_TEST_DB_NAME || "his_test"}_demo`;
const TEMPLATE = `${process.env.HIS_TEST_DB_NAME || "his_test"}_tpl`;
let prisma;
let owner;
let admin;
let first;
let second;
let before;
let after;

const urlFor = (base, db) => {
  const u = new URL(base);
  u.pathname = `/${db}`;
  return u.toString();
};
const rows = async (text, params) => (await owner.query(text, params)).rows;

function asDemoDatabase(client) {
  let asked = false;
  return new Proxy(client, {
    get(target, prop) {
      if (prop === "$queryRaw" && !asked) {
        return (strings) => {
          asked = true;
          if (!strings.join("?").includes("current_database()")) throw new Error("the first query was not the guard's");
          return Promise.resolve([{ db: "his_dev", role: "his_app" }]);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function rowCounts() {
  const tables = await rows("SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r') ORDER BY 1");
  const out = {};
  for (const { name } of tables) out[name] = (await rows(`SELECT count(*)::int AS n FROM "${name}"`))[0].n;
  return out;
}

beforeAll(async () => {
  const { appUrl, ownerUrl } = testDb();
  if (!/^his_test[a-z0-9_]*$/.test(NAME)) throw new Error("not a test database name");
  admin = new pg.Client({ connectionString: urlFor(ownerUrl, "postgres") });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${NAME}`);
  await admin.query(`CREATE DATABASE ${NAME} TEMPLATE ${TEMPLATE} OWNER his_owner`);
  await admin.query(`REVOKE ALL ON DATABASE ${NAME} FROM PUBLIC`);
  await admin.query(`GRANT CONNECT ON DATABASE ${NAME} TO his_app, his_report, his_maint`);
  await admin.query(`ALTER DATABASE ${NAME} SET TimeZone TO 'UTC'`);
  const ownerCopy = urlFor(ownerUrl, NAME);
  owner = new pg.Client({ connectionString: ownerCopy });
  await owner.connect();
  prisma = createPrisma({ url: urlFor(appUrl, NAME), poolMax: 2 });
  const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: ownerCopy };
  first = await runDemoSeed({ prisma: asDemoDatabase(prisma), env });
  before = await rowCounts();
  second = await runDemoSeed({ prisma: asDemoDatabase(prisma), env });
  after = await rowCounts();
}, 600_000);

afterAll(async () => {
  await prisma?.$disconnect();
  await owner?.end();
  if (admin) {
    await admin.query(`DROP DATABASE IF EXISTS ${NAME}`);
    await admin.end();
  }
});

describe("the demo census cases (W13), on a real run of the demo seed", () => {
  const F = addDays(hospitalDate(new Date()), -4);
  const runs = () => rows("SELECT census_date::text AS d, version, status::text AS status, superseded_by IS NOT NULL AS superseded, reason FROM census_run ORDER BY census_date, version");
  const admissionNo = async (key) => (first.inpatient.admissions.find((a) => a.key === key) ?? {}).admissionNo;
  const bedDays = (no, type = "CHARGE") =>
    rows(
      `SELECT r.census_date::text AS d, b.code AS bed, c.amount_paise::text AS amount FROM charge c JOIN census_line l ON l.id = c.source_id JOIN census_run r ON r.id = l.run_id
         JOIN bed b ON b.id = l.bed_id JOIN admission a ON a.id = l.admission_id
        WHERE c.source_type = 'IPD_BED_DAY' AND c.entry_type = $2 AND a.admission_no = $1 ORDER BY r.census_date, r.version`,
      [no, type],
    );

  it("ran the census cases the first time", () => {
    expect(first.census).toMatchObject({ skipped: false, firstDate: F });
    expect(first.setupProposals.beds[0].outcome).toBe("created");
  });

  it("three dates completed with their bed-day charges; the second one has a superseded run and its correction", async () => {
    expect(await runs()).toEqual([
      { d: F, version: 1, status: "SUCCEEDED", superseded: false, reason: null },
      { d: addDays(F, 1), version: 1, status: "SUCCEEDED", superseded: true, reason: null },
      { d: addDays(F, 1), version: 2, status: "SUCCEEDED", superseded: false, reason: expect.stringMatching(/corrected/) },
      { d: addDays(F, 2), version: 1, status: "SUCCEEDED", superseded: false, reason: null },
    ]);
    const n6 = await bedDays(await admissionNo("N6"));
    expect(n6.map((c) => c.d)).toEqual([F, addDays(F, 1), addDays(F, 2)]);
    // the emergency case was in bed at the F+1 midnight (charged by version 1) and in bed at the F+2 one; its stay is then corrected to start after
    // the F+1 midnight, and version 2 reverses that one bed-day
    const e = await admissionNo("E");
    expect((await bedDays(e)).map((c) => c.d)).toEqual([addDays(F, 1), addDays(F, 2)]);
    expect((await bedDays(e, "REVERSAL")).map((c) => c.d)).toEqual([addDays(F, 1)]);
    const carried = await rows("SELECT count(*)::int AS n FROM census_line l JOIN census_run r ON r.id = l.run_id WHERE r.census_date = $1::date AND r.version = 2 AND l.carried_from_id IS NOT NULL", [addDays(F, 1)]);
    expect(carried[0].n).toBeGreaterThan(0);
  });

  it("the transfer across midnight gives one bed-day on F in the old bed and one on F+1 in the new bed", async () => {
    const n9 = await bedDays(await admissionNo("N9"));
    expect(n9.map((c) => c.d)).toEqual([F, addDays(F, 1), addDays(F, 2)]);
    expect(n9[0].bed).toBe("O-01");
    expect(n9[1].bed).not.toBe("O-01");
    expect(n9[1].bed).toBe(n9[2].bed);
  });

  it("the ICU bed-day of F has no tariff and waits in billing's queue; later days are charged", async () => {
    const r6 = await admissionNo("R6");
    const queued = await rows(
      `SELECT x.service_date::text AS d FROM charge_exception x JOIN admission a ON a.encounter_id = x.encounter_id WHERE a.admission_no = $1 AND x.source_type = 'IPD_BED_DAY' AND x.charge_id IS NULL`,
      [r6],
    );
    expect(queued).toEqual([{ d: F }]);
    expect((await bedDays(r6)).map((c) => c.d)).toEqual([addDays(F, 1), addDays(F, 2)]);
  });

  it("yesterday has no census and a FAILED job run (the overdue case)", async () => {
    const yesterday = addDays(hospitalDate(new Date()), -1);
    expect(await rows("SELECT count(*)::int AS n FROM census_run WHERE census_date = $1::date", [yesterday])).toEqual([{ n: 0 }]);
    const failed = await rows("SELECT status::text AS status FROM job_run WHERE job = 'inpatient.midnight_census' AND run_key = $1", [yesterday]);
    expect(failed.length).toBe(1);
    expect(failed[0].status).toBe("FAILED");
    expect((await rows("SELECT count(*)::int AS n FROM job_run WHERE status = 'SUCCEEDED' AND run_key = ANY($1::text[])", [[F, addDays(F, 1), addDays(F, 2)]]))[0].n).toBe(3);
  });

  it("two setup proposals wait, one for beds and one for money", async () => {
    const waiting = await rows("SELECT kind, status::text AS status FROM approval_request WHERE kind IN ('inpatient.bed_setup', 'inpatient.money_setup') ORDER BY kind");
    expect(waiting).toEqual([
      { kind: "inpatient.bed_setup", status: "PENDING" },
      { kind: "inpatient.money_setup", status: "PENDING" },
    ]);
  });

  it("one cash admission has a balance below its class's low-balance line, through the real census charges (X2)", async () => {
    const low = await rows(
      `SELECT a.admission_no AS no, admission_balance_paise(a.id)::text AS balance, r.low_balance_paise::text AS line
         FROM admission a JOIN encounter e ON e.id = a.encounter_id JOIN bed_stay s ON s.admission_id = a.id AND s.voided_at IS NULL AND s.ended_at IS NULL
         JOIN bed b ON b.id = s.bed_id JOIN deposit_rule r ON r.bed_class_id = b.bed_class_id
        WHERE e.payer_kind = 'CASH' AND a.status = 'IN_WARD' AND admission_balance_paise(a.id) < r.low_balance_paise`,
    );
    expect(low.map((r) => r.no)).toContain(await admissionNo("N6"));
    const charged = await rows("SELECT count(*)::int AS n FROM charge c JOIN admission a ON a.encounter_id = c.encounter_id WHERE a.admission_no = $1 AND c.source_type = 'IPD_BED_DAY'", [await admissionNo("N6")]);
    expect(charged[0].n).toBeGreaterThanOrEqual(3);
  });

  it("the second run adds nothing to any table", async () => {
    expect(second.census).toEqual({ skipped: true });
    expect(after).toEqual(before);
  });
});

describe("the ward care demo cases (slice 19, W13), on the same committed run", () => {
  const no = (key) => (first.inpatient.admissions.find((a) => a.key === key) ?? {}).admissionNo;
  const byAdmission = (table, n) => rows(`SELECT t.* FROM ${table} t JOIN admission a ON a.id = t.admission_id WHERE a.admission_no = $1 ORDER BY 1`, [n]);

  it("planted the notes, observations, fluids and reassessments the first time, and nothing the second", () => {
    expect(first.wardCare.skipped).toBeFalsy();
    expect(first.wardCare.planted.skipped).toBeFalsy();
    expect(second.wardCare.planted).toMatchObject({ skipped: true, reason: "ALREADY_THERE" });
    for (const t of ["ip_round_note", "ip_round_note_version", "ip_observation", "ip_ews_review", "ip_fluid_entry", "ip_risk_assessment", "clinical_order_item", "ews_scale_version"]) {
      expect(after[t], t).toBe(before[t]);
    }
  });

  it("a head of Medicine login exists with a verified medical registration", async () => {
    const r = await rows(
      `SELECT u.username, s.designation_id IS NOT NULL AS d, (SELECT string_agg(ro.code, ',') FROM user_role ur JOIN role ro ON ro.id = ur.role_id WHERE ur.user_id = u.id AND ur.revoked_at IS NULL) AS roles,
              (SELECT count(*)::int FROM professional_registration p WHERE p.staff_id = s.id AND p.verified_at IS NOT NULL) AS verified
         FROM staff s JOIN app_user u ON u.staff_id = s.id WHERE s.employee_no = 'EMP-1037'`,
    );
    expect(r).toEqual([{ username: "surendra.panwar", d: true, roles: "head_of_department", verified: 1 }]);
  });

  it("N6 has notes yesterday and today with one amended; N7 none today; N9 one today", async () => {
    const notes = async (n) => rows(`SELECT hospital_date(first_signed_at)::text AS d, (SELECT max(version_no)::int FROM ip_round_note_version vv WHERE vv.note_id = t.id) AS v FROM ip_round_note t JOIN admission a ON a.id = t.admission_id WHERE a.admission_no = $1 ORDER BY first_signed_at`, [n]);
    const today = hospitalDate(new Date());
    const n6 = await notes(no("N6"));
    expect(n6.map((x) => x.d)).toEqual([addDays(today, -1), today]);
    expect(n6.some((x) => x.v > 1)).toBe(true);
    expect((await notes(no("N7"))).map((x) => x.d)).not.toContain(today);
    expect((await notes(no("N9"))).map((x) => x.d)).toContain(today);
  });

  it("N7 ends on an unreviewed High; N6 has a reviewed Medium, a High entered in error and a temperature-only entry", async () => {
    const obs = (n) => rows(`SELECT t.id, t.band::text AS band, t.status::text AS status, t.total_points AS total, (t.respiratory_rate IS NULL AND t.pulse IS NULL AND t.temperature_tenths IS NOT NULL) AS temp_only, (t.recorded_at - t.observed_at) > interval '30 minutes' AS late, EXISTS (SELECT 1 FROM ip_ews_review r WHERE r.observation_id = t.id) AS reviewed FROM ip_observation t JOIN admission a ON a.id = t.admission_id WHERE a.admission_no = $1 ORDER BY t.observed_at`, [n]);
    const n7 = (await obs(no("N7"))).filter((x) => x.status === "ACTIVE");
    expect(n7.at(-1)).toMatchObject({ band: "HIGH", reviewed: false });
    const n6 = await obs(no("N6"));
    expect(n6.some((x) => x.band === "MEDIUM" && x.reviewed)).toBe(true);
    expect(n6.some((x) => x.band === "HIGH" && x.status === "ENTERED_IN_ERROR")).toBe(true);
    expect(n6.some((x) => x.temp_only && x.band === null)).toBe(true);
    expect(n6.some((x) => x.late)).toBe(true);
  });

  it("N9 has a fall reassessment today; fluids have an entry in error", async () => {
    expect((await byAdmission("ip_risk_assessment", no("N9"))).some((r) => r.kind === "FALL" && r.level === "HIGH")).toBe(true);
    expect((await byAdmission("ip_fluid_entry", no("N6"))).some((r) => r.status === "ENTERED_IN_ERROR")).toBe(true);
  });

  it("the orders: a blood count released, a chest X-ray booked, an urgent test to collect, one cancelled with a reason", async () => {
    const items = await rows(
      `SELECT s.code, i.status::text AS status, i.priority::text AS priority, i.cancel_reason IS NOT NULL AS why, a.admission_no AS no,
              EXISTS (SELECT 1 FROM rad_booking b WHERE b.order_item_id = i.id) AS booked, EXISTS (SELECT 1 FROM lab_result r WHERE r.order_item_id = i.id) AS resulted
         FROM clinical_order_item i JOIN billable_service s ON s.id = i.service_id JOIN admission a ON a.encounter_id = i.encounter_id`,
    );
    const mine = (n) => items.filter((x) => x.no === n);
    expect(mine(no("N6")).find((x) => x.code === "LAB-CBC")).toMatchObject({ resulted: true });
    expect(mine(no("N6")).find((x) => x.code === "RAD-XR-CHEST")).toMatchObject({ booked: true });
    expect(mine(no("N7")).find((x) => x.code === "LAB-CRP")).toMatchObject({ priority: "URGENT", status: "ORDERED", resulted: false });
    expect(mine(no("N7")).find((x) => x.code === "LAB-ESR")).toMatchObject({ status: "CANCELLED", why: true });
  });

  it("nothing in the new rows says demo", async () => {
    const r = await rows(`SELECT 1 FROM ip_round_note_version WHERE coalesce(findings,'')||assessment||plan ILIKE '%demo%' UNION ALL SELECT 1 FROM ip_ews_review WHERE note ILIKE '%demo%' UNION ALL SELECT 1 FROM ip_observation WHERE coalesce(note,'')||coalesce(error_reason,'') ILIKE '%demo%'`);
    expect(r).toEqual([]);
  });
});
