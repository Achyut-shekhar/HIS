// The demo seed checks where it is before it touches anything: pointed at the
// test database, or run with NODE_ENV=production, it makes exactly the guard's
// one query (or none) and writes nothing. A DEMO_PASSWORD that fails the rule
// for a new password stops it before any query. The script refuses an unknown
// argument or a bad DEMO_PASSWORD before it connects anywhere, and never
// prints the DEMO_PASSWORD value.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { verifyPassword } from "#platform/auth/passwords.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { createPrisma } from "#platform/db/client.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { newDemoPassword } from "#platform/seed/demo-staff.js";
import { createTestContext, testDb } from "#test/helpers.js";
import { DEMO_MLC_RECORDS_CASE, DEMO_MLC_REQUEST_NOTE } from "#modules/emergency/index.js";
import { DEMO_PACKAGES, seedDemoPackages } from "#modules/billing/index.js";
import { RECORDS_DEMO_ICD10, RECORDS_DEMO_PROCEDURES, seedDemoRecords } from "#modules/records/index.js";
import { DEMO_CONTROL_REQUESTS, DEMO_DISCHARGE_REQUESTS, DEMO_INSURANCE_REQUESTS, DEMO_RECORD_REQUESTS, DEMO_STAY_END_REQUESTS, seedDemoBillingControls, seedDemoBillingInsurance, seedDemoDischarge, seedDemoHandover, seedDemoIcu, seedDemoOt, seedDemoRecordStays, seedDemoStayEnds } from "#modules/inpatient/index.js";
import { DEMO_CONTRACTS, EXPIRED_BATCH, seedDemoStores } from "#modules/pharmacy/index.js";
import { createHrModule, DEMO_COMPLIANCE_STAFF, DEMO_FACILITIES_STAFF, DEMO_LIFECYCLE_STAFF, DEMO_WORKFORCE_STAFF, demoPunchCsv, seedDemoComplianceStaff, seedDemoFacilitiesStaff, seedDemoLifecycle, seedDemoLifecycleStaff, seedDemoWorkforce, seedDemoWorkforceStaff } from "#modules/hr/index.js";
import { seedDemoCompliance, seedDemoFacilities } from "#modules/facilities/index.js";
import { FEEDBACK_CASES, seedDemoFeedback, seedDemoIncidents } from "#modules/quality/index.js";
import { weightDifference } from "@his/shared/facilities-compliance-rules";
import { complianceReport } from "./modules/facilities/features/cleaning/cleaning.service.js";
import { counts as wasteCountsOf, createHandover } from "./modules/facilities/features/waste/waste.service.js";
import { expired as expiredLicences, getLicence } from "./modules/facilities/features/compliance/licences.service.js";
import { getDuty } from "./modules/facilities/features/compliance/duties.service.js";
import { loadCaller } from "./modules/facilities/internal/facilities-common.js";
import { getRequest, searchSignOff } from "./modules/facilities/features/requests/requests.service.js";
import { searchDue } from "./modules/facilities/features/upkeep/upkeep.service.js";
import { accessEndsAtFor } from "@his/shared/exit-rules";
import { expiredCount } from "./modules/hr/features/renewals/renewals.service.js";
import { staffTraining } from "./modules/hr/features/training/training.service.js";
import { IMPORT_SCOPE, importPunches, search as searchAttendance } from "./modules/hr/features/workforce/attendance.service.js";
import { getRoster, publishRoster } from "./modules/hr/features/workforce/roster.service.js";
import { belowReorderList } from "./modules/pharmacy/features/store-setup/reorder.service.js";
import { demoSeedSummary, printedDemoLogins, runDemoSeed } from "./demo-seed.js";
import { DEMO_LOGIN_CANDIDATES } from "./demo-logins.js";

// The seed runs on a private copy of the test template, never on the worker's shared copy: other files on that worker
// leave patients, visits and stock there, and the demo seed skips a part whose rows already exist (demo patients are
// "present" once any patient was written by the system user), so on the shared copy the result depended on which files
// had run first. The copy is dropped afterwards.
const DC_NOTES = DEMO_DISCHARGE_REQUESTS.map((r) => r.note);
/** The notes of the medical records cases (slice 26): their admissions are checked in their own test. */
const MR_NOTES = [...DEMO_RECORD_REQUESTS.map((r) => r.note), DEMO_MLC_RECORDS_CASE.note];
/** The notes of the billing and insurance cases (slice 27): their admissions are checked in their own test. */
const BI_NOTES = DEMO_INSURANCE_REQUESTS.map((r) => r.note);
/** The notes of the billing controls cases (slice 28): their admissions are checked in their own test. */
const CN_NOTES = DEMO_CONTROL_REQUESTS.map((r) => r.note);
/** The doctors the stores seed may ask as (the one who may order for each admitted patient). */
const DEMO_DOCTORS = ["priya.semwal", "anil.joshi", "rajesh.nautiyal", "surendra.panwar", "girish.negi"];
const PRIVATE_DB = `${process.env.HIS_TEST_DB_NAME || "his_test"}_dseed`;
const TEMPLATE_DB = `${process.env.HIS_TEST_DB_NAME || "his_test"}_tpl`;
const urlFor = (base, db) => {
  const u = new URL(base);
  u.pathname = `/${db}`;
  return u.toString();
};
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
  await admin.query(`GRANT CONNECT ON DATABASE ${PRIVATE_DB} TO his_app, his_report, his_maint, his_patient`);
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

it("runs on its own copy of the test template, not on the worker's shared database", async () => {
  const [{ db }] = await prisma.$queryRaw`SELECT current_database() AS db`;
  expect(db).toBe(PRIVATE_DB);
});

/** The client, recording every property the seed reads from it ($queryRaw, $transaction, user, ...). */
function recording(client) {
  const used = [];
  const proxy = new Proxy(client, {
    get(target, prop) {
      if (typeof prop === "string") used.push(prop);
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { proxy, used };
}

describe("runDemoSeed", () => {
  it("refuses the test database after the guard's one query, before any write", async () => {
    const { proxy, used } = recording(prisma);
    await expect(runDemoSeed({ prisma: proxy, env: { NODE_ENV: "test" } })).rejects.toThrow(/Refusing to seed demo data into "his_test/);
    expect(used).toEqual(["$queryRaw"]);
  });

  it("refuses a production environment without a single query", async () => {
    const { proxy, used } = recording(prisma);
    await expect(runDemoSeed({ prisma: proxy, env: { NODE_ENV: "production" } })).rejects.toThrow(/NODE_ENV/);
    expect(used).toEqual([]);
  });

  it("needs the environment", async () => {
    const { proxy, used } = recording(prisma);
    await expect(runDemoSeed({ prisma: proxy })).rejects.toThrow(TypeError);
    expect(used).toEqual([]);
  });

  it("refuses a DEMO_PASSWORD that fails the rule for a new password without a single query", async () => {
    for (const value of [newDemoPassword().slice(0, 11), ""]) {
      const { proxy, used } = recording(prisma);
      await expect(runDemoSeed({ prisma: proxy, env: { NODE_ENV: "development", DEMO_PASSWORD: value } })).rejects.toThrow(
        /^DEMO_PASSWORD must have 12 to 256 characters, the rule for a new password$/,
      );
      expect(used).toEqual([]);
    }
  });
});

describe("runDemoSeed, run twice", () => {
  class Rollback extends Error {}

  /**
   * A client on `tx` that answers the guard's one query as his_dev (and checks it is that query),
   * and runs every $transaction inline in `tx`, so the whole seed runs, for real, inside `tx` and rolls back.
   */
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

  /** Rows in every table his_app can read. */
  async function rowCounts(tx) {
    // Row-level security (the MLC records) shows each signed-in person their own rows, and the seed's last write sets who that is (slice 34's last step is the quality team's): count as the quality team, always.
    await tx.$executeRaw`SELECT set_config('app.user_id', (SELECT id::text FROM app_user WHERE username = 'garima.rana'), true)`;
    const tables = await tx.$queryRaw`
      SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND has_any_column_privilege(c.oid, 'SELECT')
       ORDER BY 1`;
    const out = {};
    for (const { name } of tables) out[name] = (await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${name}"`))[0].n;
    return out;
  }

  it("the second run adds nothing to any table: no login, patient, service, price or approval request", { timeout: 300_000 }, async () => {
    let first;
    let second;
    let before;
    let after;
    let registrations;
    let clinical;
    let orderCases;
    let labCases;
    let radCases;
    let masterCases;
    let rxCases;
    let dispenseCases;
    let moneyCases;
    let exceptionCases;
    let closeCases;
    let hrCases;
    let billingCases;
    let visitCases;
    let emergencyCases;
    let mergeCases;
    let inpatientCases;
    let apptCases;
    let moreLoginStates;
    let medCases;
    let hoCases;
    await expect(
      withTx(
        prisma,
        { userId: SYSTEM_USER_ID },
        async (tx) => {
          first = await runDemoSeed({ prisma: asDemoDatabase(tx), env: { NODE_ENV: "test" } });
          before = await rowCounts(tx);
          registrations = await tx.$queryRaw`
            SELECT u.username, r.profession::text AS profession, cb.username AS "enteredBy", vb.username AS "verifiedBy",
                   a.status::text AS "requestStatus", a.created_by_id = r.created_by_id AS "requestedByEnterer"
              FROM professional_registration r
              JOIN app_user u ON u.staff_id = r.staff_id
              JOIN app_user cb ON cb.id = r.created_by_id
              JOIN app_user vb ON vb.id = r.verified_by_id
              JOIN approval_request a ON a.kind = 'hr.professional_registration' AND a.subject_id = r.id
             WHERE u.username IN ('anil.joshi', 'sarita.uniyal', 'neha.negi', 'shalini.raturi', 'ritu.kothiyal') AND r.revoked_at IS NULL
             ORDER BY u.username`;
          clinical = await tx.$queryRaw`
            SELECT u.username, ro.code FROM user_role ur JOIN app_user u ON u.id = ur.user_id JOIN role ro ON ro.id = ur.role_id
             WHERE ur.revoked_at IS NULL AND ro.required_profession IS NOT NULL AND u.username IN ('anil.joshi', 'neha.negi', 'sarita.uniyal', 'shalini.raturi', 'ritu.kothiyal') ORDER BY u.username`;
          second = await runDemoSeed({ prisma: asDemoDatabase(tx), env: { NODE_ENV: "test" } });
          after = await rowCounts(tx);
          // The staff later slices added: whether each must change its password, and the hash to check a printed one against.
          moreLoginStates = Object.fromEntries(
            (await tx.$queryRaw`SELECT u.username, u.must_change_password AS "mustChange", u.password_hash AS hash FROM app_user u JOIN staff s ON s.id = u.staff_id
               WHERE s.employee_no BETWEEN 'EMP-1012' AND 'EMP-1046'`).map((r) => [r.username, r]),
          );
          orderCases = await tx.$queryRaw`
            SELECT s.code, i.status::text AS status, e.payer_kind::text AS payer, e.id::text AS enc,
                   EXISTS (SELECT 1 FROM charge c WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = i.id AND c.entry_type = 'REVERSAL') AS reversed,
                   EXISTS (SELECT 1 FROM charge_exception x WHERE x.source_type = 'OPD_ORDER_ITEM' AND x.source_id = i.id) AS unpriced,
                   EXISTS (SELECT 1 FROM receipt_allocation a JOIN charge c ON c.id = a.charge_id WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = i.id) AS paid
              FROM clinical_order_item i JOIN billable_service s ON s.id = i.service_id JOIN encounter e ON e.id = i.encounter_id
             WHERE e.type = 'OPD' ORDER BY e.visit_no, s.code`;
          labCases = {
            samples: Object.fromEntries((await tx.$queryRaw`SELECT status::text AS status, count(*)::int AS n FROM lab_sample s WHERE NOT EXISTS (SELECT 1 FROM encounter e WHERE e.id = s.encounter_id AND e.type = 'EMERGENCY') GROUP BY status`).map((r) => [r.status, r.n])),
            results: Object.fromEntries((await tx.$queryRaw`SELECT r.status::text AS status, count(*)::int AS n FROM lab_result r JOIN clinical_order_item i ON i.id = r.order_item_id WHERE i.encounter_id <> ALL(${first.incidents.encounterIds ?? []}::uuid[]) GROUP BY r.status`).map((r) => [r.status, r.n])),
            flags: Object.fromEntries((await tx.$queryRaw`SELECT v.flag::text AS flag, count(*)::int AS n FROM lab_result_value v JOIN lab_result r ON r.id = v.result_id JOIN clinical_order_item i ON i.id = r.order_item_id WHERE v.flag IS NOT NULL AND i.encounter_id <> ALL(${first.incidents.encounterIds ?? []}::uuid[]) GROUP BY v.flag`).map((r) => [r.flag, r.n])),
            deltas: (await tx.$queryRaw`SELECT count(*)::int AS n FROM lab_result_value WHERE delta`)[0].n,
            definitions: (await tx.$queryRaw`SELECT count(*)::int AS n, count(*) FILTER (WHERE needs_pathologist)::int AS "needPathologist" FROM lab_test_definition`)[0],
            provisional: (await tx.$queryRaw`SELECT count(*)::int AS n FROM lab_range_set WHERE status = 'PROVISIONAL'`)[0].n,
            amended: await tx.$queryRaw`SELECT version_no AS "versionNo", reason FROM lab_report_version WHERE version_no > 1`,
            criticals: await tx.$queryRaw`SELECT closed_how::text AS "closedHow", closed_at IS NULL AS open, flag::text AS flag FROM lab_critical_entry WHERE encounter_id <> ALL(${first.incidents.encounterIds ?? []}::uuid[]) ORDER BY flag`, // slice 34's three potassium values (their own visits) are checked in their own test
            cancelledAfterCollection: (await tx.$queryRaw`SELECT count(*)::int AS n FROM lab_sample_item x JOIN clinical_order_item i ON i.id = x.order_item_id WHERE i.status = 'CANCELLED'`)[0].n,
            inConsultation: await tx.$queryRaw`SELECT st.employee_no AS doctor, count(*)::int AS n FROM encounter e JOIN staff st ON st.id = e.doctor_staff_id WHERE e.status = 'IN_CONSULTATION' AND e.type = 'OPD' GROUP BY st.employee_no`,
            people: await tx.$queryRaw`SELECT DISTINCT u.username, 'collected' AS what FROM lab_sample s JOIN app_user u ON u.id = s.created_by_id
                                        UNION SELECT DISTINCT u.username, 'released' FROM lab_result r JOIN app_user u ON u.id = r.released_by_id ORDER BY 1, 2`,
          };
          radCases = {
            machines: await tx.$queryRaw`SELECT code, modality::text AS modality, active FROM rad_machine ORDER BY code`,
            definitions: await tx.$queryRaw`SELECT s.code, d.modality::text AS modality, v.status::text AS status, v.slot_minutes AS slot, v.uses_contrast AS contrast
                                               FROM rad_definition_version v JOIN rad_study_definition d ON d.id = v.definition_id JOIN billable_service s ON s.id = d.service_id ORDER BY s.code, v.version`,
            bookings: Object.fromEntries((await tx.$queryRaw`SELECT status::text AS status, count(*)::int AS n FROM rad_booking GROUP BY status`).map((r) => [r.status, r.n])),
            reports: await tx.$queryRaw`SELECT version_no AS "versionNo", critical, reason FROM rad_report_version ORDER BY booking_id, version_no`,
            drafts: (await tx.$queryRaw`SELECT count(*)::int AS n FROM rad_report_draft d WHERE NOT EXISTS (SELECT 1 FROM rad_report_version v WHERE v.booking_id = d.booking_id)`)[0].n,
            criticals: await tx.$queryRaw`SELECT closed_how::text AS "closedHow", closed_at IS NULL AS open FROM rad_critical_entry ORDER BY closed_at NULLS LAST`,
            downtime: await tx.$queryRaw`SELECT m.code, x.reason FROM rad_machine_downtime x JOIN rad_machine m ON m.id = x.machine_id`,
            contrastStarts: await tx.$queryRaw`SELECT contrast_creatinine::text AS creatinine, consent_at IS NOT NULL AS consent FROM rad_booking WHERE contrast_creatinine IS NOT NULL`,
            blockedContrast: (await tx.$queryRaw`SELECT count(*)::int AS n FROM rad_booking b JOIN rad_definition_version v ON v.id = b.definition_version_id WHERE v.uses_contrast AND b.status = 'CHECKED_IN' AND b.consent_at IS NOT NULL`)[0].n,
            toBook: (await tx.$queryRaw`SELECT count(*)::int AS n FROM clinical_order_item i JOIN rad_study_definition d ON d.service_id = i.service_id
                                          WHERE i.status = 'ORDERED' AND NOT EXISTS (SELECT 1 FROM rad_booking b WHERE b.order_item_id = i.id AND b.status IN ('BOOKED', 'CHECKED_IN', 'STARTED', 'FINISHED'))`)[0].n,
            urgentToBook: (await tx.$queryRaw`SELECT count(*)::int AS n FROM clinical_order_item i JOIN rad_study_definition d ON d.service_id = i.service_id
                                                WHERE i.status = 'ORDERED' AND i.priority = 'URGENT' AND NOT EXISTS (SELECT 1 FROM rad_booking b WHERE b.order_item_id = i.id)`)[0].n,
            cancelled: await tx.$queryRaw`SELECT cancel_reason AS reason FROM rad_booking WHERE status = 'CANCELLED'`,
            people: await tx.$queryRaw`SELECT DISTINCT u.username, 'booked' AS what FROM rad_booking b JOIN app_user u ON u.id = b.created_by_id
                                        UNION SELECT DISTINCT u.username, 'released' FROM rad_report_version r JOIN app_user u ON u.id = r.released_by_id
                                        UNION SELECT DISTINCT u.username, 'performed' FROM rad_booking b JOIN app_user u ON u.id = b.started_by_id ORDER BY 1, 2`,
            clinicalQuestions: (await tx.$queryRaw`SELECT count(*)::int AS n FROM clinical_order_item i JOIN rad_study_definition d ON d.service_id = i.service_id WHERE char_length(i.note) >= 5`)[0].n,
          };
          masterCases = await tx.$queryRaw`
            SELECT c.kind, c.op, r.status::text AS status, mk.username AS maker, dc.username AS decider
              FROM master_change c JOIN approval_request r ON r.subject_id = c.id AND r.kind = c.kind
              JOIN app_user mk ON mk.id = r.created_by_id LEFT JOIN app_user dc ON dc.id = r.decided_by_id
             ORDER BY c.kind, c.op, r.status, c.created_at`;
          rxCases = await tx.$queryRaw`
            SELECT p.status::text AS status, l.allergy_check::text AS allergy, l.dose_check::text AS dose, i.code,
                   l.allergy_override_reason IS NOT NULL AS "allergyReason", l.dose_override_reason IS NOT NULL AS "doseReason"
              FROM prescription_line l JOIN prescription p ON p.id = l.prescription_id JOIN drug_item i ON i.id = l.item_id
             WHERE NOT EXISTS (SELECT 1 FROM encounter e WHERE e.id = p.encounter_id AND e.type = 'EMERGENCY') ORDER BY i.code, l.dose_check`;
          dispenseCases = await tx.$queryRaw`
            SELECT d.status::text AS status, e.payer_kind::text AS payer,
                   (SELECT count(*)::int FROM dispense_bounce b WHERE b.dispense_id = d.id) AS bounces,
                   (SELECT count(*)::int FROM h1_register h JOIN dispense_line dl ON dl.id = h.dispense_line_id WHERE dl.dispense_id = d.id) AS "h1Rows",
                   EXISTS (SELECT 1 FROM charge c JOIN dispense_line dl ON dl.id = c.source_id
                            WHERE c.source_type = 'PHARMACY_DISPENSE_LINE' AND c.entry_type = 'REVERSAL' AND dl.dispense_id = d.id) AS reversed
              FROM dispense d JOIN encounter e ON e.id = d.encounter_id WHERE e.type = 'OPD' ORDER BY d.status, e.payer_kind, d.created_at, "h1Rows"`;
          const discountRows = await tx.$queryRaw`
            SELECT d.status::text AS status,
                   EXISTS (SELECT 1 FROM receipt_allocation a WHERE a.charge_id = d.charge_id) AS collected
              FROM billing_discount d ORDER BY d.created_at`;
          const refundRows = await tx.$queryRaw`
            SELECT r.status::text AS status, r.refund_no AS no,
                   EXISTS (SELECT 1 FROM charge c JOIN charge x ON x.source_type = c.source_type AND x.source_id = c.source_id AND x.entry_type = 'REVERSAL' WHERE c.id = r.charge_id) AS reversed
              FROM billing_refund r WHERE r.charge_id IS NOT NULL ORDER BY r.created_at`;
          moneyCases = { discounts: discountRows, refunds: refundRows };
          // Slice 10b: each unresolved exception, whether a tariff is in force for its service today (so it can be priced now), and the closed day.
          exceptionCases = await tx.$queryRaw`
            SELECT s.code, x.service_date::text AS "serviceDate", x.resolved_at IS NOT NULL AS resolved,
                   EXISTS (SELECT 1 FROM tariff t WHERE t.service_id = x.service_id AND t.valid_from <= hospital_today()
                              AND (t.valid_to IS NULL OR t.valid_to > hospital_today())) AS "priceToday",
                   e.status::text AS "visitStatus"
              FROM charge_exception x JOIN billable_service s ON s.id = x.service_id JOIN encounter e ON e.id = x.encounter_id
             ORDER BY s.code, x.service_date, e.visit_no`;
          closeCases = await tx.$queryRaw`
            SELECT d.business_date::text AS date, d.session_count AS sessions, d.receipt_count AS receipts, d.counted_cash_paise::text AS counted,
                   d.reason, (SELECT count(*)::int FROM cashier_session s WHERE s.business_date = d.business_date AND s.status = 'CLOSED') AS "closedSessions"
              FROM billing_day_close d`;
          hrCases = {
            staff: await tx.$queryRaw`
              SELECT s.employee_no AS "employeeNo", u.username, s.full_name AS name, s.status::text AS status, d.code AS department,
                     (SELECT string_agg(ro.code, ',' ORDER BY ro.code) FROM user_role ur JOIN role ro ON ro.id = ur.role_id WHERE ur.user_id = u.id AND ur.revoked_at IS NULL) AS roles
                FROM staff s JOIN app_user u ON u.staff_id = s.id LEFT JOIN department d ON d.id = s.department_id
               WHERE s.employee_no ~ '^EMP-10(1[2-7])$' ORDER BY s.employee_no`,
            registrations: await tx.$queryRaw`
              SELECT u.username, r.registration_no AS "registrationNo", r.council, r.verified_at IS NOT NULL AS verified,
                     (r.valid_until - hospital_today())::int AS "daysLeft", cb.username AS "enteredBy"
                FROM professional_registration r JOIN app_user u ON u.staff_id = r.staff_id JOIN app_user cb ON cb.id = r.created_by_id
               WHERE u.username IN ('priya.semwal', 'rajesh.nautiyal', 'sameer.kandari') ORDER BY u.username`,
            privilegedWaiting: await tx.$queryRaw`
              SELECT a.status::text AS status, a.summary, mk.username AS maker
                FROM approval_request a JOIN app_user mk ON mk.id = a.created_by_id
               WHERE a.kind = 'platform.privileged_access' AND a.status = 'PENDING' AND a.summary LIKE '%harish.dhoundiyal%'`,
          };
          billingCases = {
            panels: await tx.$queryRaw`SELECT code, name, payer_type::text AS payer, fallback_to_cash AS fallback FROM price_list ORDER BY code`,
            statuses: await tx.$queryRaw`
              SELECT c.note, a.status::text AS status, a.decision_note AS "decisionNote", mk.username AS maker
                FROM approval_request a JOIN app_user mk ON mk.id = a.created_by_id
                JOIN (SELECT id, note FROM tariff_change UNION ALL SELECT id, note FROM catalogue_change) c ON c.id = a.subject_id
               WHERE a.kind IN ('billing.tariff_change', 'billing.catalogue_change') ORDER BY a.created_at, a.id`,
            scheduled: await tx.$queryRaw`
              SELECT s.code, t.valid_from > hospital_today() AS future, t.valid_to IS NOT DISTINCT FROM t.valid_from AS voided
                FROM tariff t JOIN billable_service s ON s.id = t.service_id WHERE t.valid_from > hospital_today() AND t.doctor_id IS NULL ORDER BY s.code, voided`,
            deactivated: await tx.$queryRaw`SELECT code FROM billable_service WHERE NOT active ORDER BY code`,
            names: await tx.$queryRaw`
              SELECT 1 FROM tariff_change WHERE note ILIKE '%demo%' UNION ALL SELECT 1 FROM catalogue_change WHERE note ILIKE '%demo%'
              UNION ALL SELECT 1 FROM approval_request WHERE decision_note ILIKE '%demo%' OR summary ILIKE '%demo%'
              UNION ALL SELECT 1 FROM price_list WHERE name ILIKE '%demo%' UNION ALL SELECT 1 FROM app_user WHERE username ILIKE '%demo%' OR display_name ILIKE '%demo%'
              UNION ALL SELECT 1 FROM department WHERE name ILIKE '%demo%' UNION ALL SELECT 1 FROM vendor WHERE name ILIKE '%demo%'
              UNION ALL SELECT 1 FROM staff WHERE full_name ILIKE '%demo%'`,
          };
          visitCases = {
            perDoctor: await tx.$queryRaw`
              SELECT st.employee_no AS doctor, d.name AS department, e.status::text AS status, e.visit_type::text AS "visitType", e.payer_kind::text AS payer,
                     pl.code AS list, e.panel_reference IS NOT NULL AS "hasReference", e.token_no IS NOT NULL AS "hasToken", e.cancel_reason, s.code AS service
                FROM encounter e JOIN staff st ON st.id = e.doctor_staff_id JOIN department d ON d.id = e.department_id
                JOIN price_list pl ON pl.id = e.price_list_id JOIN billable_service s ON s.id = e.consultation_service_id
               WHERE (st.employee_no IN ('EMP-1012', 'EMP-1013') OR (st.employee_no = 'EMP-1003' AND s.code IN ('CONS-FOLLOWUP', 'CONS-FREE-FU')))
                 AND NOT EXISTS (SELECT 1 FROM opd_appointment a WHERE a.encounter_id = e.id)
               ORDER BY st.employee_no, e.created_at, e.id`,
            queues: await tx.$queryRaw`
              SELECT st.employee_no AS doctor, e.status::text AS status, count(*)::int AS n
                FROM encounter e JOIN staff st ON st.id = e.doctor_staff_id WHERE e.service_date = hospital_today() GROUP BY 1, 2 ORDER BY 1, 2`,
            modes: await tx.$queryRaw`
              SELECT r.mode::text AS mode, count(*)::int AS n, count(r.reference)::int AS refs FROM receipt r GROUP BY 1 ORDER BY 1`,
            exceptions: await tx.$queryRaw`
              SELECT st.employee_no AS doctor, s.code FROM charge_exception x JOIN billable_service s ON s.id = x.service_id
                JOIN encounter e ON e.id = x.encounter_id JOIN staff st ON st.id = e.doctor_staff_id WHERE st.employee_no IN ('EMP-1012', 'EMP-1013')`,
          };
          emergencyCases = {
            cases: await tx.$queryRaw`
              SELECT c.arrival_mode::text AS mode, p.is_unknown AS "unknown", p.full_name AS name, p.sex::text AS sex, c.is_mlc AS mlc, d.kind::text AS kind,
                     (SELECT t.category::text FROM ed_triage t WHERE t.ed_case_id = c.id ORDER BY t.triaged_at DESC LIMIT 1) AS category,
                     c.first_triaged_at IS NOT NULL AS triaged, doc.username AS doctor, c.departed_at IS NOT NULL AS departed, e.status::text AS status,
                     hospital_date(c.arrived_at)::text AS "arrivedOn", to_char(c.arrived_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS "arrivedAt",
                     d.dues_status::text AS dues, d.dues_paise_at_disposition::text AS "duesPaise", d.brought_dead AS "broughtDead", c.noted_existing_uhid AS noted,
                     (SELECT count(*)::int FROM ed_medication_given m WHERE m.ed_case_id = c.id AND m.outcome = 'GIVEN') AS given,
                     (SELECT count(*)::int FROM ed_medication_given m WHERE m.ed_case_id = c.id AND m.outcome = 'NOT_GIVEN') AS "notGiven"
                FROM ed_case c JOIN encounter e ON e.id = c.encounter_id JOIN patient p ON p.id = c.patient_id
                LEFT JOIN ed_disposition d ON d.ed_case_id = c.id LEFT JOIN app_user doc ON doc.staff_id = e.doctor_staff_id
               ORDER BY c.arrived_at`,
            urgentCbc: await tx.$queryRaw`
              SELECT i.priority::text AS priority, s.status::text AS sample,
                     EXISTS (SELECT 1 FROM receipt_allocation a JOIN charge ch ON ch.id = a.charge_id WHERE ch.source_type = 'OPD_ORDER_ITEM' AND ch.source_id = i.id) AS paid
                FROM clinical_order_item i JOIN encounter e ON e.id = i.encounter_id JOIN lab_sample_item x ON x.order_item_id = i.id JOIN lab_sample s ON s.id = x.sample_id
               WHERE e.type = 'EMERGENCY'`,
            icu: await tx.$queryRaw`
              SELECT r.ward_type::text AS ward, r.status::text AS status, e.type::text AS "encounterType" FROM admission_request r JOIN encounter e ON e.id = r.source_encounter_id WHERE e.type = 'EMERGENCY'`,
            referrals: await tx.$queryRaw`SELECT r.status::text AS status FROM opd_referral r JOIN encounter e ON e.id = r.from_encounter_id WHERE e.type = 'EMERGENCY'`,
            dispenses: await tx.$queryRaw`
              SELECT d.status::text AS status, (SELECT count(*)::int FROM charge c JOIN dispense_line l ON l.id = c.source_id WHERE c.source_type = 'PHARMACY_DISPENSE_LINE' AND l.dispense_id = d.id AND c.entry_type = 'CHARGE'
                       AND NOT EXISTS (SELECT 1 FROM receipt_allocation a WHERE a.charge_id = c.id)) AS "unpaidCharges"
                FROM dispense d JOIN encounter e ON e.id = d.encounter_id WHERE e.type = 'EMERGENCY'`,
            people: await tx.$queryRaw`
              SELECT u.username, s.full_name AS name, (SELECT string_agg(ro.code || coalesce(':' || un.code, ''), ',' ORDER BY ro.code, un.code) FROM user_role ur JOIN role ro ON ro.id = ur.role_id LEFT JOIN unit un ON un.id = ur.unit_id WHERE ur.user_id = u.id AND ur.revoked_at IS NULL) AS roles,
                     (SELECT string_agg(r.profession::text, ',') FROM professional_registration r WHERE r.staff_id = s.id AND r.verified_at IS NOT NULL AND r.revoked_at IS NULL) AS registrations
                FROM staff s JOIN app_user u ON u.staff_id = s.id WHERE s.employee_no ~ '^EMP-10(2[5-9]|3[01])$' ORDER BY s.employee_no`,
            identified: await tx.$queryRaw`
              SELECT p.is_unknown AS "unknown", p.sex::text AS sex, (SELECT count(*)::int FROM patient_revision r WHERE r.patient_id = p.id AND r.reason = 'IDENTIFIED') AS revisions
                FROM patient p JOIN ed_case c ON c.patient_id = p.id WHERE p.full_name = 'Kavya Joshi'`,
            visible: await tx.$queryRaw`
              SELECT 1 FROM ed_case WHERE chief_complaint ILIKE '%demo%' UNION ALL SELECT 1 FROM ed_triage WHERE chief_complaint ILIKE '%demo%'
              UNION ALL SELECT 1 FROM ed_disposition WHERE reason ILIKE '%demo%' UNION ALL SELECT 1 FROM ed_medication_given WHERE coalesce(not_given_reason, '') ILIKE '%demo%'
              UNION ALL SELECT 1 FROM unit WHERE name ILIKE '%demo%' UNION ALL SELECT 1 FROM role WHERE name ILIKE '%demo%'`,
          };
          mergeCases = {
            proposals: await tx.$queryRaw`
              SELECT a.kind, a.status::text AS status, mk.username AS maker, dc.username AS decider, (m.id IS NOT NULL) AS merged, (m.reversed_at IS NOT NULL) AS reversed
                FROM approval_request a JOIN app_user mk ON mk.id = a.created_by_id LEFT JOIN app_user dc ON dc.id = a.decided_by_id
                LEFT JOIN patient_merge m ON m.merge_request_id = a.id
               WHERE a.kind IN ('patients.merge', 'patients.unmerge') ORDER BY a.created_at, a.id`,
            allergyMoved: (await tx.$queryRaw`SELECT count(*)::int AS n FROM patient_merge_moved_row WHERE table_name = 'patient_allergy'`)[0].n,
            noted: (await tx.$queryRaw`SELECT count(*)::int AS n FROM ed_case WHERE noted_existing_uhid IS NOT NULL`)[0].n,
            visible: await tx.$queryRaw`
              SELECT 1 FROM patient_merge_proposal WHERE reason ILIKE '%demo%' UNION ALL SELECT 1 FROM patient_unmerge_proposal WHERE reason ILIKE '%demo%'
              UNION ALL SELECT 1 FROM approval_request WHERE kind LIKE 'patients.%' AND (summary ILIKE '%demo%' OR decision_note ILIKE '%demo%')`,
          };
          // Slice 18: the appointments, by day offset from the database's hospital date.
          apptCases = {
            coordinator: await tx.$queryRaw`
              SELECT u.username, s.full_name AS name, d.name AS designation, ro.code AS role FROM app_user u JOIN staff s ON s.id = u.staff_id
                JOIN designation d ON d.id = s.designation_id JOIN user_role ur ON ur.user_id = u.id AND ur.revoked_at IS NULL JOIN role ro ON ro.id = ur.role_id
               WHERE u.username = 'savita.rawal'`,
            sessions: await tx.$queryRaw`
              SELECT st.employee_no AS doctor, count(*)::int AS n, min(slot_minutes)::int AS minutes, max(per_slot)::int AS "perSlot",
                     count(*) FILTER (WHERE start_time >= '15:00')::int AS evenings, count(*) FILTER (WHERE ended_at IS NOT NULL)::int AS ended
                FROM opd_schedule_session x JOIN staff st ON st.id = x.doctor_staff_id GROUP BY st.employee_no ORDER BY 1`,
            unavailable: await tx.$queryRaw`
              SELECT st.employee_no AS doctor, (u.date - hospital_today())::int AS day, (u.from_time IS NULL) AS "wholeDay"
                FROM opd_doctor_unavailable u JOIN staff st ON st.id = u.doctor_staff_id ORDER BY u.date, 1`,
            byDay: await tx.$queryRaw`
              SELECT (a.date - hospital_today())::int AS day, st.employee_no AS doctor, a.status::text AS status, a.source::text AS source, a.reminder_outcome::text AS reminder,
                     a.cancel_kind::text AS "cancelKind", (a.patient_id IS NULL) AS caller, (a.encounter_id IS NOT NULL) AS visit, (a.rescheduled_from_id IS NOT NULL) AS "isRescheduled",
                     to_char(a.slot_start, 'HH24:MI') AS slot, a.seat::int AS seat, a.slot_capacity::int AS capacity
                FROM opd_appointment a JOIN staff st ON st.id = a.doctor_staff_id ORDER BY a.date, st.employee_no, a.slot_start, a.seat`,
            tokens: await tx.$queryRaw`
              SELECT e.status::text AS status, (e.token_no IS NOT NULL) AS token FROM opd_appointment a JOIN encounter e ON e.id = a.encounter_id WHERE a.date = hospital_today()`,
            toRebook: (await tx.$queryRaw`
              SELECT count(*)::int AS n FROM opd_appointment a WHERE a.status = 'BOOKED' AND a.date > hospital_today() AND NOT EXISTS (
                SELECT 1 FROM opd_schedule_session s
                 WHERE s.doctor_staff_id = a.doctor_staff_id AND s.weekday = extract(isodow FROM a.date)::int AND s.valid_from <= a.date AND (s.valid_to IS NULL OR s.valid_to >= a.date)
                   AND s.start_time <= a.slot_start AND s.end_time > a.slot_start
                   AND NOT EXISTS (SELECT 1 FROM opd_doctor_unavailable u WHERE u.doctor_staff_id = a.doctor_staff_id AND u.date = a.date AND u.withdrawn_at IS NULL AND u.from_time IS NULL))`)[0].n,
            visible: await tx.$queryRaw`
              SELECT 1 FROM opd_doctor_unavailable WHERE reason ILIKE '%demo%' UNION ALL SELECT 1 FROM opd_appointment WHERE cancel_reason ILIKE '%demo%' OR contact_name ILIKE '%demo%'`,
          };
          inpatientCases = {
            admissions: await tx.$queryRaw`
              SELECT a.status::text AS status, a.payer_kind::text AS payer, a.is_emergency AS emergency, ba.code AS bed, ba.state::text AS "bedState",
                     coalesce((SELECT sum(r.amount_paise) FROM receipt r WHERE r.encounter_id = a.encounter_id AND r.kind = 'DEPOSIT'), 0)::text AS deposits,
                     (SELECT count(*)::int FROM deposit_waiver w WHERE w.admission_id = a.id AND w.status = 'PENDING') AS "waitingWaivers",
                     (SELECT count(*)::int FROM deposit_waiver w WHERE w.admission_id = a.id AND w.status = 'APPROVED') AS "approvedWaivers",
                     (SELECT count(*)::int FROM admission_consent c WHERE c.admission_id = a.id) AS consents,
                     (SELECT count(*)::int FROM wristband_print p WHERE p.admission_id = a.id) AS bands
                FROM admission a LEFT JOIN bed_stay s ON s.admission_id = a.id AND s.ended_at IS NULL LEFT JOIN bed ba ON ba.id = s.bed_id
               WHERE NOT EXISTS (SELECT 1 FROM admission_request q WHERE q.id = a.admission_request_id AND q.note = ANY(${DC_NOTES}::text[])) -- slice 24: the discharge cases are checked below
               ORDER BY a.admission_no`,
            beds: await tx.$queryRaw`SELECT state::text AS state, count(*)::int AS n FROM bed GROUP BY 1 ORDER BY 1`,
            bedCount: (await tx.$queryRaw`SELECT count(*)::int AS n FROM bed`)[0].n,
            transfers: await tx.$queryRaw`SELECT status::text AS status, count(*)::int AS n FROM transfer GROUP BY 1 ORDER BY 1`,
            refunds: await tx.$queryRaw`SELECT status::text AS status, count(*)::int AS n FROM billing_refund WHERE charge_id IS NULL AND final_bill_id IS NULL GROUP BY 1`,
            waiverRequests: await tx.$queryRaw`SELECT status::text AS status, count(*)::int AS n FROM approval_request r WHERE kind = 'inpatient.deposit_waiver' AND NOT EXISTS (SELECT 1 FROM deposit_waiver w JOIN admission a ON a.id = w.admission_id JOIN admission_request q ON q.id = a.admission_request_id WHERE w.id = r.subject_id AND q.note = ANY(${DC_NOTES}::text[])) GROUP BY 1 ORDER BY 1`,
            people: await tx.$queryRaw`
              SELECT u.username, (SELECT string_agg(ro.code || coalesce(':' || un.code, ''), ',' ORDER BY un.code) FROM user_role ur JOIN role ro ON ro.id = ur.role_id LEFT JOIN unit un ON un.id = ur.unit_id WHERE ur.user_id = u.id AND ur.revoked_at IS NULL) AS roles
                FROM staff s JOIN app_user u ON u.staff_id = s.id WHERE s.employee_no ~ '^EMP-103[3-5]$' ORDER BY s.employee_no`,
            visible: await tx.$queryRaw`
              SELECT 1 FROM admission WHERE coalesce(cancel_reason, '') ILIKE '%demo%' OR coalesce(panel_reference, '') ILIKE '%demo%' UNION ALL SELECT 1 FROM bed WHERE code ILIKE '%demo%' OR coalesce(blocked_reason, '') ILIKE '%demo%'
              UNION ALL SELECT 1 FROM admission_consent WHERE form_no ILIKE '%demo%' OR coalesce(signer_name, '') ILIKE '%demo%' UNION ALL SELECT 1 FROM transfer WHERE reason ILIKE '%demo%'
              UNION ALL SELECT 1 FROM admission_request WHERE coalesce(note, '') ILIKE '%demo%' UNION ALL SELECT 1 FROM deposit_waiver WHERE reason ILIKE '%demo%'
              UNION ALL SELECT 1 FROM unit WHERE name ILIKE '%demo%' OR code ILIKE '%demo%'`,
          };
          // Slice 20: the medicine cases, keyed by the demo admission request's note and the drug code.
          medCases = {
            orders: await tx.$queryRaw`
              SELECT substr(r.note, 1, 12) AS note, i.code, o.status::text AS status, o.frequency::text AS frequency, o.high_alert AS "highAlert", o.allergy_check::text AS allergy,
                     o.allergy_override_reason AS "allergyReason", o.rejection_reason AS "rejectionReason", o.stop_reason AS "stopReason", o.indication,
                     vu.username AS "verifiedBy", su.username AS "secondBy", ru.username AS "rejectedBy", ou.username AS "orderedBy",
                     (SELECT a.status::text FROM approval_request a WHERE a.kind = 'pharmacy.high_alert_check' AND a.subject_id = o.id) AS "approval",
                     (SELECT count(*)::int FROM ip_med_administration x WHERE x.order_id = o.id AND x.outcome = 'GIVEN') AS given,
                     (SELECT count(*)::int FROM ip_dispense_line l WHERE l.order_id = o.id) AS lines
                FROM ip_med_order o JOIN drug_item i ON i.id = o.item_id JOIN admission ad ON ad.id = o.admission_id JOIN admission_request r ON r.id = ad.admission_request_id
                LEFT JOIN app_user vu ON vu.staff_id = o.verified_by_staff_id LEFT JOIN app_user su ON su.staff_id = o.second_checked_by_staff_id
                LEFT JOIN app_user ru ON ru.staff_id = o.rejected_by_staff_id LEFT JOIN app_user ou ON ou.staff_id = o.ordered_by_staff_id
               ORDER BY r.note, i.code`,
            overrides: await tx.$queryRaw`
              SELECT a.code AS "order", b.code AS other, f.severity::text AS severity, f.override_reason AS reason
                FROM ip_med_order_interaction f JOIN ip_med_order o ON o.id = f.order_id JOIN drug_item a ON a.id = o.item_id
                JOIN ip_med_order p ON p.id = f.other_order_id JOIN drug_item b ON b.id = p.item_id ORDER BY a.code, b.code`,
            returns: await tx.$queryRaw`
              SELECT i.code, x.status::text AS status, x.units, x.reason::text AS reason, x.restocked, x.discarded, x.discard_reason::text AS "discardReason",
                     (SELECT coalesce(sum(c.units), 0)::int FROM charge_credit c WHERE c.return_id = x.id) AS "creditUnits"
                FROM ip_med_return x JOIN ip_dispense_line l ON l.id = x.line_id JOIN drug_item i ON i.id = l.item_id ORDER BY x.units`,
            narcotics: await tx.$queryRaw`
              SELECT i.code, n.quantity, n.uhid IS NOT NULL AS "hasUhid", n.dispense_line_id IS NULL AS "noOpdLine"
                FROM narcotic_register n JOIN drug_item i ON i.id = n.item_id WHERE n.ip_dispense_line_id IS NOT NULL`,
            rakesh: await tx.$queryRaw`
              SELECT s.employee_no AS "employeeNo", s.status::text AS status,
                     (SELECT string_agg(ro.code, ',' ORDER BY ro.code) FROM user_role ur JOIN role ro ON ro.id = ur.role_id WHERE ur.user_id = u.id AND ur.revoked_at IS NULL) AS roles,
                     (SELECT count(*)::int FROM professional_registration r WHERE r.staff_id = s.id AND r.profession::text = 'PHARMACY' AND r.verified_at IS NOT NULL AND r.revoked_at IS NULL
                         AND (r.valid_until IS NULL OR r.valid_until >= hospital_today())) AS "currentRegistrations"
                FROM app_user u JOIN staff s ON s.id = u.staff_id WHERE u.username = 'rakesh.kimothi'`,
            visible: await tx.$queryRaw`
              SELECT 1 FROM ip_med_order WHERE coalesce(instructions, '') ILIKE '%demo%' OR coalesce(indication, '') ILIKE '%demo%' OR coalesce(allergy_override_reason, '') ILIKE '%demo%'
                 OR coalesce(rejection_reason, '') ILIKE '%demo%' OR coalesce(stop_reason, '') ILIKE '%demo%'
              UNION ALL SELECT 1 FROM ip_med_order_interaction WHERE coalesce(override_reason, '') ILIKE '%demo%'
              UNION ALL SELECT 1 FROM ip_med_administration WHERE coalesce(note, '') ILIKE '%demo%' OR coalesce(scan_override_note, '') ILIKE '%demo%' OR coalesce(timing_note, '') ILIKE '%demo%'
              UNION ALL SELECT 1 FROM ip_med_return WHERE coalesce(note, '') ILIKE '%demo%'
              UNION ALL SELECT 1 FROM app_user WHERE username = 'rakesh.kimothi' AND (username ILIKE '%demo%' OR display_name ILIKE '%demo%')
              UNION ALL SELECT 1 FROM staff WHERE employee_no = 'EMP-1038' AND full_name ILIKE '%demo%'
              UNION ALL SELECT 1 FROM professional_registration r JOIN staff s ON s.id = r.staff_id WHERE s.employee_no = 'EMP-1038' AND (r.council ILIKE '%demo%' OR r.registration_no ILIKE '%demo%')`,
          };
          // Slice 21: the nursing handover and diet cases (the planted past needs the owner connection and is checked in its own test below).
          hoCases = {
            people: await tx.$queryRaw`
              SELECT u.username, s.employee_no AS "employeeNo", s.status::text AS status, d.code AS department, de.code AS designation,
                     (SELECT string_agg(ro.code || coalesce(':' || un.code, ''), ',' ORDER BY ro.code, un.code) FROM user_role ur JOIN role ro ON ro.id = ur.role_id LEFT JOIN unit un ON un.id = ur.unit_id WHERE ur.user_id = u.id AND ur.revoked_at IS NULL) AS roles,
                     (SELECT count(*)::int FROM professional_registration r WHERE r.staff_id = s.id AND r.profession::text = 'NURSING' AND r.verified_at IS NOT NULL AND r.revoked_at IS NULL
                         AND (r.valid_until IS NULL OR r.valid_until >= hospital_today())) AS "currentRegistrations"
                FROM app_user u JOIN staff s ON s.id = u.staff_id JOIN department d ON d.id = s.department_id JOIN designation de ON de.id = s.designation_id
               WHERE u.username IN ('kusum.dimri', 'geeta.juyal', 'meena.thapliyal', 'jagdish.bijalwan') ORDER BY s.employee_no`,
            handovers: await tx.$queryRaw`
              SELECT un.code AS unit, h.status, wu.username AS "writer", (SELECT count(*)::int FROM ip_handover_note n WHERE n.handover_id = h.id) AS notes
                FROM ip_handover h JOIN unit un ON un.id = h.unit_id
                LEFT JOIN ip_handover_note n1 ON n1.handover_id = h.id LEFT JOIN app_user wu ON wu.staff_id = n1.written_by_staff_id
               GROUP BY un.code, h.id, h.status, wu.username ORDER BY un.code, h.shift_date, h.id`,
            diet: await tx.$queryRaw`
              SELECT substr(r.note, 1, 12) AS note, o.diet_type AS "dietType", o.modifiers, o.food_preference AS pref, o.status, o.ordered_by_role AS role, ou.username AS "orderedBy",
                     o.energy_kcal AS energy, o.protein_g AS protein, o.nbm_reason AS "nbmReason", o.replaced_by_id IS NOT NULL AS "replaced"
                FROM ip_diet_order o JOIN admission ad ON ad.id = o.admission_id JOIN admission_request r ON r.id = ad.admission_request_id JOIN app_user ou ON ou.staff_id = o.ordered_by_staff_id
               ORDER BY r.note, o.status DESC, o.id`,
            noOrder: await tx.$queryRaw`
              SELECT count(*)::int AS n FROM admission a JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL JOIN bed b ON b.id = st.bed_id JOIN unit u ON u.id = b.unit_id
               WHERE a.status = 'IN_WARD' AND u.code = 'ICU' AND NOT EXISTS (SELECT 1 FROM ip_diet_order o WHERE o.admission_id = a.id)`,
            visible: await tx.$queryRaw`
              SELECT 1 FROM ip_handover_note WHERE situation ILIKE '%demo%' OR coalesce(background, '') ILIKE '%demo%' OR coalesce(assessment, '') ILIKE '%demo%' OR coalesce(recommendation, '') ILIKE '%demo%'
              UNION ALL SELECT 1 FROM ip_handover_addendum WHERE text ILIKE '%demo%'
              UNION ALL SELECT 1 FROM ip_handover WHERE coalesce(accept_comment, '') ILIKE '%demo%' OR coalesce(close_reason, '') ILIKE '%demo%'
              UNION ALL SELECT 1 FROM ip_diet_order WHERE coalesce(instructions, '') ILIKE '%demo%' OR coalesce(food_allergies, '') ILIKE '%demo%' OR coalesce(nbm_reason, '') ILIKE '%demo%'
              UNION ALL SELECT 1 FROM app_user WHERE username IN ('kusum.dimri', 'geeta.juyal', 'meena.thapliyal', 'jagdish.bijalwan') AND (username ILIKE '%demo%' OR display_name ILIKE '%demo%')
              UNION ALL SELECT 1 FROM staff WHERE employee_no BETWEEN 'EMP-1039' AND 'EMP-1042' AND full_name ILIKE '%demo%'
              UNION ALL SELECT 1 FROM department WHERE code IN ('DIETETICS', 'KITCHEN') AND name ILIKE '%demo%'`,
          };
          throw new Rollback();
        },
        { timeoutMs: 300_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);

    expect(first.database).toBe("his_dev");
    // The login screen's demo list (demo-logins.js, decision 0043) is built from the seed's lists, not from a run: it must name
    // exactly the logins the seed prints, in the printed order, each once.
    const printed = printedDemoLogins(first);
    expect(DEMO_LOGIN_CANDIDATES).toEqual([...new Set([...printed.users, ...printed.moreLogins].map((l) => l.username))]);
    expect(first.billing.stages).toEqual({ catalogue: "created", prices: "created", pendingPrices: "created", pendingService: "created", opdServices: "created", opdPrices: "created", orderServices: "created", orderPrices: "created" });
    expect(first.billingExtras.stages).toEqual({
      extraCatalogue: "created",
      extraPrices: "created",
      scheduledRevision: "created",
      scheduledWidal: "created",
      cancelledWidal: "created",
      discontinued: "created",
      rejectedRevision: "created",
    });
    expect(second.billingExtras).toMatchObject({ added: false });

    // Nothing a stakeholder reads says "demo": no note, panel, login, department, vendor or staff name.
    expect(billingCases.names).toEqual([]);
    // All four payer types have a panel; only the TPA falls back to cash.
    expect(billingCases.panels.filter((p) => p.payer !== "CASH").map((p) => [p.code, p.name, p.payer, p.fallback])).toEqual([
      ["CORP-RAJPUR", "Rajpur Engineering Works (employees)", "CORPORATE", false],
      ["GOVT-DAY", "Devbhoomi Arogya Yojana (state scheme)", "GOVT_SCHEME", false],
      ["INS-HIMGIRI", "Himgiri General Insurance", "INSURER", false],
      ["TPA-ALAKNANDA", "Alaknanda Health TPA", "TPA", true],
    ]);
    // Billing 1: two requests waiting, one rejected with its reason, the rest approved; a scheduled price and a cancelled one; a deactivated service.
    const byNote = new Map(billingCases.statuses.map((r) => [r.note, r]));
    expect(byNote.get("Revised lab prices")).toMatchObject({ status: "PENDING", maker: "amit.thapa" });
    expect(byNote.get("New test: Vitamin D (25-hydroxy)")).toMatchObject({ status: "PENDING" });
    expect(byNote.get("General consultation to ₹900")).toMatchObject({ status: "REJECTED", maker: "amit.thapa", decisionNote: expect.stringMatching(/too large/) });
    expect(byNote.get("Scheduled revision of X-ray, ultrasound and ECG prices")).toMatchObject({ status: "APPROVED" });
    expect(billingCases.statuses.filter((r) => r.status === "PENDING")).toHaveLength(2);
    expect(billingCases.scheduled.filter((r) => !r.voided).map((r) => r.code)).toEqual(expect.arrayContaining(["PROC-ECG", "RAD-USG-ABD", "RAD-XR-CHEST"]));
    expect(billingCases.scheduled.filter((r) => r.voided).map((r) => r.code)).toEqual(["LAB-WIDAL"]);
    expect(billingCases.deactivated.map((r) => r.code)).toEqual(["LAB-WIDAL"]);

    // Hospital HR 1-2: the extra staff, each case through the real path.
    expect(hrCases.staff).toEqual([
      { employeeNo: "EMP-1012", username: "priya.semwal", name: "Dr Priya Semwal", status: "ACTIVE", department: "MEDICINE", roles: "doctor" },
      { employeeNo: "EMP-1013", username: "rajesh.nautiyal", name: "Dr Rajesh Nautiyal", status: "ACTIVE", department: "ORTHOPAEDICS", roles: "doctor" },
      { employeeNo: "EMP-1014", username: "sameer.kandari", name: "Dr Sameer Kandari", status: "ACTIVE", department: "MEDICINE", roles: null },
      { employeeNo: "EMP-1015", username: "deepak.gusain", name: "Deepak Gusain", status: "NOTICE", department: "FRONT_OFFICE", roles: "front_office" },
      { employeeNo: "EMP-1016", username: "anita.bhandari", name: "Anita Bhandari", status: "SUSPENDED", department: "ACCOUNTS", roles: "cashier" },
      { employeeNo: "EMP-1017", username: "harish.dhoundiyal", name: "Harish Dhoundiyal", status: "ACTIVE", department: "IT", roles: null },
    ]);
    expect(hrCases.registrations).toEqual([
      { username: "priya.semwal", registrationNo: "UKMC/2018/05290", council: "Uttarakhand Medical Council", verified: true, daysLeft: 45, enteredBy: "pooja.bhatt" },
      { username: "rajesh.nautiyal", registrationNo: "UKMC/2012/02864", council: "Uttarakhand Medical Council", verified: true, daysLeft: expect.any(Number), enteredBy: "pooja.bhatt" },
      { username: "sameer.kandari", registrationNo: "UKMC/2025/07731", council: "Uttarakhand Medical Council", verified: false, daysLeft: expect.any(Number), enteredBy: "pooja.bhatt" },
    ]);
    expect(hrCases.privilegedWaiting).toEqual([{ status: "PENDING", summary: expect.stringContaining("harish.dhoundiyal"), maker: "vikas.chauhan" }]);
    expect(first.extraStaff.staff.map((s) => s.outcome)).toEqual(Array(6).fill("created"));
    expect(second.extraStaff.staff.map((s) => s.outcome)).toEqual(Array(6).fill("kept"));
    expect(second.extraStaff.grants.map((g) => g.outcome)).toEqual(["kept", "kept", "kept", "kept", "waiting"]);

    // Front office and OPD 3-4: three doctors in two departments, every kind of visit and queue state, and cash, card and UPI.
    expect(first.visits).toEqual({ skipped: false, visits: 17, doctors: 3 });
    expect(second.visits).toEqual({ skipped: true });
    const ofDoctor = (employeeNo) => visitCases.perDoctor.filter((v) => v.doctor === employeeNo);
    expect(new Set(visitCases.perDoctor.map((v) => v.department))).toEqual(new Set(["Medicine", "Orthopaedics"]));
    expect(ofDoctor("EMP-1012").filter((v) => v.payer === "PANEL").map((v) => [v.list, v.hasReference]).sort()).toEqual([["INS-HIMGIRI", true], ["TPA-ALAKNANDA", true]]);
    expect(ofDoctor("EMP-1013").filter((v) => v.payer === "PANEL").map((v) => [v.list, v.hasReference]).sort()).toEqual([["CORP-RAJPUR", true], ["GOVT-DAY", true]]);
    expect(ofDoctor("EMP-1012").filter((v) => v.status === "CANCELLED")).toEqual([expect.objectContaining({ cancel_reason: "Patient chose to see another doctor" })]);
    expect(ofDoctor("EMP-1012").filter((v) => v.visitType === "FOLLOW_UP")).toHaveLength(1);
    expect(ofDoctor("EMP-1003").map((v) => [v.service, v.visitType, v.hasToken]).sort()).toEqual([["CONS-FOLLOWUP", "FOLLOW_UP", true], ["CONS-FREE-FU", "FOLLOW_UP", true]]);
    expect(visitCases.exceptions).toEqual([{ doctor: "EMP-1012", code: "CONS-EVENING" }]);
    for (const status of ["WAITING", "IN_CONSULTATION", "COMPLETED"]) {
      expect(visitCases.queues.filter((q) => q.status === status).map((q) => q.doctor)).toEqual(expect.arrayContaining(["EMP-1003", "EMP-1013"]));
    }
    expect(visitCases.modes.map((m) => m.mode)).toEqual(["CARD", "CASH", "UPI"]);
    expect(visitCases.modes.filter((m) => m.mode !== "CASH").every((m) => m.refs === m.n)).toBe(true);
    expect(first.orders).toEqual({ skipped: false, visits: 6, items: 13 });
    // Every case of the slice 10a spec section 6 that today can hold: a discount collected, a discount waiting, a refund at each of its three stages.
    expect(first.money).toEqual({ skipped: false, visits: 5, discounts: 2, refunds: 3 });
    expect(second.money).toEqual({ skipped: true });
    // Slice 10b: the evening consultation's late price, so its exceptions can be priced; the stain still has none; and an earlier day is closed.
    expect(first.latePrice).toBe("created");
    expect(second.latePrice).toBe("kept");
    expect(first.dayClose).toEqual({ skipped: false, businessDate: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) });
    expect(second.dayClose).toEqual({ skipped: true });
    // Three from yesterday (Dr Anil Joshi, who now has a price) and one of today (Dr Priya Semwal, who has none: the evening-clinic exception of the OPD journey).
    expect(exceptionCases.filter((c) => c.code === "CONS-EVENING")).toHaveLength(4);
    expect(exceptionCases.filter((c) => c.code === "CONS-EVENING").every((c) => c.priceToday && !c.resolved)).toBe(true);
    expect(exceptionCases.filter((c) => c.code === "CONS-EVENING").map((c) => c.visitStatus).sort()).toEqual(["NOT_SEEN", "WAITING", "WAITING", "WAITING"]);
    expect(exceptionCases.filter((c) => !c.priceToday).map((c) => c.code)).toContain("LAB-STAIN");
    expect(closeCases).toEqual([{ date: first.dayClose.businessDate, sessions: 1, receipts: 0, counted: "50000", reason: expect.stringContaining("500 short"), closedSessions: 1 }]);
    expect(moneyCases).toEqual({
      discounts: [{ status: "APPROVED", collected: true }, { status: "PENDING", collected: false }],
      refunds: [{ status: "PENDING", reversed: false, no: null }, { status: "APPROVED", reversed: true, no: null }, { status: "PAID", reversed: true, no: expect.stringMatching(/^RF-\d{4}-\d{6}$/) }],
    });
    // Every case of spec section 6 is there: paid and unpaid cash items, panel items, a reversal, a free and two unpriced items.
    // (plus the three paid urine tests of the refund cases: all paid, two of them cancelled and reversed by an approved refund)
    orderCases = orderCases.filter((c) => !first.lab.encounterIds.includes(c.enc) && !first.radiology.encounterIds.includes(c.enc) && !(first.incidents.encounterIds ?? []).includes(c.enc)); // the lab's and radiology's own visits (below) are not the orders seed's
    expect(orderCases).toHaveLength(16);
    expect(orderCases.filter((c) => c.paid)).toHaveLength(6);
    expect(orderCases.filter((c) => c.status === "CANCELLED" && c.reversed && c.code === "LAB-URINE")).toHaveLength(3);
    expect(orderCases.filter((c) => c.unpriced).map((c) => c.code).sort()).toEqual(["LAB-STAIN", "PROC-DRESSING"]);
    expect(orderCases.filter((c) => c.payer === "PANEL")).toHaveLength(3);
    // Slice 11, the laboratory: definitions for every LAB service as PROVISIONAL sets, and a case of every state, made by the people the workflow names.
    expect(first.lab).toMatchObject({ skipped: false, masters: { added: 0, kept: 12 } }); // the setups step ran first (the gate)
    expect(first.setups.lab.masters).toEqual({ added: 12, kept: 0 });
    expect(second.lab).toEqual({ skipped: true });
    expect(labCases.definitions).toEqual({ n: 13, needPathologist: 4 }); // the twelve PROVISIONAL ones and LAB-STAIN, set up by an approval
    expect(labCases.provisional).toBe(12);
    expect(labCases.samples).toMatchObject({ COLLECTED: 2, REJECTED: 1, AWAITING_COLLECTION: 1 });
    expect(labCases.samples.RECEIVED).toBeGreaterThanOrEqual(10);
    expect(labCases.results).toMatchObject({ RESULTED: 1, VERIFIED: 1 });
    expect(labCases.results.RELEASED).toBeGreaterThanOrEqual(7);
    expect(labCases.flags).toMatchObject({ NORMAL: expect.any(Number), HIGH: expect.any(Number), LOW: expect.any(Number), CRITICAL_LOW: 1, CRITICAL_HIGH: 1 });
    expect(labCases.deltas).toBeGreaterThanOrEqual(1);
    expect(labCases.amended).toEqual([{ versionNo: 2, reason: "Transcription error corrected after a re-run" }]);
    expect(labCases.criticals).toEqual([
      { closedHow: "COMMUNICATION", open: false, flag: "CRITICAL_HIGH" },
      { closedHow: null, open: true, flag: "CRITICAL_LOW" },
    ]);
    expect(labCases.cancelledAfterCollection).toBe(1);
    expect(labCases.people).toEqual(expect.arrayContaining([{ username: "suresh.kunwar", what: "collected" }, { username: "shalini.raturi", what: "released" }, { username: "kiran.mamgain", what: "released" }]));
    // Slice 13, the masters: the proposals of the three modules, made and decided by the people the workflow names (the second run adds none).
    const mc = (kind) => masterCases.filter((c) => c.kind === kind).map((c) => `${c.op} ${c.status} ${c.maker}>${c.decider ?? "-"}`).sort();
    expect(mc("lab.test_setup_change")).toEqual([
      "DEFINITION_CREATE APPROVED kiran.mamgain>shalini.raturi", // LAB-STAIN
      "DEFINITION_CREATE PENDING kiran.mamgain>-", // LAB-FERRITIN
      "RANGE_SET APPROVED kiran.mamgain>shalini.raturi", // LAB-FBS, approved as it is
      "RANGE_SET REJECTED kiran.mamgain>shalini.raturi", // LAB-HBA1C
    ]);
    expect(mc("pharmacy.formulary_change")).toEqual([
      "DOSE_RULES APPROVED neha.negi>mahesh.dangwal",
      "GENERIC_UPDATE APPROVED neha.negi>mahesh.dangwal", // slice 29: the rehydration salts become essential
      "ITEM_CREATE APPROVED neha.negi>mahesh.dangwal", // slice 29: Cefepime, outside the formulary (the non-formulary cases)
      "ITEM_CREATE PENDING neha.negi>-",
      "ITEM_UPDATE APPROVED neha.negi>mahesh.dangwal",
      ...Array(6).fill("STOCK_ITEM_CREATE APPROVED neha.negi>mahesh.dangwal"), // the OT store items
      "VENDOR_CREATE PENDING neha.negi>-",
      "VENDOR_UPDATE APPROVED neha.negi>mahesh.dangwal",
    ]);
    expect(mc("radiology.study_setup_change")).toEqual(["VERSION APPROVED hemant.pundir>ritu.kothiyal", "VERSION PENDING hemant.pundir>-"]);
    // Slice 12, radiology: four machines, a PROVISIONAL definition for every imaging service, and a case of every state.
    expect(first.radiology).toMatchObject({ skipped: false, masters: { added: 0, kept: 6, machinesAdded: 0 } });
    expect(first.setups.radiology).toMatchObject({ masters: { added: 6, kept: 0, machinesAdded: 4 }, contrastService: ["created", "created"] });
    expect(second.radiology).toEqual({ skipped: true });
    expect(radCases.machines).toEqual([
      { code: "CT-1", modality: "CT", active: true },
      { code: "MRI-1", modality: "MRI", active: true },
      { code: "USG-1", modality: "ULTRASOUND", active: true },
      { code: "XR-1", modality: "XRAY", active: true },
    ]);
    expect(radCases.definitions).toEqual([
      { code: "RAD-CT-ABD-C", modality: "CT", status: "PROVISIONAL", slot: 20, contrast: true },
      { code: "RAD-CT-HEAD", modality: "CT", status: "PROVISIONAL", slot: 20, contrast: false },
      { code: "RAD-MRI-SPINE", modality: "MRI", status: "PROVISIONAL", slot: 40, contrast: false },
      { code: "RAD-USG-ABD", modality: "ULTRASOUND", status: "PROVISIONAL", slot: 20, contrast: false },
      { code: "RAD-XR-CHEST", modality: "XRAY", status: "PROVISIONAL", slot: 10, contrast: false },
      { code: "RAD-XR-CHEST", modality: "XRAY", status: "APPROVED", slot: 10, contrast: false }, // version 2, approved by the radiologist
      { code: "RAD-XR-KNEE", modality: "XRAY", status: "PROVISIONAL", slot: 10, contrast: false },
    ]);
    expect(radCases.bookings).toMatchObject({ BOOKED: 3, CHECKED_IN: 2, STARTED: 2, CANCELLED: 1 });
    expect(radCases.bookings.NO_SHOW ?? 0).toBe(first.radiology.noShow ? 1 : 0); // marked only once the 08:00 slot has ended: the hour of the run decides
    expect(radCases.bookings.FINISHED).toBe(6); // finished with no report, a draft, normal, critical told, critical open, amended
    expect(radCases.reports.filter((r) => r.versionNo === 2)).toEqual([{ versionNo: 2, critical: false, reason: "An incidental finding added after a second review" }]);
    expect(radCases.reports.filter((r) => r.critical)).toHaveLength(2);
    expect(radCases.drafts).toBe(1);
    expect(radCases.criticals).toEqual([{ closedHow: "COMMUNICATION", open: false }, { closedHow: null, open: true }]);
    expect(radCases.downtime).toEqual([{ code: "USG-1", reason: "Probe calibration by the engineer" }]);
    expect(radCases.contrastStarts).toEqual([{ creatinine: "1.0000", consent: true }]);
    expect(radCases.blockedContrast).toBeGreaterThanOrEqual(1);
    expect(radCases.toBook).toBeGreaterThanOrEqual(3); // waiting for payment, the urgent knee, the ultrasound, the cancelled booking's study
    expect(radCases.urgentToBook).toBe(1);
    expect(radCases.cancelled).toEqual([{ reason: "The patient asked to come another day" }]);
    expect(radCases.people).toEqual(expect.arrayContaining([{ username: "lalit.badoni", what: "booked" }, { username: "hemant.pundir", what: "performed" }, { username: "ritu.kothiyal", what: "released" }]));
    expect(radCases.clinicalQuestions).toBeGreaterThanOrEqual(15);
    // The tidy-up: no doctor has more than one patient in consultation.
    for (const d of labCases.inConsultation) expect(d.n, d.doctor).toBe(1);
    // Every case of the e-prescription spec section 6: clean, no dose rule, allergy override, dose override, cancelled.
    expect(first.prescriptions).toEqual({ skipped: false, visits: 4, prescriptions: 4, lines: 6 });
    expect(rxCases).toEqual([
      { status: "SIGNED", allergy: "MATCH", dose: "IN_RANGE", code: "AMOX-500", allergyReason: true, doseReason: false },
      { status: "SIGNED", allergy: "NONE", dose: "NO_RULE", code: "CEFI-200", allergyReason: false, doseReason: false },
      { status: "SIGNED", allergy: "NONE", dose: "NO_RULE", code: "CET-10", allergyReason: false, doseReason: false },
      { status: "CANCELLED", allergy: "NONE", dose: "IN_RANGE", code: "IBU-400", allergyReason: false, doseReason: false },
      { status: "SIGNED", allergy: "NONE", dose: "NO_RULE", code: "MET-500", allergyReason: false, doseReason: false },
      { status: "SIGNED", allergy: "NONE", dose: "IN_RANGE", code: "PARA-500", allergyReason: false, doseReason: false },
      { status: "SIGNED", allergy: "NONE", dose: "IN_RANGE", code: "PARA-500", allergyReason: false, doseReason: false },
      { status: "SIGNED", allergy: "NONE", dose: "OUT_OF_RANGE", code: "PARA-500", allergyReason: false, doseReason: true },
    ]);
    // Every case of the dispensing spec section 6: due with a bounce, cancelled (charges reversed), paid and handed over, an H1 row, a panel hand-over.
    expect(first.dispenses).toEqual({ skipped: false, dispenses: 5 });
    expect(second.dispenses).toEqual({ skipped: true });
    expect(dispenseCases).toEqual([
      { status: "PREPARED", payer: "CASH", bounces: 1, h1Rows: 0, reversed: false },
      { status: "HANDED_OVER", payer: "CASH", bounces: 0, h1Rows: 0, reversed: false },
      { status: "HANDED_OVER", payer: "CASH", bounces: 0, h1Rows: 1, reversed: false },
      { status: "HANDED_OVER", payer: "PANEL", bounces: 0, h1Rows: 0, reversed: false },
      { status: "CANCELLED", payer: "CASH", bounces: 0, h1Rows: 0, reversed: true },
    ]);
    expect(second.users.map((u) => u.outcome)).toEqual(first.users.map(() => "kept"));
    // The staff later slices added get a printed password like the demo logins' (usable at once; a second run keeps it), all
    // but the HR cases, whose login keeps the one-time password IT's createLogin made and nobody saw.
    const moreLogins = (run) => [run.extraStaff, run.emergencyStaff, run.recordsStaff, run.opdCoordinatorStaff, run.inpatientStaff].flatMap((r) => r.logins);
    expect(moreLogins(first).map((l) => `${l.username} ${l.role}`)).toEqual([
      "priya.semwal doctor", "rajesh.nautiyal doctor",
      "himani.pokhriyal emergency_desk", "bhawna.kandwal emergency_nurse", "rekha.aswal emergency_nurse", "nitin.bahuguna emergency_doctor", "divya.chamoli emergency_doctor", "ashutosh.nainwal head_of_department", "garima.rana quality_team",
      "sarika.pundir medical_records", "rekha.bhandari medical_records", "savita.rawal opd_coordinator",
      "pushpa.bisht ward_nurse", "lalita.rawat ward_nurse", "dharmendra.negi housekeeping",
    ]);
    for (const l of moreLogins(first)) {
      expect(l.outcome, l.username).toBe("created");
      expect(l.password, l.username).toMatch(/^[A-Za-z0-9_-]{20}$/);
      expect(moreLoginStates[l.username].mustChange, l.username).toBe(false);
      expect(await verifyPassword(moreLoginStates[l.username].hash, l.password), l.username).toBe(true);
    }
    expect(moreLogins(second)).toEqual(moreLogins(first).map((l) => ({ username: l.username, role: l.role, outcome: "kept" })));
    for (const hrCase of ["sameer.kandari", "deepak.gusain", "anita.bhandari", "harish.dhoundiyal"]) {
      expect(moreLoginStates[hrCase].mustChange, hrCase).toBe(true);
    }
    // Emergency (slice 14, E7): every case of the workflow, through the real services; a second run added nothing (the row counts above).
    const edBy = (pick) => emergencyCases.cases.filter(pick);
    expect(first.emergency).toMatchObject({ skipped: false });
    expect(second.emergency).toEqual({ skipped: true });
    expect(emergencyCases.cases).toHaveLength(14); // the 13 cases of slice 14 and the one late arrival slice 36 enters to restate a frozen arrivals count
    expect(emergencyCases.visible).toEqual([]);
    expect(first.emergency.cases.map((c) => c.key)).toEqual(["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M"]);
    // The unknown man from the 108 ambulance: RED, with Dr Nitin Bahuguna, MLC, an urgent CBC collected and not paid.
    expect(edBy((c) => c.unknown && c.mode === "AMBULANCE" && c.sex === "MALE")).toEqual([
      expect.objectContaining({ name: "Unknown male, about 35", category: "RED", doctor: "nitin.bahuguna", mlc: true, kind: null, status: "IN_CONSULTATION", departed: false }),
    ]);
    expect(emergencyCases.urgentCbc).toEqual([{ priority: "URGENT", sample: "COLLECTED", paid: false }]);
    // Yellow waiting past its 30 minutes, a green waiting, one not triaged.
    expect(edBy((c) => c.category === "YELLOW" && c.doctor === null && c.kind === null)).toHaveLength(2); // the one past its target, and the unknown woman whose UHID is noted (case M)
    expect(edBy((c) => c.category === "GREEN" && c.doctor === null && c.kind === null)).toHaveLength(2); // the cut hand and the identified woman
    expect(edBy((c) => !c.triaged && c.name === "Mohan Singh Negi")).toHaveLength(1);
    // Each disposition once; the ICU request was taken up by the admission desk (slice 16: ADMITTED)'s list; the referral exists; the LAMA dues are outstanding; brought dead.
    expect(emergencyCases.cases.filter((c) => c.kind).map((c) => c.kind).sort()).toEqual(["ADMIT", "DEATH", "HOME", "LAMA", "OPD", "REFERRED_OUT"]);
    expect(emergencyCases.icu).toEqual([{ ward: "ICU", status: "ADMITTED", encounterType: "EMERGENCY" }]);
    expect(edBy((c) => c.kind === "ADMIT")).toEqual([expect.objectContaining({ departed: false, status: "COMPLETED", category: "RED" })]);
    expect(emergencyCases.referrals).toEqual([{ status: "OPEN" }]);
    expect(edBy((c) => c.kind === "LAMA")).toEqual([expect.objectContaining({ dues: "OUTSTANDING", duesPaise: "100000", departed: true })]);
    expect(edBy((c) => c.kind === "DEATH")).toEqual([expect.objectContaining({ broughtDead: true, departed: true })]);
    expect(edBy((c) => c.kind === "REFERRED_OUT")).toHaveLength(1);
    expect(edBy((c) => c.kind === "HOME")).toEqual([expect.objectContaining({ given: 1, notGiven: 1, departed: true })]);
    // Yesterday 23:40, still with Dr Divya Chamoli.
    expect(edBy((c) => c.arrivedAt === "23:40" && c.arrivedOn < emergencyCases.cases.at(-1).arrivedOn)).toEqual([
      expect.objectContaining({ doctor: "divya.chamoli", kind: null, status: "IN_CONSULTATION", departed: false, mlc: true }),
    ]);
    // The formerly unknown patient is identified once, with its revision; an emergency dispense is handed over with its charges unpaid.
    expect(emergencyCases.identified).toEqual([{ unknown: false, sex: "FEMALE", revisions: 1 }]);
    expect(emergencyCases.dispenses).toEqual([{ status: "HANDED_OVER", unpaidCharges: 2 }]);
    // Slice 15: the merges, through the real services; a second run added nothing (the row counts above). One case notes an existing UHID.
    expect(first.merges).toMatchObject({ skipped: false });
    expect(second.merges).toEqual({ skipped: true });
    expect(first.merges.merges.map((m) => m.state)).toEqual(["waiting", "merged", "reversed", "rejected", "waiting", "merged"]);
    expect(mergeCases.noted).toBeGreaterThanOrEqual(1);
    expect(mergeCases.visible).toEqual([]);
    expect(mergeCases.allergyMoved).toBe(2);
    expect(mergeCases.proposals.map((p) => [p.kind, p.status, p.maker, p.decider]).sort((x, y) => `${x}`.localeCompare(`${y}`))).toEqual([
      ["patients.merge", "APPROVED", "himani.pokhriyal", "sarika.pundir"],
      ["patients.merge", "APPROVED", "kavita.rawat", "sarika.pundir"],
      ["patients.merge", "APPROVED", "kavita.rawat", "sarika.pundir"],
      ["patients.merge", "PENDING", "himani.pokhriyal", null],
      ["patients.merge", "PENDING", "kavita.rawat", null],
      ["patients.merge", "REJECTED", "kavita.rawat", "sarika.pundir"],
      ["patients.unmerge", "APPROVED", "kavita.rawat", "sarika.pundir"],
    ]);
    // Slice 16: the wards, beds and admissions, through the real services; a second run added nothing (the row counts above).
    expect(first.inpatient).toMatchObject({ skipped: false });
    expect(second.inpatient).toEqual({ skipped: true });
    expect(second.admissionRequests).toEqual({ skipped: true });
    // Slice 17: a bed setup and a money setup proposal, both waiting; a second run keeps them.
    expect(first.setupProposals).toEqual({ beds: [{ key: "orthoBeds", outcome: "created", status: "PENDING" }], money: [{ key: "icuMinimum", outcome: "created", status: "PENDING" }] });
    // The census cases back-date stays through the owner connection, which this rolled-back run does not have: skipped, and said so.
    expect(first.census).toEqual({ skipped: true, reason: "NO_OWNER_CONNECTION" });
    expect(second.census).toEqual({ skipped: true, reason: "NO_OWNER_CONNECTION" });
    expect(second.setupProposals).toEqual({ beds: [{ key: "orthoBeds", outcome: "kept", status: "PENDING" }], money: [{ key: "icuMinimum", outcome: "kept", status: "PENDING" }] });
    expect(first.inpatient.admissions.map((a) => [a.key, a.status])).toEqual([
      ["N1", "STARTED"], ["N2", "STARTED"], ["N3", "ALLOTTED"], ["N4", "STARTED"], ["N5", "ALLOTTED"], ["N6", "IN_WARD"], ["N7", "IN_WARD"], ["N9", "IN_WARD"], ["N10", "CANCELLED"], ["R6", "IN_WARD"], ["E", "IN_WARD"],
    ]);
    // Slice 18 (appointments): the coordinator, the sessions and every case of the spec's demo data. Yesterday's rows and the replaced
    // sessions need the owner connection, which this rolled-back run does not have: skipped, and said so.
    expect(apptCases.coordinator).toEqual([{ username: "savita.rawal", name: "Savita Rawal", designation: "OPD Coordinator", role: "opd_coordinator" }]);
    expect(first.opdCoordinatorStaff.logins.map((l) => l.username)).toEqual(["savita.rawal"]);
    expect(first.appointments.history).toEqual({ skipped: true, reason: "NO_OWNER_CONNECTION" });
    expect(second.appointments).toEqual({ skipped: true, history: { skipped: true, reason: "NO_OWNER_CONNECTION" } });
    expect(Object.fromEntries(apptCases.sessions.map((s) => [s.doctor, s]))).toMatchObject({
      "EMP-1003": { n: 7, minutes: 15, perSlot: 1, evenings: 0, ended: 0 },
      "EMP-1012": { n: 13, minutes: 15, perSlot: 1, evenings: 6, ended: 0 },
      "EMP-1013": { n: 7, minutes: 20, perSlot: 2, evenings: 0, ended: 0 },
    });
    expect(apptCases.unavailable).toEqual([
      { doctor: "EMP-1012", day: 2, wholeDay: false },
      { doctor: "EMP-1013", day: 3, wholeDay: true },
    ]);
    const on = (day, doctor) => apptCases.byDay.filter((a) => a.day === day && (doctor === undefined || a.doctor === doctor));
    // Today: Anil three booked (one an unregistered caller by phone) and one checked in; Priya one checked in and one booked; Rajesh a full 2-place slot.
    expect(on(0, "EMP-1003").map((a) => [a.slot, a.status, a.caller, a.source])).toEqual([
      ["10:00", "BOOKED", false, "COUNTER"], ["10:15", "BOOKED", false, "PHONE"], ["10:30", "BOOKED", true, "PHONE"], ["10:45", "CHECKED_IN", false, "COUNTER"],
    ]);
    expect(on(0, "EMP-1012").map((a) => [a.slot, a.status])).toEqual([["10:00", "CHECKED_IN"], ["10:15", "BOOKED"]]);
    expect(on(0, "EMP-1013").map((a) => [a.slot, a.seat, a.capacity])).toEqual([["10:00", 1, 2], ["10:00", 2, 2]]);
    expect(apptCases.tokens).toEqual([{ status: "WAITING", token: true }, { status: "WAITING", token: true }]); // the two checked in have a visit and a token
    // Tomorrow: reminder calls (one reached, one no answer, the rest not called), a follow-up, a cancelled one, a referral.
    expect(on(1, "EMP-1003").filter((a) => a.status === "BOOKED" && a.source !== "FOLLOW_UP").map((a) => a.reminder).sort((x, y) => (x === null) - (y === null) || String(x).localeCompare(String(y)))).toEqual(["NO_ANSWER", "REACHED", null, null, null]);
    expect(on(1).filter((a) => a.source === "FOLLOW_UP")).toHaveLength(1);
    expect(on(1).filter((a) => a.source === "REFERRAL")).toHaveLength(1);
    expect(on(1, "EMP-1012")).toMatchObject([{ status: "CANCELLED", cancelKind: "PATIENT_ASKED" }]);
    // T+2: a rescheduled pair; T+3: two booked for the doctor whose whole day was then blocked, both left to rebook.
    expect(on(2, "EMP-1003").map((a) => [a.slot, a.status, a.cancelKind, a.isRescheduled])).toEqual([["10:00", "CANCELLED", "RESCHEDULED", false], ["10:30", "BOOKED", null, true]]);
    expect(on(3, "EMP-1013").map((a) => a.status)).toEqual(["BOOKED", "BOOKED"]);
    expect(apptCases.toRebook).toBe(2);
    expect(first.appointments.appointments.toRebook).toBe(2);
    expect(apptCases.byDay.filter((a) => a.day < 0)).toEqual([]);
    // No note, reason or name says "demo".
    expect(apptCases.visible).toEqual([]);
    expect(inpatientCases.visible).toEqual([]);
    expect(inpatientCases.bedCount).toBe(32);
    expect(inpatientCases.admissions.filter((a) => a.status === "IN_WARD")).toHaveLength(5);
    expect(inpatientCases.admissions.filter((a) => a.emergency)).toHaveLength(1);
    expect(inpatientCases.admissions.filter((a) => a.payer === "PANEL")).toHaveLength(2);
    expect(inpatientCases.admissions.filter((a) => a.waitingWaivers === 1)).toHaveLength(1);
    expect(inpatientCases.admissions.filter((a) => a.approvedWaivers === 1)).toHaveLength(1);
    expect(inpatientCases.admissions.filter((a) => a.bands >= 2)).toHaveLength(1);
    expect(inpatientCases.admissions.filter((a) => a.status === "CANCELLED" && a.deposits === "500000")).toHaveLength(1);
    expect(inpatientCases.refunds).toEqual([{ status: "PENDING", n: 1 }]);
    expect(inpatientCases.waiverRequests).toEqual([{ status: "APPROVED", n: 1 }, { status: "PENDING", n: 1 }]);
    expect(Object.fromEntries(inpatientCases.transfers.map((x) => [x.status, x.n]))).toEqual({ REQUESTED: 1, BED_HELD: 1, DONE: 1 });
    // Beds in every state the board shows: occupied (five in the wards and two allotted), reserved (held for N4 and for N7's transfer), blocked, to clean (the transfer's old bed) and cleaning.
    expect(Object.fromEntries(inpatientCases.beds.map((x) => [x.state, x.n]))).toMatchObject({ OCCUPIED: 12, RESERVED: 2, BLOCKED: 1, VACANT_DIRTY: 1, CLEANING: 1 });
    expect(inpatientCases.people).toEqual([
      { username: "pushpa.bisht", roles: "ward_nurse:WARD-MED,ward_nurse:WARD-ORTHO" },
      { username: "lalita.rawat", roles: "ward_nurse:HDU,ward_nurse:ICU" },
      { username: "dharmendra.negi", roles: "housekeeping,housekeeping_supervisor" }, // slice 33 adds the second role
    ]);
    // The new logins, each with the role the workflow gives them and a verified registration where the role needs one.
    // Slice 20: the medicine cases, each in its intended state (the charted past needs the owner connection and is checked in its own test below).
    expect(first.medication).toMatchObject({ skipped: false, orders: 10, planted: { skipped: true, reason: "NO_OWNER_CONNECTION" } });
    expect(second.medication).toEqual({ skipped: true, reason: "ALREADY_THERE" });
    expect(medCases.visible).toEqual([]);
    const caseOf = (note) => (note.startsWith("Breathlessne") ? "N6" : note.startsWith("Low oxygen") ? "N7" : "N9");
    const med = Object.fromEntries(medCases.orders.map((o) => [`${caseOf(o.note)}:${o.code}`, o]));
    expect(Object.keys(med).sort()).toEqual(["N6:CET-10", "N6:PARA-500", "N7:CEFTRI-1G", "N7:INSULIN-R", "N7:ONDAN-4INJ", "N9:DICLO-50", "N9:HEPARIN-5K", "N9:IBU-400", "N9:MORPH-10", "N9:PARA-500"]);
    // waiting for verification, untouched
    expect(med["N7:CEFTRI-1G"]).toMatchObject({ status: "PENDING_VERIFY", verifiedBy: null, secondBy: null, orderedBy: "anil.joshi", lines: 0, given: 0 });
    expect(med["N9:HEPARIN-5K"]).toMatchObject({ status: "PENDING_VERIFY", verifiedBy: null, orderedBy: "rajesh.nautiyal" });
    // verified and dispensed
    for (const k of ["N6:PARA-500", "N9:IBU-400", "N7:ONDAN-4INJ"]) expect(med[k]).toMatchObject({ status: "VERIFIED", verifiedBy: "neha.negi", lines: 1 });
    expect(med["N7:ONDAN-4INJ"].frequency).toBe("STAT");
    // high alert: verified by the first pharmacist, waiting for the second, with its pending approval request and nothing dispensed
    expect(med["N7:INSULIN-R"]).toMatchObject({ status: "AWAITING_SECOND_CHECK", highAlert: true, verifiedBy: "neha.negi", secondBy: null, approval: "PENDING", lines: 0 });
    // rejected with its reason, by the pharmacist, with the allergy override carried on the order
    expect(med["N9:DICLO-50"]).toMatchObject({ status: "REJECTED", rejectedBy: "neha.negi", allergy: "MATCH" });
    expect(med["N9:DICLO-50"].rejectionReason).toMatch(/NSAIDs|ibuprofen/);
    expect(med["N9:DICLO-50"].allergyReason).toMatch(/Intolerance/);
    // morphine: second-checked by the other pharmacist (approval approved), dispensed
    expect(med["N9:MORPH-10"]).toMatchObject({ status: "VERIFIED", highAlert: true, verifiedBy: "neha.negi", secondBy: "rakesh.kimothi", approval: "APPROVED", lines: 1, frequency: "SOS" });
    // when needed: given once, with its indication
    expect(med["N9:PARA-500"]).toMatchObject({ status: "VERIFIED", frequency: "SOS", given: 1, lines: 1 });
    expect(med["N9:PARA-500"].indication).toMatch(/Temperature/);
    // the stopped order
    expect(med["N6:CET-10"]).toMatchObject({ status: "STOPPED", stopReason: "Symptoms resolved", lines: 2 });
    // the MAJOR interaction overrides, each with its reason (diclofenac and heparin, each against ibuprofen)
    expect(medCases.overrides.filter((o) => o.severity === "MAJOR").map((o) => `${o.order}>${o.other}`)).toEqual(expect.arrayContaining(["DICLO-50>IBU-400", "HEPARIN-5K>IBU-400"]));
    for (const o of medCases.overrides.filter((x) => x.order === "DICLO-50" || x.order === "HEPARIN-5K")) expect(o.reason).toBeTruthy();
    // the returns: one waiting for the pharmacy's check, one checked with its credit (every returned unit, restocked or discarded)
    expect(medCases.returns).toEqual([
      { code: "CET-10", status: "PENDING_CHECK", units: 2, reason: "ORDER_STOPPED", restocked: null, discarded: null, discardReason: null, creditUnits: 0 },
      { code: "CET-10", status: "CHECKED", units: 3, reason: "ORDER_STOPPED", restocked: 2, discarded: 1, discardReason: "OPENED", creditUnits: 3 },
    ]);
    // the morphine's narcotic register row (a ward line, no OPD line)
    expect(medCases.narcotics).toEqual([{ code: "MORPH-10", quantity: 3, hasUhid: true, noOpdLine: true }]);
    // the second pharmacist: a login with the pharmacist role and a current verified pharmacy registration (and, from slice 29, unit_stores on the PHARMACY unit)
    expect(medCases.rakesh).toEqual([{ employeeNo: "EMP-1038", status: "ACTIVE", roles: "pharmacist,unit_stores", currentRegistrations: 1 }]);
    // Slice 21: the four logins (a verified nursing registration for the two nurses, none for the dietician and the kitchen supervisor), printed passwords like the others.
    expect(first.handoverStaff.logins.map((l) => `${l.username} ${l.role}`)).toEqual(["kusum.dimri nursing_superintendent", "geeta.juyal ward_nurse", "meena.thapliyal dietician", "jagdish.bijalwan kitchen"]);
    for (const l of first.handoverStaff.logins) expect(l.password, l.username).toMatch(/^[A-Za-z0-9_-]{20}$/);
    expect(second.handoverStaff.logins.map((l) => l.outcome)).toEqual(["kept", "kept", "kept", "kept"]);
    expect(hoCases.people).toEqual([
      { username: "kusum.dimri", employeeNo: "EMP-1039", status: "ACTIVE", department: "NURSING", designation: "NURSING_SUPERINTENDENT", roles: "nursing_superintendent", currentRegistrations: 1 },
      { username: "geeta.juyal", employeeNo: "EMP-1040", status: "ACTIVE", department: "NURSING", designation: "WARD_NURSE", roles: "ward_nurse:WARD-MED", currentRegistrations: 1 },
      { username: "meena.thapliyal", employeeNo: "EMP-1041", status: "ACTIVE", department: "DIETETICS", designation: "DIETICIAN", roles: "dietician", currentRegistrations: 0 },
      { username: "jagdish.bijalwan", employeeNo: "EMP-1042", status: "ACTIVE", department: "KITCHEN", designation: "KITCHEN_SUPERVISOR", roles: "kitchen", currentRegistrations: 0 },
    ]);
    // Slice 21: the handover and diet cases. Here (no owner connection) the planted past is skipped: HO1 and HO2 wait for the committed run below, the ICU draft (HO3) and the diet orders are made.
    expect(first.handover).toMatchObject({ skipped: false, handover: { ho12: { skipped: true, reason: "NO_OWNER_CONNECTION" }, ho3: { skipped: false, notes: 1, patients: 2 } }, diet: { a: { skipped: false, words: "Soft, diabetic, low salt, vegetarian" }, b: { skipped: false, history: 2 }, c: { skipped: false, planted: false }, d: { skipped: false, patients: 2 } } });
    expect(second.handover.handover.ho3).toEqual({ skipped: true, reason: "ALREADY_THERE" });
    // Slice 22: without the owner connection OT-A, OT-B and OT-E are made through the services; OT-C and OT-D wait for the committed run.
    expect(first.ot).toMatchObject({ skipped: false, cases: { a: { status: "CONFIRMED" }, b: { status: "BOOKED" }, c: { skipped: true, reason: "NO_OWNER_CONNECTION" }, d: { skipped: true, reason: "NO_OWNER_CONNECTION" }, e: { status: "CANCELLED" } } });
    expect(second.ot.cases).toEqual({ a: { skipped: true, reason: "ALREADY_THERE" }, b: { skipped: true, reason: "ALREADY_THERE" }, c: { skipped: true, reason: "NO_OWNER_CONNECTION" }, d: { skipped: true, reason: "NO_OWNER_CONNECTION" }, e: { skipped: true, reason: "ALREADY_THERE" } });
    // Slice 23: the ICU doctor's login (a verified medical registration, icu_doctor on the HDU and the ICU only) and, without the owner connection, the devices made through
    // the service; the past hourly entries and the removal wait for the committed run. A second run adds nothing.
    expect(first.icuStaff.logins.map((l) => `${l.username} ${l.role}`)).toEqual(["girish.negi icu_doctor"]);
    expect(first.icuStaff.logins[0].password).toMatch(/^[A-Za-z0-9_-]{20}$/);
    expect(second.icuStaff.logins.map((l) => l.outcome)).toEqual(["kept"]);
    expect(first.icu).toMatchObject({
      skipped: false,
      cases: {
        a: { skipped: false, devices: { skipped: false }, entries: { skipped: true, reason: "NO_OWNER_CONNECTION" } },
        b: { skipped: false, devices: { skipped: false }, entries: { skipped: true, reason: "NO_OWNER_CONNECTION" } },
        c: { skipped: true, reason: "NO_OWNER_CONNECTION" },
        d: { skipped: false },
      },
    });
    expect(second.icu.cases.a.devices).toEqual({ skipped: true, reason: "ALREADY_THERE" });
    expect(second.icu.cases.b.devices).toEqual({ skipped: true, reason: "ALREADY_THERE" });
    expect(second.icu.cases.d).toEqual({ skipped: true, reason: "ALREADY_THERE" });
    expect(second.otServices).toEqual(["kept", "kept"]);
    expect(second.handover.diet).toMatchObject({ a: { skipped: true, reason: "ALREADY_THERE" }, b: { skipped: true, reason: "ALREADY_THERE" }, c: { skipped: true, reason: "ALREADY_THERE" } });
    expect(hoCases.visible).toEqual([]);
    expect(hoCases.handovers).toEqual([{ unit: "ICU", status: "DRAFT", writer: "lalita.rawat", notes: 1 }]);
    expect(hoCases.diet).toEqual([
      expect.objectContaining({ note: "Breathlessne", dietType: "SOFT", modifiers: ["DIABETIC", "LOW_SALT"], pref: "VEG", status: "ACTIVE", role: "WARD_NURSE", orderedBy: "pushpa.bisht" }),
      expect.objectContaining({ note: "Low oxygen s", dietType: "NORMAL", modifiers: [], status: "SUPERSEDED", role: "WARD_NURSE", orderedBy: "pushpa.bisht", replaced: true }),
      expect.objectContaining({ note: "Low oxygen s", dietType: "NORMAL", modifiers: ["HIGH_PROTEIN"], pref: "NON_VEG", status: "ACTIVE", role: "DIETICIAN", orderedBy: "meena.thapliyal", energy: 2000, protein: 80, replaced: false }),
      expect.objectContaining({ note: "Planned fixa", dietType: "NIL_BY_MOUTH", nbmReason: "For surgery", status: "ACTIVE", role: "WARD_NURSE" }),
    ]);
    expect(hoCases.noOrder).toEqual([{ n: 2 }]); // the ICU's two patients keep no diet order
    expect(emergencyCases.people).toEqual([
      { username: "himani.pokhriyal", name: "Himani Pokhriyal", roles: "emergency_desk", registrations: null },
      { username: "bhawna.kandwal", name: "Bhawna Kandwal", roles: "emergency_nurse,unit_stores:ED", registrations: "NURSING" },
      { username: "rekha.aswal", name: "Rekha Aswal", roles: "emergency_nurse,unit_stores:ED", registrations: "NURSING" },
      { username: "nitin.bahuguna", name: "Dr Nitin Bahuguna", roles: "emergency_doctor", registrations: "MEDICAL" },
      { username: "divya.chamoli", name: "Dr Divya Chamoli", roles: "emergency_doctor", registrations: "MEDICAL" },
      { username: "ashutosh.nainwal", name: "Dr Ashutosh Nainwal", roles: "head_of_department:ED,head_of_department", registrations: "MEDICAL" },
      { username: "garima.rana", name: "Garima Rana", roles: "quality_team", registrations: null },
    ]);
    // The demo doctor, nurse and pharmacist: registrations entered by pooja.bhatt and verified by meenakshi.dobhal
    // through the engine, then their clinical roles; a second run keeps all of it.
    expect(first.registrations).toEqual([
      { username: "anil.joshi", profession: "MEDICAL", outcome: "verified" },
      { username: "neha.negi", profession: "PHARMACY", outcome: "verified" },
      { username: "sarita.uniyal", profession: "NURSING", outcome: "verified" },
      { username: "shalini.raturi", profession: "MEDICAL", outcome: "verified" },
      { username: "ritu.kothiyal", profession: "MEDICAL", outcome: "verified" },
    ]);
    expect(second.registrations.map((r) => r.outcome)).toEqual(["kept", "kept", "kept", "kept", "kept"]);
    expect(registrations).toEqual([
      { username: "anil.joshi", profession: "MEDICAL", enteredBy: "pooja.bhatt", verifiedBy: "meenakshi.dobhal", requestStatus: "APPROVED", requestedByEnterer: true },
      { username: "neha.negi", profession: "PHARMACY", enteredBy: "pooja.bhatt", verifiedBy: "meenakshi.dobhal", requestStatus: "APPROVED", requestedByEnterer: true },
      { username: "ritu.kothiyal", profession: "MEDICAL", enteredBy: "pooja.bhatt", verifiedBy: "meenakshi.dobhal", requestStatus: "APPROVED", requestedByEnterer: true },
      { username: "sarita.uniyal", profession: "NURSING", enteredBy: "pooja.bhatt", verifiedBy: "meenakshi.dobhal", requestStatus: "APPROVED", requestedByEnterer: true },
      { username: "shalini.raturi", profession: "MEDICAL", enteredBy: "pooja.bhatt", verifiedBy: "meenakshi.dobhal", requestStatus: "APPROVED", requestedByEnterer: true },
    ]);
    expect(first.clinicalGrants).toEqual([
      { username: "anil.joshi", role: "doctor", outcome: "granted" },
      { username: "neha.negi", role: "pharmacist", outcome: "granted" },
      { username: "sarita.uniyal", role: "opd_nurse", outcome: "granted" },
      { username: "shalini.raturi", role: "pathologist", outcome: "granted" },
      { username: "ritu.kothiyal", role: "radiologist", outcome: "granted" },
    ]);
    expect(second.clinicalGrants.map((g) => g.outcome)).toEqual(["kept", "kept", "kept", "kept", "kept"]);
    expect(clinical).toEqual([
      { username: "anil.joshi", code: "doctor" },
      { username: "neha.negi", code: "pharmacist" },
      { username: "ritu.kothiyal", code: "radiologist" },
      { username: "sarita.uniyal", code: "opd_nurse" },
      { username: "shalini.raturi", code: "pathologist" },
    ]);
    expect(second.patients.skipped).toBe(true);
    expect(second.orders).toEqual({ skipped: true });
    expect(second.prescriptions).toEqual({ skipped: true });
    expect(second.billing).toMatchObject({ added: false, stages: { catalogue: "kept", prices: "kept", pendingPrices: "kept", pendingService: "kept", opdServices: "kept", opdPrices: "kept", orderServices: "kept", orderPrices: "kept" } });
    expect(Object.keys(before)).toEqual(expect.arrayContaining(["app_user", "approval_request", "billable_service", "patient", "security_event", "tariff", "user_role"]));
    expect(after).toEqual(before);
  });
});

describe("runDemoSeed, the charted medicine past (committed, with the owner connection)", () => {
  it("plants the doses of the paracetamol order: given on time and late, scan override, held, refused, missed closed, the latest missed still open; the STAT dose is due and unrecorded", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl, patientUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 4 });
    let guardAsked = false;
    const client = new Proxy(seedPrisma, {
      get(target, prop) {
        if (prop === "$queryRaw" && !guardAsked) {
          return () => {
            guardAsked = true;
            return Promise.resolve([{ db: "his_dev", role: "his_app" }]);
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    let result;
    try {
      result = await runDemoSeed({ prisma: client, env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB), PATIENT_DATABASE_URL: urlFor(patientUrl, PRIVATE_DB) } });
      const doses = await seedPrisma.$queryRaw`
        SELECT x.outcome::text AS outcome, x.held_reason AS "heldReason", x.scan_override_reason AS "override", x.timing_reason AS "timingReason", x.wristband_matched AS wristband,
               x.label_matched AS label, x.note, x.scheduled_for IS NOT NULL AS scheduled, x.scheduled_for AS "scheduledFor", x.administered_at AS "administeredAt"
          FROM ip_med_administration x JOIN ip_med_order o ON o.id = x.order_id JOIN drug_item i ON i.id = o.item_id JOIN admission ad ON ad.id = o.admission_id
          JOIN admission_request r ON r.id = ad.admission_request_id
         WHERE i.code = 'PARA-500' AND o.frequency = 'QID' AND r.note LIKE 'Breathlessne%' ORDER BY x.scheduled_for`;
      const [order] = await seedPrisma.$queryRaw`
        SELECT o.start_at < now() - interval '40 hours' AS "beganDaysAgo", o.stop_at > now() AS "stillRunning", o.verified_at < now() - interval '40 hours' AS "verifiedDaysAgo"
          FROM ip_med_order o JOIN drug_item i ON i.id = o.item_id WHERE i.code = 'PARA-500' AND o.frequency = 'QID'`;
      const [stat] = await seedPrisma.$queryRaw`
        SELECT o.status::text AS status, (SELECT count(*)::int FROM ip_med_administration x WHERE x.order_id = o.id) AS recorded
          FROM ip_med_order o JOIN drug_item i ON i.id = o.item_id WHERE i.code = 'ONDAN-4INJ'`;
      expect(result.medication.planted).toMatchObject({ skipped: false });
      expect(result.medication.planted.open).toBeTruthy();
      expect(order).toEqual({ beganDaysAgo: true, stillRunning: true, verifiedDaysAgo: true });
      const by = (f) => doses.filter(f);
      expect(by((d) => d.outcome === "GIVEN" && !d.override && !d.timingReason && d.wristband === true && d.label === true)).toHaveLength(1);
      expect(by((d) => d.outcome === "GIVEN" && d.timingReason === "GIVEN_LATE")).toHaveLength(1);
      expect(by((d) => d.outcome === "GIVEN" && d.override === "SCANNER_NOT_WORKING")).toHaveLength(1);
      expect(by((d) => d.outcome === "HELD" && d.heldReason === "NIL_BY_MOUTH")).toHaveLength(1);
      expect(by((d) => d.outcome === "REFUSED")).toHaveLength(1);
      expect(by((d) => d.outcome === "MISSED" && d.note)).toHaveLength(1);
      expect(doses).toHaveLength(6);
      // the latest closed missed dose has no record at all: it stays open
      expect(doses.some((d) => new Date(d.scheduledFor).toISOString() === new Date(result.medication.planted.open).toISOString())).toBe(false);
      expect(Date.parse(result.medication.planted.open)).toBeGreaterThan(Math.max(...doses.map((d) => Date.parse(d.scheduledFor))));
      // the STAT dose is due now: verified, nothing charted
      expect(stat).toEqual({ status: "VERIFIED", recorded: 0 });
      const text = await seedPrisma.$queryRaw`SELECT 1 FROM ip_med_administration WHERE coalesce(note, '') ILIKE '%demo%' OR coalesce(scan_override_note, '') ILIKE '%demo%' OR coalesce(timing_note, '') ILIKE '%demo%'`;
      expect(text).toEqual([]);
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the handover and diet past (committed, with the owner connection)", () => {
  it("plants the accepted and the not accepted handover, the ended nil by mouth, the earlier order and the kitchen's acknowledgement; a second run adds nothing", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB) };
    const counts = async () => (await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM ip_handover)::int AS h, (SELECT count(*) FROM ip_handover_note)::int AS n, (SELECT count(*) FROM ip_handover_addendum)::int AS a,
        (SELECT count(*) FROM ip_diet_order)::int AS d, (SELECT count(*) FROM ip_kitchen_ack)::int AS k`)[0];
    try {
      // The first committed run happened in the test above: its seed made everything, planting included.
      const handovers = await seedPrisma.$queryRaw`
        SELECT un.code AS unit, h.status, h.shift_date::text AS date, h.shift, su.username AS "submittedBy", au.username AS "acceptedBy", h.accept_comment AS comment,
               h.submitted_at < h.accepted_at AS "acceptedAfter", (SELECT count(*)::int FROM ip_handover_note n WHERE n.handover_id = h.id) AS notes,
               (SELECT count(*)::int FROM ip_handover_addendum d JOIN ip_handover_note n ON n.id = d.note_id WHERE n.handover_id = h.id) AS addenda,
               (SELECT bool_and(n.in_ward_at_submit) FROM ip_handover_note n WHERE n.handover_id = h.id AND h.status <> 'DRAFT') AS "allFrozen"
          FROM ip_handover h JOIN unit un ON un.id = h.unit_id LEFT JOIN app_user su ON su.staff_id = h.submitted_by_staff_id LEFT JOIN app_user au ON au.staff_id = h.accepted_by_staff_id
         ORDER BY un.code, h.submitted_at NULLS FIRST, h.id`;
      expect(handovers.map((h) => [h.unit, h.status, h.submittedBy, h.acceptedBy, h.notes, h.addenda])).toEqual([
        ["ICU", "DRAFT", null, null, 1, 0],
        ["WARD-MED", "ACCEPTED", "pushpa.bisht", "geeta.juyal", 2, 1],
        ["WARD-MED", "SUBMITTED", "pushpa.bisht", null, 2, 0],
      ]);
      const [ho1, ho2] = handovers.filter((h) => h.unit === "WARD-MED");
      expect(ho1.comment).toBe("Received at the bedside");
      expect(ho1.allFrozen).toBe(true);
      expect(ho2.allFrozen).toBe(true);
      // S-3 is older than S-2, both within the three days the flags look back
      expect(`${ho1.date}`.localeCompare(`${ho2.date}`)).toBeLessThanOrEqual(0);
      const diet = await seedPrisma.$queryRaw`
        SELECT substr(r.note, 1, 12) AS note, o.status, o.ordered_at < now() - interval '4 hours' AS "oldOrder", o.nbm_until < now() AS "nbmEnded", o.ordered_at < now() - interval '5 hours' AS "overFive"
          FROM ip_diet_order o JOIN admission ad ON ad.id = o.admission_id JOIN admission_request r ON r.id = ad.admission_request_id ORDER BY r.note, o.ordered_at`;
      expect(diet.find((d) => d.note === "Planned fixa")).toMatchObject({ status: "ACTIVE", nbmEnded: true, overFive: true }); // "Diet to confirm"
      expect(diet.filter((d) => d.note === "Low oxygen s").map((d) => [d.status, d.oldOrder])).toEqual([["SUPERSEDED", true], ["ACTIVE", false]]);
      const [ack] = await seedPrisma.$queryRaw`SELECT (acked_at < now() - interval '170 minutes' AND acked_at > now() - interval '190 minutes') AS "threeHoursAgo", u.username FROM ip_kitchen_ack k JOIN app_user u ON u.staff_id = k.acked_by_staff_id`;
      expect(ack).toEqual({ threeHoursAgo: true, username: "jagdish.bijalwan" });
      const before = await counts();
      expect(before).toEqual({ h: 3, n: 5, a: 1, d: 4, k: 1 });
      const again = await seedDemoHandover(seedPrisma, { env });
      expect(again.handover.ho12).toEqual({ skipped: true, reason: "ALREADY_THERE" });
      expect(again.handover.ho3).toEqual({ skipped: true, reason: "ALREADY_THERE" });
      expect(Object.values(again.diet).filter((x) => x.reason === "ALREADY_THERE").length).toBeGreaterThanOrEqual(4);
      expect(await counts()).toEqual(before);
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the operation theatre cases (committed, with the owner connection)", () => {
  it("makes OT-A to OT-E through the services, the two logins and the OT store; a second run adds nothing and nothing says demo", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB) };
    const counts = async () => (await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM ot_booking)::int AS b, (SELECT count(*) FROM ot_case)::int AS c, (SELECT count(*) FROM ot_item_use)::int AS i,
        (SELECT count(*) FROM ot_pac)::int AS p, (SELECT count(*) FROM ot_procedure_consent)::int AS k, (SELECT count(*) FROM charge WHERE source_type IN ('OT_ITEM_USE', 'OT_PROCEDURE', 'OT_ANAESTHESIA', 'OT_TIME'))::int AS ch,
        (SELECT count(*) FROM stock_ledger WHERE reason IN ('OT_USE', 'OT_USE_CANCEL'))::int AS l, (SELECT count(*) FROM goods_receipt)::int AS g, (SELECT count(*) FROM drug_item)::int AS di`)[0];
    try {
      const rows = await seedPrisma.$queryRaw`
        SELECT b.procedure_text AS proc, b.status::text AS status, t.code AS theatre, b.cancel_reason IS NOT NULL AS "hasReason", (SELECT count(*)::int FROM ot_pac p WHERE p.booking_id = b.id) AS pacs,
               (SELECT count(*)::int FROM ot_procedure_consent k WHERE k.booking_id = b.id AND k.voided_at IS NULL) AS consents, c.status::text AS "caseStatus",
               (SELECT count(*)::int FROM ot_checklist_phase ph WHERE ph.case_id = c.id) AS phases, (SELECT count(*)::int FROM ot_item_use u WHERE u.case_id = c.id AND u.status = 'ACTIVE') AS lines,
               (SELECT count(*)::int FROM ot_item_use u WHERE u.case_id = c.id AND u.serial_no IS NOT NULL) AS serials,
               (SELECT count(*)::int FROM charge x WHERE x.source_type IN ('OT_PROCEDURE', 'OT_ANAESTHESIA', 'OT_TIME') AND x.source_id = c.id) + (SELECT count(*)::int FROM charge_exception e WHERE e.source_type IN ('OT_PROCEDURE', 'OT_ANAESTHESIA', 'OT_TIME') AND e.source_id = c.id) AS "otCharges",
               c.out_ot_at < now() - interval '20 hours' AS "closedYesterday", b.start_at < now() - interval '60 minutes' AS "startedEarlier"
          FROM ot_booking b JOIN ot_theatre t ON t.id = b.theatre_id LEFT JOIN ot_case c ON c.booking_id = b.id ORDER BY b.procedure_text`;
      expect(rows.length).toBe(5);
      const states = rows.map((r) => r.status).sort();
      expect(states).toEqual(["BOOKED", "CANCELLED", "CLOSED", "CONFIRMED", "IN_PROGRESS"]);
      const closed = rows.find((r) => r.status === "CLOSED");
      expect(closed).toMatchObject({ caseStatus: "CLOSED", phases: 3, lines: 9, serials: 5, otCharges: 3, pacs: 1, consents: 1 });
      expect(closed.closedYesterday).toBe(true);
      const running = rows.find((r) => r.status === "IN_PROGRESS");
      expect(running).toMatchObject({ caseStatus: "IN_PROGRESS", phases: 2, otCharges: 0 });
      expect(running.lines).toBe(3);
      expect(running.startedEarlier).toBe(true);
      expect(rows.find((r) => r.status === "CONFIRMED")).toMatchObject({ pacs: 1, consents: 1, caseStatus: null });
      expect(rows.find((r) => r.status === "BOOKED")).toMatchObject({ pacs: 0, consents: 1 });
      expect(rows.find((r) => r.status === "CANCELLED").hasReason).toBe(true);
      // the two logins: verified registrations, the OT nurse on the OT unit
      const logins = await seedPrisma.$queryRaw`
        SELECT u.username, r.code AS role, ur.unit_id IS NOT NULL AS "onUnit", (SELECT count(*)::int FROM professional_registration g WHERE g.staff_id = u.staff_id AND g.verified_at IS NOT NULL) AS verified
          FROM app_user u JOIN user_role ur ON ur.user_id = u.id JOIN role r ON r.id = ur.role_id WHERE u.username IN ('vivek.ghildiyal', 'rajni.maithani') ORDER BY u.username`;
      expect(logins).toEqual([{ username: "rajni.maithani", role: "ot_nurse", onUnit: true, verified: 1 }, { username: "vivek.ghildiyal", role: "anaesthetist", onUnit: false, verified: 1 }]);
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM ot_booking WHERE procedure_text ILIKE '%demo%' OR coalesce(implants_note, '') ILIKE '%demo%' OR coalesce(notes, '') ILIKE '%demo%' OR coalesce(cancel_reason, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM drug_item WHERE kind <> 'DRUG' AND (brand_name ILIKE '%demo%' OR code ILIKE '%demo%'))
             + (SELECT count(*)::int FROM billable_service WHERE code LIKE 'OT-%' AND name ILIKE '%demo%') AS n`;
      expect(demo.n).toBe(0);
      const before = await counts();
      expect(before).toMatchObject({ b: 5, c: 2, i: 12 });
      const again = await seedDemoOt(seedPrisma, { env });
      for (const k of ["a", "b", "c", "d", "e"]) expect(again.cases[k], k).toEqual({ skipped: true, reason: "ALREADY_THERE" });
      expect(await counts()).toEqual(before);
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the ICU cases (committed, with the owner connection)", () => {
  it("makes ICU-A to ICU-D: the devices through the service, the six hourly entries and the overdue one planted, the removed line and the entry in error; the login; a second run adds nothing and nothing says demo", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB) };
    const counts = async () => (await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM ip_device_episode)::int AS d, (SELECT count(*) FROM ip_icu_observation)::int AS i,
        (SELECT count(*) FROM ip_observation WHERE icu_entry)::int AS o, (SELECT count(*) FROM ip_fluid_entry)::int AS f`)[0];
    try {
      // The first committed run happened in the medicine test above: its seed made everything, planting included.
      const patients = await seedPrisma.$queryRaw`
        SELECT a.admission_no AS no, un.code AS unit, a.is_emergency AS "isEmergency",
               (SELECT count(*)::int FROM ip_observation o WHERE o.admission_id = a.id AND o.icu_entry AND o.status = 'ACTIVE') AS active,
               (SELECT count(*)::int FROM ip_observation o WHERE o.admission_id = a.id AND o.icu_entry AND o.status = 'ENTERED_IN_ERROR') AS erred,
               (SELECT max(o.observed_at) FROM ip_observation o WHERE o.admission_id = a.id AND o.icu_entry AND o.status = 'ACTIVE') AS "lastAt",
               (SELECT string_agg(e.kind || ':' || e.status, ',' ORDER BY e.kind, e.status) FROM ip_device_episode e WHERE e.admission_id = a.id) AS devices
          FROM admission a JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL JOIN bed b ON b.id = st.bed_id JOIN unit un ON un.id = b.unit_id
         WHERE a.id IN (SELECT admission_id FROM ip_device_episode) ORDER BY un.code, a.is_emergency DESC, a.admission_no`;
      const e = patients.find((p) => p.unit === "ICU" && p.isEmergency);
      const r6 = patients.find((p) => p.unit === "ICU" && !p.isEmergency);
      const n6 = patients.find((p) => p.unit === "WARD-MED");
      expect(e).toMatchObject({ active: 6, erred: 1, devices: "CENTRAL_LINE:IN_PLACE,CENTRAL_LINE:REMOVED,URINARY_CATHETER:IN_PLACE,VENTILATOR:IN_PLACE" });
      expect(Date.now() - new Date(e.lastAt).getTime()).toBeLessThan(40 * 60_000); // the last one about 30 minutes ago
      expect(r6).toMatchObject({ active: 2, erred: 0, devices: "URINARY_CATHETER:IN_PLACE" });
      const overdueMinutes = (Date.now() - new Date(r6.lastAt).getTime()) / 60_000;
      expect(overdueMinutes).toBeGreaterThan(75); // 2.5 hours: the board says Hourly chart overdue
      expect(n6).toMatchObject({ devices: "URINARY_CATHETER:IN_PLACE" });
      // the in-error entry has its reason and all three rows moved together
      const [bad] = await seedPrisma.$queryRaw`
        SELECT o.error_reason AS reason, i.status AS "icuStatus" FROM ip_observation o JOIN ip_icu_observation i ON i.id = o.id WHERE o.icu_entry AND o.status = 'ENTERED_IN_ERROR'`;
      expect(bad).toEqual({ reason: "Entered on the wrong patient's chart", icuStatus: "ENTERED_IN_ERROR" });
      // the removed line was taken out yesterday, for no longer needed
      const [gone] = await seedPrisma.$queryRaw`SELECT removal_reason AS reason, removed_at < now() AS past, removed_at > now() - interval '2 days' AS recent FROM ip_device_episode WHERE status = 'REMOVED'`;
      expect(gone).toEqual({ reason: "NO_LONGER_NEEDED", past: true, recent: true });
      // the ICU doctor: a verified medical registration, the role on the HDU and the ICU and nowhere else
      const doctor = await seedPrisma.$queryRaw`
        SELECT r.code AS role, string_agg(un.code, ',' ORDER BY un.code) AS units, count(*) FILTER (WHERE ur.unit_id IS NULL)::int AS "hospitalWide",
               (SELECT count(*)::int FROM professional_registration g WHERE g.staff_id = u.staff_id AND g.verified_at IS NOT NULL) AS verified
          FROM app_user u JOIN user_role ur ON ur.user_id = u.id JOIN role r ON r.id = ur.role_id LEFT JOIN unit un ON un.id = ur.unit_id
         WHERE u.username = 'girish.negi' AND ur.revoked_at IS NULL GROUP BY r.code, u.staff_id`;
      expect(doctor).toEqual([{ role: "icu_doctor", units: "HDU,ICU", hospitalWide: 0, verified: 1 }]);
      const [staff] = await seedPrisma.$queryRaw`SELECT s.employee_no AS no, d.code AS department, g.code AS designation FROM staff s JOIN department d ON d.id = s.department_id JOIN designation g ON g.id = s.designation_id WHERE s.employee_no = 'EMP-1045'`;
      expect(staff).toEqual({ no: "EMP-1045", department: "ANAESTHESIOLOGY", designation: "INTENSIVIST" });
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM ip_icu_observation WHERE infusions::text ILIKE '%demo%')
             + (SELECT count(*)::int FROM ip_observation WHERE icu_entry AND (coalesce(error_reason, '') ILIKE '%demo%' OR coalesce(note, '') ILIKE '%demo%'))
             + (SELECT count(*)::int FROM ip_device_episode WHERE coalesce(note, '') ILIKE '%demo%' OR coalesce(removal_reason_note, '') ILIKE '%demo%' OR coalesce(error_reason, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM app_user WHERE username = 'girish.negi' AND (display_name ILIKE '%demo%' OR username ILIKE '%demo%'))
             + (SELECT count(*)::int FROM staff WHERE employee_no = 'EMP-1045' AND full_name ILIKE '%demo%') AS n`;
      expect(demo.n).toBe(0);
      const before = await counts();
      expect(before).toMatchObject({ i: 9 }); // six for ICU-A, two for ICU-B and the one entered in error
      const again = await seedDemoIcu(seedPrisma, { env });
      expect(again.cases.a).toEqual({ skipped: false, devices: { skipped: true, reason: "ALREADY_THERE" }, entries: { skipped: true, reason: "ALREADY_THERE" } });
      expect(again.cases.b).toEqual({ skipped: false, devices: { skipped: true, reason: "ALREADY_THERE" }, entries: { skipped: true, reason: "ALREADY_THERE" } });
      expect(again.cases.c).toEqual({ skipped: true, reason: "ALREADY_THERE" });
      expect(again.cases.d).toEqual({ skipped: true, reason: "ALREADY_THERE" });
      expect(await counts()).toEqual(before);
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the planned discharge cases (committed, no owner connection needed)", () => {
  it("makes DC-A to DC-F through the services: the stage each has reached, the one that left and its bed cleaned; a second run adds nothing and nothing says demo", { timeout: 300_000 }, async () => {
    const { appUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const noteOf = Object.fromEntries(DEMO_DISCHARGE_REQUESTS.map((r) => [r.key, r.note]));
    const caseOf = async (key) =>
      (
        await seedPrisma.$queryRaw`
          SELECT a.id::text AS id, a.encounter_id::text AS "encounterId", a.status::text AS status, e.status::text AS "encounterStatus",
                 (SELECT count(*)::int FROM ip_discharge_advice d WHERE d.admission_id = a.id AND d.status = 'LIVE') AS advice,
                 (SELECT string_agg(v.status, ',' ORDER BY v.version_no) FROM ip_discharge_summary_version v WHERE v.admission_id = a.id) AS summaries,
                 (SELECT string_agg(c.kind, ',' ORDER BY c.kind) FROM ip_discharge_clearance c WHERE c.admission_id = a.id AND c.undone_at IS NULL) AS clearances,
                 (SELECT b.balance_paise::text FROM ip_bill b WHERE b.admission_id = a.id AND b.kind = 'FINAL' AND b.status = 'LIVE') AS "finalBalance",
                 (SELECT string_agg(g.status, ',') FROM ip_gate_pass g WHERE g.admission_id = a.id) AS passes,
                 (SELECT count(*)::int FROM admission_end x WHERE x.admission_id = a.id) AS ends,
                 (SELECT string_agg(k.status || ':' || k.reason, ',') FROM ip_discharge_credit k WHERE k.admission_id = a.id) AS credits,
                 (SELECT count(*)::int FROM billing_refund f JOIN ip_bill b ON b.id = f.final_bill_id WHERE b.admission_id = a.id AND f.status = 'PENDING') AS refunds,
                 (SELECT count(*)::int FROM clinical_order_item i WHERE i.encounter_id = a.encounter_id AND i.status = 'ORDERED' AND NOT EXISTS (SELECT 1 FROM lab_result r WHERE r.order_item_id = i.id AND r.status = 'RELEASED')) AS "unreleased",
                 (SELECT b2.state::text FROM bed b2 JOIN bed_stay s ON s.bed_id = b2.id WHERE s.admission_id = a.id ORDER BY s.started_at DESC LIMIT 1) AS "lastBed"
            FROM admission a JOIN admission_request q ON q.id = a.admission_request_id JOIN encounter e ON e.id = a.encounter_id WHERE q.note = ${noteOf[key]}`
      )[0];
    try {
      const A = await caseOf("DC-A");
      const B = await caseOf("DC-B");
      const C = await caseOf("DC-C");
      const D = await caseOf("DC-D");
      const E = await caseOf("DC-E");
      const F = await caseOf("DC-F");
      expect(A).toMatchObject({ status: "IN_WARD", advice: 1, summaries: "DRAFT", clearances: "NURSING", finalBalance: null, passes: null, ends: 0 });
      expect(B).toMatchObject({ status: "IN_WARD", advice: 1, summaries: "SIGNED", clearances: "NURSING,PHARMACY", passes: null, ends: 0 });
      expect(BigInt(B.finalBalance)).toBeLessThan(0n); // an amount is due
      expect(C).toMatchObject({ status: "ENDED", encounterStatus: "COMPLETED", summaries: "SIGNED", passes: "USED", ends: 1, lastBed: "VACANT_CLEAN" });
      expect(BigInt(C.finalBalance)).toBeLessThan(0n); // the bill's own balance is a snapshot: what was due when it was made ...
      const [{ settled }] = await seedPrisma.$queryRaw`SELECT coalesce(sum(r.amount_paise), 0)::bigint AS settled FROM receipt r WHERE r.kind = 'SETTLEMENT' AND r.encounter_id = ${C.encounterId}::uuid`;
      expect(settled).toBe(-BigInt(C.finalBalance)); // ... and the cash settlement paid exactly that
      expect(D).toMatchObject({ status: "IN_WARD", advice: 1, clearances: "NURSING,PHARMACY", finalBalance: null, unreleased: 1 }); // the final bill is refused: a test to collect
      expect(E).toMatchObject({ status: "IN_WARD", finalBalance: expect.any(String), credits: "PENDING:PAYER_WILL_PAY", passes: null });
      expect(F).toMatchObject({ status: "IN_WARD", refunds: 1, passes: null });
      expect(BigInt(F.finalBalance)).toBeGreaterThan(0n); // the deposit left over, a refund requested
      // The earlier cases are not touched: the six discharge admissions are new ones.
      const [{ n }] = await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM admission a JOIN admission_request q ON q.id = a.admission_request_id WHERE NOT (coalesce(q.note, '') = ANY(${[...DEMO_STAY_END_REQUESTS.map((r) => r.note), DEMO_MLC_REQUEST_NOTE, ...MR_NOTES, ...BI_NOTES, ...CN_NOTES]}::text[]))`; // the stay-end cases (slice 25) are checked in their own test
      expect(n).toBe(17); // N1 to N10 (ten), R6, E and the six discharge cases
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM ip_discharge_summary_version WHERE sections::text ILIKE '%demo%' OR coalesce(frozen::text, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM ip_discharge_advice WHERE coalesce(note, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM ip_discharge_credit WHERE coalesce(note, '') ILIKE '%demo%' OR coalesce(payer_reference, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM admission_request WHERE coalesce(note, '') ILIKE '%demo%') AS n`;
      expect(demo.n).toBe(0);
      const counts = async () => (await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM admission)::int AS a, (SELECT count(*) FROM ip_discharge_advice)::int AS d, (SELECT count(*) FROM ip_bill)::int AS b, (SELECT count(*) FROM ip_gate_pass)::int AS g, (SELECT count(*) FROM receipt)::int AS r`)[0];
      const before = await counts();
      expect(await seedDemoDischarge(seedPrisma, { opd: {} })).toEqual({ skipped: true, reason: "ALREADY_THERE" });
      expect(await counts()).toEqual(before);
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the other ways a stay ends (committed, with the owner connection)", () => {
  it("makes SE-A to SE-G through the services: the end of each, its review, the steps done and open, the planted arrivals; a second run adds nothing and nothing says demo", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB) };
    const noteOf = { ...Object.fromEntries(DEMO_STAY_END_REQUESTS.map((r) => [r.key, r.note])), "SE-D": DEMO_MLC_REQUEST_NOTE };
    const caseOf = async (key) =>
      (
        await seedPrisma.$queryRaw`
          SELECT a.id::text AS id, a.status::text AS "admissionStatus", a.is_emergency AS emergency, r.id::text AS "endId", r.kind, r.status, r.dues_status AS dues, r.event_at AS "eventAt",
                 (SELECT count(*)::int FROM admission_end x WHERE x.admission_id = a.id AND x.end_record_id = r.id) AS ends,
                 (SELECT v.status FROM case_review v WHERE v.end_record_id = r.id) AS review,
                 (SELECT v.due_date::text FROM case_review v WHERE v.end_record_id = r.id) AS "reviewDue",
                 (SELECT v.medico_legal FROM case_review v WHERE v.end_record_id = r.id) AS "reviewMlc",
                 (SELECT v.closed_late FROM case_review v WHERE v.end_record_id = r.id) AS "closedLate",
                 (SELECT count(*)::int FROM case_review_action c JOIN case_review v ON v.id = c.review_id WHERE v.end_record_id = r.id AND c.status = 'DONE') AS "actionsDone",
                 (SELECT count(*)::int FROM case_review_action c JOIN case_review v ON v.id = c.review_id WHERE v.end_record_id = r.id AND c.status = 'OPEN' AND c.due_date < hospital_today()) AS "actionsOverdue",
                 (SELECT count(*)::int FROM ip_discharge_summary_version s WHERE s.admission_id = a.id AND s.status = 'SIGNED') AS summaries,
                 (SELECT count(*)::int FROM ip_death_certificate c WHERE c.end_record_id = r.id) AS certificates,
                 (SELECT d.medico_legal FROM ip_death_detail d WHERE d.end_record_id = r.id) AS "deathMlc",
                 (SELECT d.relatives_recorded_at IS NOT NULL FROM ip_death_detail d WHERE d.end_record_id = r.id) AS relatives,
                 (SELECT d.body_destination FROM ip_death_detail d WHERE d.end_record_id = r.id) AS destination,
                 (SELECT h.handed_to FROM ip_body_handover h WHERE h.end_record_id = r.id) AS "handedTo",
                 (SELECT count(*)::int FROM ip_death_registration g WHERE g.end_record_id = r.id) AS registrar,
                 (SELECT p.deceased_at IS NOT NULL FROM patient p WHERE p.id = a.patient_id) AS deceased,
                 (SELECT t.transport FROM ip_referral_detail t WHERE t.end_record_id = r.id) AS transport,
                 (SELECT x.acknowledged_at IS NOT NULL FROM ip_abscond_detail x WHERE x.end_record_id = r.id) AS acknowledged,
                 (SELECT count(*)::int FROM ip_med_return m WHERE m.admission_id = a.id AND m.status = 'PENDING_CHECK') AS "returnsWaiting",
                 (SELECT b2.state::text FROM bed b2 JOIN bed_stay s ON s.bed_id = b2.id WHERE s.admission_id = a.id ORDER BY s.started_at DESC LIMIT 1) AS "lastBed"
            FROM admission a JOIN admission_request q ON q.id = a.admission_request_id LEFT JOIN ip_end_record r ON r.admission_id = a.id AND r.status IN ('RECORDED', 'ENDED') WHERE q.note = ${noteOf[key]}`
      )[0];
    try {
      const [A, B, C, D, E, F, G1, G2] = [await caseOf("SE-A"), await caseOf("SE-B"), await caseOf("SE-C"), await caseOf("SE-D"), await caseOf("SE-E"), await caseOf("SE-F"), await caseOf("SE-G1"), await caseOf("SE-G2")];
      const [{ today }] = await seedPrisma.$queryRaw`SELECT hospital_today()::text AS today`;
      const inDays = (iso, n) => iso === new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
      expect(A).toMatchObject({ kind: "LAMA", status: "ENDED", admissionStatus: "ENDED", ends: 1, dues: "OUTSTANDING", review: "OPEN", lastBed: "VACANT_DIRTY" });
      expect(inDays(A.reviewDue, 5)).toBe(true); // LAMA signed 2 days ago: due in 5 days
      expect(B).toMatchObject({ kind: "LAMA", status: "RECORDED", admissionStatus: "IN_WARD", ends: 0, review: "OPEN" });
      expect(C).toMatchObject({ kind: "DEATH", status: "ENDED", admissionStatus: "ENDED", certificates: 1, summaries: 1, relatives: true, handedTo: "RELATIVES", registrar: 0, deceased: true, review: "OPEN" });
      expect(inDays(C.reviewDue, 4)).toBe(true); // death 3 days ago
      expect(D).toMatchObject({ kind: "DEATH", status: "ENDED", deathMlc: true, reviewMlc: true, destination: "MORTUARY", handedTo: null, registrar: 0, review: "OPEN" });
      expect(D.emergency).toBe(true); // admitted from the emergency case marked MLC
      expect(E).toMatchObject({ kind: "REFERRED", status: "ENDED", transport: "HOSPITAL_AMBULANCE", summaries: 1, review: "OPEN" });
      expect(inDays(E.reviewDue, 14)).toBe(true);
      expect(F).toMatchObject({ kind: "ABSCONDED", status: "ENDED", ends: 1, acknowledged: false, returnsWaiting: 1 });
      expect(G1).toMatchObject({ kind: "DEATH", review: "CLOSED", closedLate: true, actionsDone: 1, actionsOverdue: 1 });
      expect(G2).toMatchObject({ kind: "LAMA", review: "OPEN" });
      expect(inDays(G2.reviewDue, -2)).toBe(true); // LAMA 9 days ago, due 2 days ago
      // The earlier cases are not touched: eight new admissions on top of the seventeen
      const [{ n }] = await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM admission a JOIN admission_request q ON q.id = a.admission_request_id WHERE NOT (coalesce(q.note, '') = ANY(${[...MR_NOTES, ...BI_NOTES, ...CN_NOTES]}::text[]))`;
      expect(n).toBe(25); // the medical records cases (slice 26) are checked in their own test
      // The emergency dispositions of the emergency seed got their reviews from the backfill or the disposition itself (H LAMA, I brought dead, J referred out)
      const ed = await seedPrisma.$queryRaw`SELECT v.kind, v.brought_dead AS "broughtDead" FROM case_review v WHERE v.ed_disposition_id IS NOT NULL ORDER BY v.kind`;
      expect(ed).toEqual([{ kind: "DEATH", broughtDead: true }, { kind: "LAMA", broughtDead: null }, { kind: "REFERRAL", broughtDead: null }]);
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM ip_lama_detail WHERE reason_text ILIKE '%demo%' OR risks_explained ILIKE '%demo%' OR coalesce(signer_name, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM ip_referral_detail WHERE reason_text ILIKE '%demo%' OR receiving_hospital ILIKE '%demo%' OR accepted_by_name ILIKE '%demo%')
             + (SELECT count(*)::int FROM ip_abscond_detail WHERE search_done ILIKE '%demo%' OR coalesce(relative_name, '') ILIKE '%demo%' OR coalesce(police_not_informed_reason, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM ip_death_detail WHERE coalesce(resuscitation_note, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM case_review WHERE coalesce(findings, '') ILIKE '%demo%' OR coalesce(attendees, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM case_review_action WHERE text ILIKE '%demo%' OR coalesce(done_note, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM admission_request WHERE coalesce(note, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM patient WHERE full_name ILIKE '%demo%') AS n`;
      expect(demo.n).toBe(0);
      const counts = async () => (await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM admission)::int AS a, (SELECT count(*) FROM ip_end_record)::int AS e, (SELECT count(*) FROM case_review)::int AS r, (SELECT count(*) FROM case_review_action)::int AS x, (SELECT count(*) FROM ed_case)::int AS c, (SELECT count(*) FROM ip_med_return)::int AS m`)[0];
      const before = await counts();
      expect(await seedDemoStayEnds(seedPrisma, { env, opd: {}, mlcRequestNote: DEMO_MLC_REQUEST_NOTE })).toEqual({ skipped: true, reason: "ALREADY_THERE" });
      expect(await counts()).toEqual(before);
      expect(await seedDemoStayEnds(seedPrisma, { opd: {} })).toEqual({ skipped: true, reason: "NO_OWNER_CONNECTION" });
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the medical records cases (committed, with the owner connection)", () => {
  it("makes MR-A to MR-G and the releases through the services: the end of each, the record's state, the codes, the changed report, the reopening and the releases; a second run adds nothing and nothing says demo", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB) };
    const requests = [...DEMO_RECORD_REQUESTS.map(({ key, note }) => ({ key, note })), { key: "MR-D", note: DEMO_MLC_RECORDS_CASE.note }];
    const noteOf = Object.fromEntries(requests.map((r) => [r.key, r.note]));
    const caseOf = async (key) =>
      (
        await seedPrisma.$queryRaw`
          SELECT a.id::text AS id, a.status::text AS "admissionStatus", a.is_emergency AS emergency, e.kind::text AS kind, floor(extract(epoch FROM now() - e.ended_at) / 86400)::int AS "endedDaysAgo",
                 (a.started_at < e.ended_at) AS "startedBeforeEnd", c.status AS chart, c.closure_no AS "closureNo", c.retention_class AS class, c.retain_until::text AS "retainUntil", c.file_received_on IS NOT NULL AS received,
                 (SELECT d.icd10_code FROM mrd_chart_diagnosis d WHERE d.chart_id = c.id AND d.role = 'PRINCIPAL' AND d.superseded_at IS NULL) AS principal,
                 (SELECT count(*)::int FROM mrd_chart_diagnosis d WHERE d.chart_id = c.id AND d.role IN ('EXTERNAL_CAUSE', 'UNDERLYING_DEATH') AND d.superseded_at IS NULL) AS "causes",
                 (SELECT count(*)::int FROM mrd_chart_procedure x WHERE x.chart_id = c.id AND x.superseded_at IS NULL) AS procedures,
                 (SELECT count(*)::int FROM mrd_chart_exception x WHERE x.chart_id = c.id) AS exceptions,
                 (SELECT count(*)::int FROM ip_round_note n WHERE n.admission_id = a.id) AS notes,
                 (SELECT count(*)::int FROM ip_discharge_summary_version v WHERE v.admission_id = a.id AND v.status = 'SIGNED') AS summaries,
                 (SELECT count(*)::int FROM ip_death_certificate k JOIN ip_end_record r ON r.id = k.end_record_id WHERE r.admission_id = a.id) AS certificates,
                 (SELECT count(*)::int FROM ip_death_registration g JOIN ip_end_record r ON r.id = g.end_record_id WHERE r.admission_id = a.id) AS registrar,
                 (SELECT bool_or(f.is_mlc) FROM admission_request q2 JOIN ed_case f ON f.encounter_id = q2.source_encounter_id WHERE q2.id = a.admission_request_id) AS "edMlc",
                 (SELECT max(v.version_no) FROM lab_report_version v JOIN lab_result r ON r.id = v.result_id JOIN clinical_order_item i ON i.id = r.order_item_id WHERE i.encounter_id = a.encounter_id) AS "reportVersions",
                 (SELECT bool_or(v.released_at > c.closed_at) FROM lab_report_version v JOIN lab_result r ON r.id = v.result_id JOIN clinical_order_item i ON i.id = r.order_item_id WHERE i.encounter_id = a.encounter_id) AS "changedAfter",
                 (SELECT string_agg(ar.status::text, ',') FROM mrd_chart_reopen_proposal p JOIN approval_request ar ON ar.subject_id = p.id AND ar.kind = 'records.chart_reopen' WHERE p.chart_id = c.id) AS reopen
            FROM admission a JOIN admission_request q ON q.id = a.admission_request_id JOIN admission_end e ON e.admission_id = a.id LEFT JOIN mrd_chart c ON c.admission_id = a.id WHERE q.note = ${noteOf[key]}`
      )[0];
    const releaseOf = async (like) => (await seedPrisma.$queryRaw`SELECT status, needs_ms AS "needsMs", legal_basis AS basis, requester_kind AS requester, id_proof_last4 AS last4, released_at IS NOT NULL AS released, decided_by_staff_id IS NOT NULL AS decided FROM record_release WHERE purpose LIKE ${like}`)[0];
    try {
      const [A, B, C, D, E, F, G] = [await caseOf("MR-A"), await caseOf("MR-B"), await caseOf("MR-C"), await caseOf("MR-D"), await caseOf("MR-E"), await caseOf("MR-F"), await caseOf("MR-G")];
      for (const x of [A, B, C, D, E, F, G]) expect(x).toMatchObject({ admissionStatus: "ENDED", startedBeforeEnd: true });
      expect(A).toMatchObject({ kind: "DISCHARGED", endedDaysAgo: 2, chart: "OPEN", received: true, principal: null, notes: 1, summaries: 1 }); // complete once the file is in, not coded
      expect(B).toMatchObject({ kind: "DISCHARGED", endedDaysAgo: 9, chart: null, notes: 0, summaries: 1 }); // overdue (more than 7 days), no round note, file not received
      expect(C).toMatchObject({ kind: "DEATH", endedDaysAgo: 4, chart: "OPEN", certificates: 1, summaries: 0, registrar: 0, principal: null }); // the death summary never signed
      expect(D).toMatchObject({ kind: "DISCHARGED", endedDaysAgo: 1, emergency: true, edMlc: true, chart: "OPEN", principal: "S06.0", causes: 0 }); // the coding draft has no external cause yet
      expect(E).toMatchObject({ kind: "LAMA", endedDaysAgo: 5, chart: "CLOSED", closureNo: 1, class: "GENERAL", principal: "J18.9", procedures: 1, reportVersions: 2, changedAfter: true });
      expect(E.retainUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(F).toMatchObject({ kind: "LAMA", endedDaysAgo: 6, chart: "CLOSED", principal: "A97.0", reopen: "PENDING" }); // a reopening waits for the medical superintendent
      expect(G).toMatchObject({ kind: "LAMA", endedDaysAgo: 30, chart: "CLOSED", principal: "A09.9" });
      const [{ past }] = await seedPrisma.$queryRaw`SELECT (${G.retainUntil}::date < hospital_today()) AS past`;
      expect(past).toBe(true); // Due for review
      expect((await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM mrd_chart WHERE status = 'CLOSED' AND retain_until < hospital_today()`)[0].n).toBeGreaterThanOrEqual(1);
      // The releases: waiting, approved and waiting to be released, released, refused, and the police requisition waiting for the medical superintendent
      expect(await releaseOf("Own copy of the discharge summary%")).toMatchObject({ status: "REQUESTED", needsMs: false, requester: "PATIENT", basis: "PATIENT_REQUEST", last4: "4821", decided: false });
      expect(await releaseOf("Claim processing%")).toMatchObject({ status: "APPROVED", needsMs: false, requester: "INSURER", basis: "PATIENT_CONSENT", released: false, decided: true });
      expect(await releaseOf("Own copy of the full file%")).toMatchObject({ status: "RELEASED", released: true, decided: true });
      expect(await releaseOf("A relative asked%")).toMatchObject({ status: "REFUSED", requester: "RELATIVE", released: false, decided: true });
      expect(await releaseOf("Investigation of a road accident%")).toMatchObject({ status: "REQUESTED", needsMs: true, requester: "POLICE", basis: "POLICE_REQUISITION", decided: false });
      // each release is on the patient of its case, and the pending ones wait in Approvals (the second officer decided three, the maker was never the checker)
      const own = await seedPrisma.$queryRaw`SELECT r.status, (r.patient_id = a.patient_id) AS "samePatient", ar.status::text AS approval, (ar.decided_by_id IS DISTINCT FROM ar.created_by_id) AS "otherPerson"
          FROM record_release r JOIN record_release_item i ON i.release_id = r.id JOIN admission a ON a.id = i.admission_id JOIN approval_request ar ON ar.id = r.approval_request_id ORDER BY r.number`;
      expect(own.map((r) => r.samePatient)).toEqual([true, true, true, true, true]);
      expect(own.map((r) => r.approval)).toEqual(["PENDING", "APPROVED", "APPROVED", "REJECTED", "PENDING"]);
      expect(own.filter((r) => r.approval !== "PENDING").every((r) => r.otherPerson)).toBe(true);
      // The code lists hold only real ICD-10 codes of the shape, the injury and external cause ranges, and the local procedures
      const codes = await seedPrisma.$queryRaw`SELECT code, title FROM icd10_code WHERE code = ANY(${RECORDS_DEMO_ICD10.map((c) => c.code)}::text[]) ORDER BY code`;
      expect(codes).toEqual(RECORDS_DEMO_ICD10.map((c) => ({ code: c.code, title: c.title })));
      expect(RECORDS_DEMO_ICD10.some((c) => /^S/.test(c.code))).toBe(true);
      expect(RECORDS_DEMO_ICD10.some((c) => /^V/.test(c.code))).toBe(true);
      expect((await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM procedure_code WHERE system = 'LOCAL'`)[0].n).toBe(RECORDS_DEMO_PROCEDURES.length);
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM record_release WHERE purpose ILIKE '%demo%' OR requester_name ILIKE '%demo%' OR coalesce(relation, '') ILIKE '%demo%' OR coalesce(evidence_reference, '') ILIKE '%demo%' OR coalesce(decision_note, '') ILIKE '%demo%' OR coalesce(received_by, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM mrd_chart_exception WHERE reason ILIKE '%demo%')
             + (SELECT count(*)::int FROM mrd_chart_reopen_proposal WHERE reason ILIKE '%demo%')
             + (SELECT count(*)::int FROM procedure_code WHERE title ILIKE '%demo%' OR code ILIKE '%demo%')
             + (SELECT count(*)::int FROM icd10_code WHERE code = ANY(${RECORDS_DEMO_ICD10.map((c) => c.code)}::text[]) AND title ILIKE '%demo%')
             + (SELECT count(*)::int FROM admission_request WHERE note = ANY(${MR_NOTES}::text[]) AND note ILIKE '%demo%')
             + (SELECT count(*)::int FROM ip_round_note_version WHERE assessment ILIKE '%demo%' OR plan ILIKE '%demo%')
             + (SELECT count(*)::int FROM patient WHERE full_name ILIKE '%demo%') AS n`;
      expect(demo.n).toBe(0);
      // A second run adds nothing
      const counts = async () =>
        (
          await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM admission)::int AS a, (SELECT count(*) FROM ed_case)::int AS ed, (SELECT count(*) FROM patient)::int AS p, (SELECT count(*) FROM mrd_chart)::int AS c, (SELECT count(*) FROM mrd_chart_event)::int AS ev,
                 (SELECT count(*) FROM mrd_chart_exception)::int AS x, (SELECT count(*) FROM mrd_chart_diagnosis)::int AS d, (SELECT count(*) FROM mrd_chart_procedure)::int AS pr, (SELECT count(*) FROM mrd_chart_reopen_proposal)::int AS rp,
                 (SELECT count(*) FROM record_release)::int AS r, (SELECT count(*) FROM record_release_item)::int AS ri, (SELECT count(*) FROM approval_request)::int AS ar, (SELECT count(*) FROM lab_report_version)::int AS lv,
                 (SELECT count(*) FROM icd10_code)::int AS icd, (SELECT count(*) FROM procedure_code)::int AS pc, (SELECT count(*) FROM admission_end)::int AS e`
        )[0];
      const before = await counts();
      expect(await seedDemoRecordStays(seedPrisma, { env, opd: {}, wardLab: async () => {}, mlcRequestNote: DEMO_MLC_RECORDS_CASE.note })).toEqual({ skipped: true, reason: "ALREADY_THERE" });
      const again = await seedDemoRecords(seedPrisma, { env, requests });
      expect(again.skipped).toBe(false);
      expect(again.cases.every((c) => c.skipped)).toBe(true);
      expect(again.releases.every((r) => r.skipped)).toBe(true);
      expect(await counts()).toEqual(before);
      expect(await seedDemoRecordStays(seedPrisma, { opd: {} })).toEqual({ skipped: true, reason: "NO_OWNER_CONNECTION" });
      expect(await seedDemoRecords(seedPrisma, { requests })).toEqual({ skipped: true, reason: "NO_OWNER_CONNECTION" });
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the billing and insurance cases (committed, with the owner connection)", () => {
  it("makes PK-A, PK-B, INS-A to INS-G and PAY-A through the services: the packages, the step each case has reached, the planted past, the upload days; a second run adds nothing and nothing says demo", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB) };
    const noteOf = Object.fromEntries(DEMO_INSURANCE_REQUESTS.map((r) => [r.key, r.note]));
    const caseOf = async (key) =>
      (
        await seedPrisma.$queryRaw`
          SELECT a.id::text AS id, a.status::text AS "admissionStatus", pl.code AS list, pl.payer_type::text AS "payerType", e.payer_kind::text AS "payerKind", c.id::text AS "caseId", c.status AS "caseStatus", c.version AS "caseVersion",
                 floor(extract(epoch FROM now() - c.status_since) / 3600)::int AS "statusHoursAgo", c.approved_paise::text AS approved, c.final_approved_paise::text AS "finalApproved",
                 (SELECT string_agg(x.kind, ',' ORDER BY x.seq) FROM ins_case_event x WHERE x.case_id = c.id) AS steps,
                 (SELECT floor(extract(epoch FROM now() - x.occurred_at) / 3600)::int FROM ins_case_event x WHERE x.case_id = c.id AND x.kind = 'PREAUTH_SENT') AS "preauthHoursAgo",
                 (SELECT floor(extract(epoch FROM now() - x.occurred_at) / 86400)::int FROM ins_case_event x WHERE x.case_id = c.id AND x.kind = 'CLAIM_SUBMITTED') AS "claimDaysAgo",
                 (SELECT count(*)::int FROM ins_case_eligibility x WHERE x.case_id = c.id AND x.consent_signed_on IS NOT NULL AND char_length(x.id_proof_last4) = 4) AS eligibility,
                 (SELECT count(*)::int FROM record_release r WHERE r.ins_case_id = c.id AND r.origin = 'INSURANCE' AND r.status = 'RELEASED') AS releases,
                 admission_net_charges_paise(a.id)::text AS net, admission_balance_paise(a.id)::text AS balance,
                 (SELECT string_agg(k.status || ':' || k.reason, ',') FROM ip_discharge_credit k WHERE k.admission_id = a.id) AS credits,
                 (SELECT string_agg(g.status, ',') FROM ip_gate_pass g WHERE g.admission_id = a.id) AS passes,
                 (SELECT floor(extract(epoch FROM now() - x.ended_at) / 86400)::int FROM admission_end x WHERE x.admission_id = a.id) AS "endedDaysAgo",
                 (SELECT floor(extract(epoch FROM now() - g.issued_at) / 86400)::int FROM ip_gate_pass g WHERE g.admission_id = a.id) AS "passDaysAgo",
                 (SELECT string_agg(b.kind || ':' || b.status, ',' ORDER BY b.created_at) FROM ip_bill b WHERE b.admission_id = a.id) AS bills,
                 (SELECT p.status || ':' || bp.code || ':' || p.price_paise::text FROM ip_admission_package p JOIN billing_package bp ON bp.id = p.package_id WHERE p.admission_id = a.id) AS package,
                 (SELECT sum(b.covered_paise)::text FROM ip_bill b WHERE b.admission_id = a.id AND b.kind = 'INTERIM') AS covered,
                 (SELECT string_agg(ch.operation, ',') FROM ip_package_change ch WHERE ch.admission_id = a.id AND ch.status = 'PENDING') AS "pendingPackage",
                 (SELECT count(*)::int FROM ip_payer_change ch WHERE ch.admission_id = a.id) AS "payerChanges",
                 (SELECT count(*)::int FROM charge ch WHERE ch.encounter_id = a.encounter_id) AS charges,
                 (SELECT string_agg(x.kind, ',' ORDER BY x.seq) FROM ins_case_event x WHERE x.case_id = c.id AND x.kind IN ('PAYMENT_RECEIVED', 'DEDUCTION')) AS money,
                 (SELECT string_agg(x.deduction_reason, ',' ORDER BY x.seq) FROM ins_case_event x WHERE x.case_id = c.id AND x.kind = 'DEDUCTION') AS reasons,
                 ins_case_credit_paise(c.id)::text AS credit, ins_case_outstanding_paise(c.id)::text AS outstanding,
                 (SELECT ar.status::text FROM ins_claim_close cl JOIN approval_request ar ON ar.kind = 'billing.claim_close' AND ar.subject_id = cl.id WHERE cl.case_id = c.id) AS "closeApproval"
            FROM admission a JOIN admission_request q ON q.id = a.admission_request_id JOIN encounter e ON e.id = a.encounter_id JOIN price_list pl ON pl.id = e.price_list_id LEFT JOIN ins_case c ON c.admission_id = a.id WHERE q.note = ${noteOf[key]}`
      )[0];
    try {
      const k = {};
      for (const key of DEMO_INSURANCE_REQUESTS.map((r) => r.key)) k[key] = await caseOf(key);
      for (const key of Object.keys(k)) expect(k[key], key).toBeTruthy();
      // The packages: three, with prices on the lists, a later version of one, and a change waiting for the billing head
      const pk = await seedPrisma.$queryRaw`SELECT code, status, (SELECT count(*)::int FROM billing_package_version v WHERE v.package_id = p.id) AS versions, (SELECT count(*)::int FROM billing_package_price x WHERE x.package_id = p.id) AS prices FROM billing_package p ORDER BY code`;
      expect(pk.filter((p) => Object.values(DEMO_PACKAGES).some((d) => d.code === p.code)).map((p) => [p.code, p.status, p.versions, p.prices])).toEqual([
        ["PKG-FRACTURE-FIX", "ACTIVE", 1, 2],
        ["PKG-HERNIA", "ACTIVE", 1, 3],
        ["PKG-LAPCHOLE", "ACTIVE", 2, 3],
      ]);
      const [waiting] = await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM billing_package_change c JOIN approval_request ar ON ar.kind = 'billing.package_change' AND ar.subject_id = c.id WHERE c.status = 'PENDING' AND ar.status = 'PENDING' AND c.op = 'PRICE_SET'`;
      expect(waiting.n).toBeGreaterThanOrEqual(1);
      // PK-A: cash, the hernia package active with its price frozen, charges inside and outside it, an interim bill with the cover
      expect(k["PK-A"]).toMatchObject({ list: "CASH", payerKind: "CASH", caseId: null, package: "ACTIVE:PKG-HERNIA:4500000", bills: "INTERIM:LIVE", admissionStatus: "IN_WARD" });
      expect(BigInt(k["PK-A"].covered)).toBeGreaterThan(0n);
      expect(Number(k["PK-A"].charges)).toBeGreaterThanOrEqual(4);
      // PK-B: the state scheme, the package waiting
      expect(k["PK-B"]).toMatchObject({ list: "GOVT-DAY", payerType: "GOVT_SCHEME", caseStatus: "ELIGIBILITY", package: "PENDING:PKG-FRACTURE-FIX:5500000", pendingPackage: "ATTACH" });
      // INS-A: pre-authorisation sent 5 hours ago, no answer
      expect(k["INS-A"]).toMatchObject({ list: "TPA-ALAKNANDA", caseStatus: "PREAUTH_SENT", steps: "ELIGIBILITY,PREAUTH_SENT", eligibility: 1, releases: 1, preauthHoursAgo: 5 });
      expect(k["INS-A"].statusHoursAgo).toBe(5);
      // INS-B: the insurer's question is open
      expect(k["INS-B"]).toMatchObject({ list: "INS-HIMGIRI", payerType: "INSURER", caseStatus: "QUERY", steps: "ELIGIBILITY,PREAUTH_SENT,QUERY_RECEIVED" });
      // INS-C: approved for less than the running bill
      expect(k["INS-C"]).toMatchObject({ caseStatus: "APPROVED", approved: "50000" });
      expect(BigInt(k["INS-C"].net)).toBeGreaterThan(50_000n);
      // INS-D: the final bill made, the final approval received, the patient's part still to collect (nothing settled, no credit, no gate pass)
      expect(k["INS-D"]).toMatchObject({ caseStatus: "FINAL_APPROVED", admissionStatus: "IN_WARD", bills: "FINAL:LIVE", credits: null, passes: null });
      expect(BigInt(k["INS-D"].finalApproved)).toBeLessThan(BigInt(k["INS-D"].net));
      expect(BigInt(k["INS-D"].balance)).toBe(-BigInt(k["INS-D"].net));
      // INS-E: ended 8 days ago, Payer will pay approved from the case, the claim not sent, the insurer's 5 days past
      expect(k["INS-E"]).toMatchObject({ caseStatus: "FINAL_APPROVED", admissionStatus: "ENDED", credits: "APPROVED:PAYER_WILL_PAY", passes: "USED", endedDaysAgo: 8, passDaysAgo: 8 });
      expect(BigInt(k["INS-E"].credit)).toBeGreaterThan(0n);
      // INS-F: ended 46 days ago, the claim sent 45 days ago and nothing received: ageing 31 to 60
      expect(k["INS-F"]).toMatchObject({ caseStatus: "CLAIM_SUBMITTED", admissionStatus: "ENDED", claimDaysAgo: 45, endedDaysAgo: 46, passDaysAgo: 46, money: null, releases: 3 });
      expect(k["INS-F"].outstanding).toBe(k["INS-F"].credit);
      // INS-G: part paid and two deductions, the write-off of the rest waiting for the billing head
      expect(k["INS-G"]).toMatchObject({ list: "TPA-ALAKNANDA", caseStatus: "CLAIM_SUBMITTED", admissionStatus: "ENDED", claimDaysAgo: 20, money: "PAYMENT_RECEIVED,DEDUCTION,DEDUCTION", reasons: "NON_PAYABLE_ITEMS,TARIFF_DIFFERENCE", closeApproval: "PENDING" });
      expect(BigInt(k["INS-G"].outstanding)).toBeGreaterThan(0n);
      // PAY-A: a cash admission with no charges and no case, for Change payer
      expect(k["PAY-A"]).toMatchObject({ list: "CASH", payerKind: "CASH", caseId: null, charges: 0, payerChanges: 0, admissionStatus: "IN_WARD" });
      // The cashless cases through the real reports: the upload days of each panel, the overdue one, the ageing bucket
      const rules = await seedPrisma.$queryRaw`SELECT pl.code, r.claim_upload_days AS days FROM ins_payer_rule r JOIN price_list pl ON pl.id = r.price_list_id WHERE pl.code IN ('TPA-ALAKNANDA', 'INS-HIMGIRI', 'GOVT-DAY') ORDER BY pl.code`;
      expect(rules).toEqual([{ code: "GOVT-DAY", days: 15 }, { code: "INS-HIMGIRI", days: 5 }, { code: "TPA-ALAKNANDA", days: 7 }]);
      const reasons = await seedPrisma.$queryRaw`SELECT code FROM ins_deduction_reason WHERE code IN ('NON_PAYABLE_ITEMS', 'TARIFF_DIFFERENCE')`;
      expect(reasons).toHaveLength(2);
      // The synthetic patients are new, one request each, and nothing says demo
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM admission_request WHERE note = ANY(${DEMO_INSURANCE_REQUESTS.map((r) => r.note)}::text[]) AND note ILIKE '%demo%')
             + (SELECT count(*)::int FROM billing_package WHERE name ILIKE '%demo%' OR coalesce(description, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM billing_package_change WHERE reason ILIKE '%demo%')
             + (SELECT count(*)::int FROM ip_admission_package WHERE reason ILIKE '%demo%')
             + (SELECT count(*)::int FROM ins_case_event WHERE coalesce(note, '') ILIKE '%demo%' OR coalesce(reference, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM ins_claim_close WHERE reason ILIKE '%demo%')
             + (SELECT count(*)::int FROM ins_payer_rule WHERE coalesce(note, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM ip_discharge_credit WHERE coalesce(note, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM admission WHERE coalesce(panel_reference, '') ILIKE '%demo%') AS n`;
      expect(demo.n).toBe(0);
      // A second run adds nothing
      const counts = async () =>
        (
          await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM admission)::int AS a, (SELECT count(*) FROM patient)::int AS p, (SELECT count(*) FROM ins_case)::int AS c, (SELECT count(*) FROM ins_case_event)::int AS ev,
                 (SELECT count(*) FROM ins_case_eligibility)::int AS el, (SELECT count(*) FROM ins_claim_close)::int AS cl, (SELECT count(*) FROM ins_payer_rule)::int AS pr, (SELECT count(*) FROM record_release)::int AS r,
                 (SELECT count(*) FROM billing_package)::int AS bp, (SELECT count(*) FROM billing_package_version)::int AS bv, (SELECT count(*) FROM billing_package_price)::int AS bpp, (SELECT count(*) FROM billing_package_change)::int AS bc,
                 (SELECT count(*) FROM ip_admission_package)::int AS ap, (SELECT count(*) FROM ip_package_change)::int AS pc, (SELECT count(*) FROM ip_bill)::int AS b, (SELECT count(*) FROM ip_discharge_credit)::int AS cr,
                 (SELECT count(*) FROM approval_request)::int AS ar, (SELECT count(*) FROM receipt)::int AS rc, (SELECT count(*) FROM charge)::int AS ch`
        )[0];
      const before = await counts();
      expect(await seedDemoBillingInsurance(seedPrisma, { env, opd: {}, wardLab: async () => {} })).toEqual({ skipped: true, reason: "ALREADY_THERE" });
      expect(await seedDemoBillingInsurance(seedPrisma, { opd: {} })).toEqual({ skipped: true, reason: "NO_OWNER_CONNECTION" });
      const again = await seedDemoPackages(seedPrisma);
      expect(again).toMatchObject({ skipped: false, created: [], prices: 0, laterVersion: false, pending: false });
      expect(await counts()).toEqual(before);
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the billing controls cases (committed, with the owner connection)", () => {
  it("makes CN-A to CN-D, IB-A, NB-A and LIM-A through the services: the concessions and who must decide, the bill that is not current, the system interim bill, the Not billed lists; a second run adds nothing and nothing says demo", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB) };
    const noteOf = Object.fromEntries(DEMO_CONTROL_REQUESTS.map((r) => [r.key, r.note]));
    const caseOf = async (key) =>
      (
        await seedPrisma.$queryRaw`
          SELECT a.id::text AS id, a.status::text AS "admissionStatus", e.payer_kind::text AS "payerKind", c.status AS "caseStatus",
                 floor(extract(epoch FROM now() - a.ward_arrived_at) / 3600)::int AS "arrivedHoursAgo",
                 admission_net_charges_paise(a.id)::text AS net, ip_concession_applied_paise(a.id)::text AS applied,
                 (SELECT string_agg(k.status || ':' || k.amount_paise::text, ',' ORDER BY k.created_at) FROM ip_concession k WHERE k.admission_id = a.id) AS concessions,
                 (SELECT ar.status::text FROM ip_concession k JOIN approval_request ar ON ar.kind = 'billing.ip_concession' AND ar.subject_id = k.id WHERE k.admission_id = a.id ORDER BY k.created_at DESC LIMIT 1) AS "approval",
                 (SELECT string_agg(b.kind || ':' || b.status, ',' ORDER BY b.created_at) FROM ip_bill b WHERE b.admission_id = a.id) AS bills,
                 (SELECT ip_bill_is_current(b.id) FROM ip_bill b WHERE b.admission_id = a.id AND b.kind = 'FINAL' AND b.status = 'LIVE') AS "finalCurrent",
                 (SELECT count(*)::int FROM ip_bill b WHERE b.admission_id = a.id AND b.kind = 'INTERIM' AND b.created_by_id = ${"4e6f11f8-7568-4f99-a722-9781243261c1"}::uuid) AS "systemInterims",
                 (SELECT string_agg(n.tab::text || ':' || n.source_type::text, ',' ORDER BY n.tab, n.source_type) FROM billing_not_billed n WHERE n.encounter_id = a.encounter_id) AS "notBilled"
            FROM admission a JOIN admission_request q ON q.id = a.admission_request_id JOIN encounter e ON e.id = a.encounter_id LEFT JOIN ins_case c ON c.admission_id = a.id WHERE q.note = ${noteOf[key]}`
      )[0];
    try {
      const k = {};
      for (const key of DEMO_CONTROL_REQUESTS.map((r) => r.key)) k[key] = await caseOf(key);
      for (const key of Object.keys(k)) expect(k[key], key).toBeTruthy();
      const [head] = await seedPrisma.$queryRaw`SELECT max_paise::text AS m FROM billing_approval_limit WHERE role_code = 'billing_head' AND scope = 'CONCESSION' AND valid_to IS NULL`;
      expect(head.m).toBe("2500000");
      // CN-A: within the limit, waiting for the billing head
      expect(k["CN-A"]).toMatchObject({ payerKind: "CASH", net: "3000000", applied: "0", concessions: "PENDING:1200000", approval: "PENDING", admissionStatus: "IN_WARD" });
      // CN-B: above the billing head's limit, waiting
      expect(k["CN-B"]).toMatchObject({ payerKind: "CASH", concessions: "PENDING:4000000", approval: "PENDING" });
      expect(4_000_000).toBeGreaterThan(Number(head.m));
      // CN-C: the final bill made before the approved concession: not current
      expect(k["CN-C"]).toMatchObject({ concessions: "APPROVED:300000", approval: "APPROVED", applied: "300000", bills: "FINAL:LIVE", finalCurrent: false });
      // CN-D: an insurer admission at the final approval, a concession approved on the patient's part
      expect(k["CN-D"]).toMatchObject({ payerKind: "PANEL", caseStatus: "FINAL_APPROVED", approval: "APPROVED" });
      expect(k["CN-D"].concessions).toMatch(/^APPROVED:\d+$/);
      expect(BigInt(k["CN-D"].applied)).toBeGreaterThan(0n);
      // IB-A: day 7, one interim bill made by the system
      expect(k["IB-A"]).toMatchObject({ systemInterims: 1, bills: "INTERIM:LIVE", admissionStatus: "IN_WARD" });
      expect(k["IB-A"].arrivedHoursAgo).toBeGreaterThanOrEqual(144);
      expect(k["IB-A"].arrivedHoursAgo).toBeLessThan(150);
      // NB-A: a done test with its charge taken back (tab 2), an ECG with an exception 3 days old (tab 3)
      expect(k["NB-A"].notBilled).toBe("DONE_AFTER_REVERSAL:OPD_ORDER_ITEM,EXCEPTION_WAITING:OPD_ORDER_ITEM");
      // The other cases are in no list, and no other case has a concession
      for (const key of ["CN-A", "CN-B", "CN-C", "CN-D", "IB-A"]) expect(k[key].notBilled, key).toBeNull();
      const [other] = await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM ip_concession`;
      expect(other.n).toBe(4);
      // LIM-A: a change to the billing head's concession limit waits for the medical superintendent
      const lim = await seedPrisma.$queryRaw`SELECT c.role_code AS role, c.scope, c.max_paise::text AS max, c.status, ar.status::text AS approval FROM billing_limit_change c JOIN approval_request ar ON ar.kind = 'billing.approval_limit_change' AND ar.subject_id = c.id`;
      expect(lim).toEqual([{ role: "billing_head", scope: "CONCESSION", max: "5000000", status: "PENDING", approval: "PENDING" }]);
      const [now] = await seedPrisma.$queryRaw`SELECT max_paise::text AS m FROM billing_approval_limit WHERE role_code = 'billing_head' AND scope = 'CONCESSION' AND valid_to IS NULL`;
      expect(now.m).toBe("2500000"); // not changed until the medical superintendent decides
      // Nothing says demo
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM admission_request WHERE note = ANY(${CN_NOTES}::text[]) AND note ILIKE '%demo%')
             + (SELECT count(*)::int FROM ip_concession WHERE coalesce(note, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM billing_limit_change WHERE reason ILIKE '%demo%')
             + (SELECT count(*)::int FROM charge WHERE description ILIKE '%demo%' AND encounter_id IN (SELECT encounter_id FROM admission a JOIN admission_request q ON q.id = a.admission_request_id WHERE q.note = ANY(${CN_NOTES}::text[]))) AS n`;
      expect(demo.n).toBe(0);
      // A second run adds nothing
      const counts = async () =>
        (
          await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM admission)::int AS a, (SELECT count(*) FROM patient)::int AS p, (SELECT count(*) FROM ip_concession)::int AS cn, (SELECT count(*) FROM billing_limit_change)::int AS lc,
                 (SELECT count(*) FROM ip_bill)::int AS b, (SELECT count(*) FROM charge)::int AS ch, (SELECT count(*) FROM charge_exception)::int AS ex, (SELECT count(*) FROM approval_request)::int AS ar,
                 (SELECT count(*) FROM ins_case)::int AS c, (SELECT count(*) FROM ins_case_event)::int AS ev`
        )[0];
      const before = await counts();
      expect(await seedDemoBillingControls(seedPrisma, { env, opd: {}, wardLab: async () => {} })).toMatchObject({ skipped: true, reason: "ALREADY_THERE" });
      expect(await seedDemoBillingControls(seedPrisma, { opd: {} })).toEqual({ skipped: true, reason: "NO_OWNER_CONNECTION" });
      expect(await counts()).toEqual(before);
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});


describe("runDemoSeed, the stores cases (committed, with the owner connection)", () => {
  it("makes the stores people, the contracts, the levels and RL-A, PO-A to PO-D, RC-A, IND-A to IND-C, CNT-A, CNT-B, EXP-A, NF-A, NF-B and LIMP-A through the services; a second run adds nothing and nothing says demo", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB) };
    const counts = async () =>
      (
        await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM app_user)::int AS users, (SELECT count(*) FROM pharmacy_rate_contract)::int AS contracts, (SELECT count(*) FROM pharmacy_rate_contract_change)::int AS rc,
          (SELECT count(*) FROM pharmacy_reorder_level)::int AS levels, (SELECT count(*) FROM pharmacy_purchase_order)::int AS orders, (SELECT count(*) FROM goods_receipt)::int AS receipts,
          (SELECT count(*) FROM pharmacy_indent)::int AS indents, (SELECT count(*) FROM pharmacy_issue)::int AS issues, (SELECT count(*) FROM pharmacy_stock_count)::int AS counts,
          (SELECT count(*) FROM pharmacy_stock_adjustment)::int AS adjustments, (SELECT count(*) FROM pharmacy_non_formulary_use)::int AS nf, (SELECT count(*) FROM pharmacy_limit_change)::int AS limits,
          (SELECT count(*) FROM stock_ledger)::int AS ledger, (SELECT count(*) FROM dispense_bounce)::int AS bounces, (SELECT count(*) FROM approval_request)::int AS requests, (SELECT count(*) FROM drug_item)::int AS items`
      )[0];
    const orderOf = async (note) =>
      (
        await seedPrisma.$queryRaw`SELECT o.status, o.total_paise::text AS total, ar.status::text AS approval, o.expected_date > hospital_today() AS future,
            (SELECT string_agg(i.code || ':' || l.packs || ':' || l.accepted_packs, ',' ORDER BY i.code) FROM pharmacy_purchase_order_line l JOIN drug_item i ON i.id = l.item_id WHERE l.order_id = o.id) AS lines,
            (SELECT count(*)::int FROM goods_receipt g WHERE g.order_id = o.id) AS receipts
          FROM pharmacy_purchase_order o LEFT JOIN approval_request ar ON ar.kind = 'pharmacy.purchase_order' AND ar.subject_id = o.id WHERE o.note = ${note}`
      )[0];
    const onHand = async (store, batchNo) =>
      (
        await seedPrisma.$queryRaw`SELECT coalesce(sum(s.on_hand), 0)::int AS n FROM stock_balance s JOIN pharmacy_store st ON st.id = s.store_id JOIN drug_batch b ON b.id = s.batch_id WHERE st.code = ${store} AND b.batch_no = ${batchNo}`
      )[0].n;
    try {
      // The people: three separate people, hospital-wide, with logins and the roles of ST1.
      const logins = await seedPrisma.$queryRaw`
        SELECT u.username, r.code AS role, ur.unit_id IS NULL AS "hospitalWide", s.employee_no AS "employeeNo" FROM app_user u JOIN staff s ON s.id = u.staff_id
          JOIN user_role ur ON ur.user_id = u.id AND ur.revoked_at IS NULL JOIN role r ON r.id = ur.role_id WHERE s.employee_no IN ('EMP-1050', 'EMP-1051', 'EMP-1052') ORDER BY s.employee_no`;
      expect(logins).toEqual([
        { username: "narendra.bangari", role: "store_keeper", hospitalWide: true, employeeNo: "EMP-1050" },
        { username: "kamla.tamta", role: "purchase_officer", hospitalWide: true, employeeNo: "EMP-1051" },
        { username: "ishwar.lohani", role: "materials_manager", hospitalWide: true, employeeNo: "EMP-1052" },
      ]);
      // Rate contracts for the vendor, each made by the officer and approved by the materials manager.
      const contracts = await seedPrisma.$queryRaw`
        SELECT i.code, c.pack_size AS "packSize", c.rate_pack_paise::int AS rate, c.valid_to IS NULL AS open, cr.username AS maker, dc.username AS decider
          FROM pharmacy_rate_contract c JOIN drug_item i ON i.id = c.item_id JOIN pharmacy_rate_contract_change ch ON ch.id = c.change_id
          JOIN app_user cr ON cr.id = ch.created_by_id JOIN approval_request ar ON ar.kind = 'pharmacy.rate_contract' AND ar.subject_id = ch.id JOIN app_user dc ON dc.id = ar.decided_by_id ORDER BY i.code`;
      expect(contracts).toHaveLength(DEMO_CONTRACTS.length);
      expect(contracts.every((c) => c.open && c.maker === "kamla.tamta" && c.decider === "ishwar.lohani")).toBe(true);
      expect(contracts.find((c) => c.code === "PARA-500")).toMatchObject({ packSize: 10, rate: 2200 });
      // RC-A: the end of the ibuprofen contract waits for the materials manager (nothing is ended yet)
      const rc = await seedPrisma.$queryRaw`SELECT ch.op, ch.status, ar.status::text AS approval, mk.username AS maker, c.valid_to IS NULL AS "stillOpen"
          FROM pharmacy_rate_contract_change ch JOIN approval_request ar ON ar.kind = 'pharmacy.rate_contract' AND ar.subject_id = ch.id JOIN app_user mk ON mk.id = ch.created_by_id
          JOIN pharmacy_rate_contract c ON c.id = ch.contract_id WHERE ch.op = 'END'`;
      expect(rc).toEqual([{ op: "END", status: "PENDING", approval: "PENDING", maker: "kamla.tamta", stillOpen: true }]);
      // Essential: the salts; Cefepime stays outside the formulary
      const essential = await seedPrisma.$queryRaw`SELECT i.code FROM drug_item i JOIN drug_generic g ON g.id = i.generic_id WHERE g.essential ORDER BY i.code`;
      expect(essential).toEqual([{ code: "ORS-SACH" }]);
      expect(await seedPrisma.$queryRaw`SELECT in_formulary AS "inFormulary", active FROM drug_item WHERE code = 'CEFEP-1G'`).toEqual([{ inFormulary: false, active: true }]);

      // RL-A: the levels, and what is below them (the main store: the paracetamol, the amlodipine and the salts, whose only batch has expired; the pharmacy: the metformin, bounced often)
      const levels = await seedPrisma.$queryRaw`SELECT st.code AS store, count(*)::int AS n FROM pharmacy_reorder_level r JOIN pharmacy_store st ON st.id = r.store_id GROUP BY st.code ORDER BY st.code`;
      expect(levels).toEqual([{ store: "MAIN", n: 5 }, { store: "OPD_PHARMACY", n: 4 }]);
      const below = async (storeCode) => (await belowReorderList({ prisma: seedPrisma, storeCode, now: () => new Date() })).rows;
      const main = await below("MAIN");
      expect(main.map((r) => r.itemCode).sort()).toEqual(["AMLO-5", "ORS-SACH", "PARA-500"]);
      expect(main.find((r) => r.itemCode === "ORS-SACH")).toMatchObject({ essential: true, usableUnits: 0 });
      expect(main.find((r) => r.itemCode === "AMLO-5")).toMatchObject({ usableUnits: 200, onOrderUnits: 300 }); // PO-C still owes 30 packs of 10
      expect(main.find((r) => r.itemCode === "PARA-500")).toMatchObject({ usableUnits: 300, inTransitUnits: 0 }); // IND-B's 100 in transit are on their way to the pharmacy, not to the main store
      const pharmacy = await below("OPD_PHARMACY");
      expect(pharmacy.find((r) => r.itemCode === "MET-500")).toMatchObject({ bounces30: 3, bouncedOften: true, usableUnits: 0 });
      expect(pharmacy.filter((r) => r.bouncedOften).map((r) => r.itemCode)).toEqual(["MET-500"]);

      // PO-A to PO-D
      const poA = await orderOf("Routine replenishment of the general medicines");
      expect(poA).toMatchObject({ status: "WAITING", approval: "PENDING", receipts: 0, lines: "IBU-400:60:0,PARA-SYR:100:0", total: String(60 * 1900 + 100 * 4800) });
      const poB = await orderOf("Quarterly injectables for the wards and the intensive care unit");
      expect(poB).toMatchObject({ status: "WAITING", approval: "PENDING", total: String(150 * 120_000 + 150 * 20_000) });
      expect(Number(poB.total)).toBeGreaterThan(20_000_000); // above the materials manager's limit of 2,00,000 rupees: only the medical superintendent can decide
      expect(Number(poA.total)).toBeLessThanOrEqual(20_000_000);
      const [limitA] = await seedPrisma.$queryRaw`SELECT pharmacy_decider_allows(u.id, 'PURCHASE_ORDER', ${Number(poA.total)}::bigint) AS ok FROM app_user u WHERE u.username = 'ishwar.lohani'`;
      const [limitB] = await seedPrisma.$queryRaw`SELECT pharmacy_decider_allows(u.id, 'PURCHASE_ORDER', ${Number(poB.total)}::bigint) AS ok FROM app_user u WHERE u.username = 'ishwar.lohani'`;
      const [limitMs] = await seedPrisma.$queryRaw`SELECT pharmacy_decider_allows(u.id, 'PURCHASE_ORDER', ${Number(poB.total)}::bigint) AS ok FROM app_user u WHERE u.username = 'mahesh.dangwal'`;
      expect([limitA.ok, limitB.ok, limitMs.ok]).toEqual([true, false, true]);
      const poC = await orderOf("Tablets and inhalers for the pharmacy's next two months");
      expect(poC).toMatchObject({ status: "PARTLY_RECEIVED", approval: "APPROVED", receipts: 1, lines: "AMLO-5:50:20,PANTO-40:40:38,SALB-INH:30:0" });
      const batches = await seedPrisma.$queryRaw`
        SELECT i.code, b.accepted_packs AS accepted, b.damaged_packs AS damaged, b.rejected_packs AS rejected, b.receipt_line_id IS NOT NULL AS stocked
          FROM pharmacy_receipt_batch b JOIN pharmacy_purchase_order_line l ON l.id = b.order_line_id JOIN pharmacy_purchase_order o ON o.id = l.order_id JOIN drug_item i ON i.id = l.item_id
         WHERE o.note = ${"Tablets and inhalers for the pharmacy's next two months"} ORDER BY i.code`;
      expect(batches).toEqual([
        { code: "AMLO-5", accepted: 20, damaged: 0, rejected: 0, stocked: true },
        { code: "PANTO-40", accepted: 38, damaged: 2, rejected: 0, stocked: true },
        { code: "SALB-INH", accepted: 0, damaged: 0, rejected: 30, stocked: false },
      ]);
      expect(await onHand("MAIN", "AMLO-5-2611A")).toBe(200); // packs times the pack size of 10
      expect(await onHand("MAIN", "PANTO-40-2611A")).toBe(380);
      expect(await onHand("MAIN", "SALB-INH-2611A")).toBe(0);
      const poD = await orderOf("Monthly stock for the main store");
      expect(poD).toMatchObject({ status: "RECEIVED", approval: "APPROVED", receipts: 1 });

      // IND-A to IND-C
      const ind = async (note) =>
        (
          await seedPrisma.$queryRaw`SELECT n.status, u.code AS unit, (SELECT count(*)::int FROM pharmacy_indent_line l WHERE l.indent_id = n.id) AS lines,
              (SELECT string_agg(s.status || ':' || coalesce(st.code, '-') || ':' || (SELECT sum(r.units)::int FROM pharmacy_issue_row r WHERE r.issue_id = s.id) || ':' || coalesce((SELECT sum(r.received_units)::int FROM pharmacy_issue_row r WHERE r.issue_id = s.id), 0), ',') FROM pharmacy_issue s LEFT JOIN pharmacy_store st ON st.id = s.to_store_id WHERE s.indent_id = n.id) AS issues,
              (SELECT string_agg(i.code || ':' || l.requested || ':' || l.issued || ':' || l.units90, ',' ORDER BY i.code) FROM pharmacy_indent_line l JOIN drug_item i ON i.id = l.item_id WHERE l.indent_id = n.id) AS detail
            FROM pharmacy_indent n JOIN unit u ON u.id = n.unit_id WHERE n.note = ${note}`
        )[0];
      expect(await ind("Medicines for the medical ward's weekly stock")).toMatchObject({ status: "SUBMITTED", unit: "WARD-MED", lines: 2, issues: null, detail: "ORS-SACH:100:0:0,PARA-500:200:0:0" }); // no use in 90 days: highlighted
      expect(await ind("The pharmacy's weekly top-up from the main store")).toMatchObject({ status: "CLOSED", unit: "PHARMACY", issues: "IN_TRANSIT:OPD_PHARMACY:150:0" });
      expect(await ind("Consumables for the operation theatre's list this week")).toMatchObject({ status: "CLOSED", unit: "OT-MAIN", issues: "RECEIVED:OT:300:300" });
      expect(await onHand("TRANSIT", "PARA-500-2611A")).toBe(100);
      expect(await onHand("TRANSIT", "CET-10-2611A")).toBe(50);
      expect(await onHand("OPD_PHARMACY", "PARA-500-2611A")).toBe(0); // not received yet
      expect(await onHand("OT", "GLV-SURG-7-2611A")).toBe(100);
      expect(await onHand("OT", "GAUZE-10X10-2611A")).toBe(200);
      expect(await onHand("MAIN", "PARA-500-2611A")).toBe(300);
      expect(await onHand("MAIN", "GLV-SURG-7-2611A")).toBe(400);

      // CNT-A: the pharmacy's count, two differences, waiting. CNT-B: the main store's count, one difference, approved.
      const cnt = async (storeCode) =>
        (
          await seedPrisma.$queryRaw`SELECT c.status, a.status AS adjustment, ar.status::text AS approval, mk.username AS counter, dc.username AS decider,
              (SELECT count(*)::int FROM pharmacy_adjustment_line l WHERE l.adjustment_id = a.id) AS "differences",
              (SELECT string_agg(l.difference_units || ':' || l.reason, ',' ORDER BY l.difference_units) FROM pharmacy_adjustment_line l WHERE l.adjustment_id = a.id) AS detail
            FROM pharmacy_stock_count c JOIN pharmacy_store st ON st.id = c.store_id JOIN pharmacy_stock_adjustment a ON a.count_id = c.id JOIN app_user mk ON mk.id = c.created_by_id
            LEFT JOIN approval_request ar ON ar.kind = 'pharmacy.stock_adjustment' AND ar.subject_id = a.id LEFT JOIN app_user dc ON dc.id = ar.decided_by_id WHERE st.code = ${storeCode}`
        )[0];
      expect(await cnt("OPD_PHARMACY")).toEqual({ status: "SUBMITTED", adjustment: "PENDING", approval: "PENDING", counter: "rakesh.kimothi", decider: null, differences: 2, detail: "-3:DAMAGED,-2:MISSING" });
      expect(await cnt("MAIN")).toEqual({ status: "CLOSED", adjustment: "APPROVED", approval: "APPROVED", counter: "narendra.bangari", decider: "ishwar.lohani", differences: 1, detail: "-3:BREAKAGE" });
      expect(await onHand("MAIN", "GAUZE-10X10-2611A")).toBe(797); // 1000 received, 200 issued to the OT, 3 written off by the approved adjustment

      // EXP-A: the salts' batch is in the main store and out of date
      const [exp] = await seedPrisma.$queryRaw`SELECT b.expiry_date < hospital_today() AS expired, (SELECT sum(s.on_hand)::int FROM stock_balance s WHERE s.batch_id = b.id) AS units FROM drug_batch b WHERE b.batch_no = ${EXPIRED_BATCH}`;
      expect(exp).toEqual({ expired: true, units: 100 });

      // NF-A, NF-B: Cefepime for two admitted patients
      const nf = await seedPrisma.$queryRaw`
        SELECT n.status, n.encounter_kind AS kind, ar.status::text AS approval, mk.username AS asker, dc.username AS decider
          FROM pharmacy_non_formulary_use n JOIN approval_request ar ON ar.kind = 'pharmacy.non_formulary_use' AND ar.subject_id = n.id JOIN app_user mk ON mk.id = n.created_by_id
          LEFT JOIN app_user dc ON dc.id = ar.decided_by_id ORDER BY n.reason`;
      expect(nf).toHaveLength(2);
      expect(nf.map((r) => r.status).sort()).toEqual(["APPROVED", "PENDING"]);
      expect(nf.find((r) => r.status === "APPROVED")).toMatchObject({ kind: "ADMISSION", decider: "mahesh.dangwal" });
      expect(nf.every((r) => r.kind === "ADMISSION" && DEMO_DOCTORS.includes(r.asker))).toBe(true);
      // LIMP-A
      const lim = await seedPrisma.$queryRaw`SELECT c.role_code AS role, c.scope, c.max_paise::text AS max, c.status, ar.status::text AS approval, mk.username AS maker
          FROM pharmacy_limit_change c JOIN approval_request ar ON ar.kind = 'pharmacy.approval_limit_change' AND ar.subject_id = c.id JOIN app_user mk ON mk.id = c.created_by_id`;
      expect(lim).toEqual([{ role: "materials_manager", scope: "PURCHASE_ORDER", max: "30000000", status: "PENDING", approval: "PENDING", maker: "ishwar.lohani" }]);
      const [now] = await seedPrisma.$queryRaw`SELECT max_paise::text AS m FROM pharmacy_approval_limit WHERE role_code = 'materials_manager' AND scope = 'PURCHASE_ORDER' AND valid_to IS NULL`;
      expect(now.m).toBe("20000000"); // not changed until the medical superintendent decides
      // The waiting requests, as the people who decide them see them
      const waiting = await seedPrisma.$queryRaw`SELECT kind, count(*)::int AS n FROM approval_request WHERE status = 'PENDING' AND kind LIKE 'pharmacy.%' AND kind NOT IN ('pharmacy.formulary_change', 'pharmacy.high_alert_check') GROUP BY kind ORDER BY kind`;
      expect(waiting).toEqual([
        { kind: "pharmacy.approval_limit_change", n: 1 },
        { kind: "pharmacy.non_formulary_use", n: 1 },
        { kind: "pharmacy.purchase_order", n: 2 },
        { kind: "pharmacy.rate_contract", n: 1 },
        { kind: "pharmacy.stock_adjustment", n: 1 },
      ]);
      // Nothing says demo
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM pharmacy_purchase_order WHERE coalesce(note, '') ILIKE '%demo%') + (SELECT count(*)::int FROM pharmacy_indent WHERE coalesce(note, '') ILIKE '%demo%')
             + (SELECT count(*)::int FROM pharmacy_rate_contract_change WHERE coalesce(note, '') ILIKE '%demo%') + (SELECT count(*)::int FROM pharmacy_non_formulary_use WHERE reason ILIKE '%demo%')
             + (SELECT count(*)::int FROM pharmacy_limit_change WHERE reason ILIKE '%demo%') + (SELECT count(*)::int FROM approval_request WHERE kind LIKE 'pharmacy.%' AND (summary ILIKE '%demo%' OR coalesce(decision_note, '') ILIKE '%demo%'))
             + (SELECT count(*)::int FROM staff WHERE employee_no BETWEEN 'EMP-1050' AND 'EMP-1052' AND full_name ILIKE '%demo%') + (SELECT count(*)::int FROM drug_item WHERE code = 'CEFEP-1G' AND (brand_name ILIKE '%demo%')) AS n`;
      expect(demo.n).toBe(0);
      // A second run adds nothing, and says why for the parts it keeps
      const before = await counts();
      const again = await seedDemoStores(seedPrisma, { env });
      expect(again.skipped).toBe(false);
      for (const key of ["PO-A", "PO-B", "PO-C", "PO-D", "RC-A", "IND-A", "IND-B", "IND-C", "CNT-A", "CNT-B", "EXP-A", "NF-A", "NF-B", "LIMP-A"]) expect(again.cases[key], key).toBe("kept");
      expect(again.cases["RL-A"].every((x) => x === "kept")).toBe(true);
      expect(again.cases.contracts.every((x) => x === "kept")).toBe(true);
      expect(again.cases.bounces).toBe("kept");
      expect(await counts()).toEqual(before);
      // without the owner connection the two planted parts are skipped with their reason, and nothing else changes
      expect((await seedDemoStores(seedPrisma, {})).cases).toMatchObject({ "EXP-A": "skipped: NO_OWNER_CONNECTION", bounces: "skipped: NO_OWNER_CONNECTION" });
      expect(await counts()).toEqual(before);
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the roster, attendance, leave and swap cases (committed)", () => {
  /** What the services take from a request: the codes the person holds now (a login that has just confirmed itself). */
  const authOf = async (db, username) => {
    const user = await db.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    const permissions = buildPermissions(await loadGrantsInEffect(db, { userId: user.id, staffId: user.staffId }, new Date()));
    return { ctx: { userId: user.id, sessionId: null, requestId: null }, caller: { userId: user.id, staffId: user.staffId, perms: permissions } };
  };

  it("makes the staff, the norms and RO-A to RO-C, AT-A, LV-A to LV-C, SW-A and SW-B through the services, imports AT-B, and a second run adds nothing; nothing says demo", { timeout: 300_000 }, async () => {
    const seedPrisma = createPrisma({ url: urlFor(testDb().appUrl, PRIVATE_DB), poolMax: 2 });
    const counts = async () =>
      (
        await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM app_user)::int AS users, (SELECT count(*) FROM staff)::int AS staff, (SELECT count(*) FROM hr_staffing_norm)::int AS norms, (SELECT count(*) FROM hr_roster)::int AS rosters,
          (SELECT count(*) FROM hr_roster_entry)::int AS entries, (SELECT count(*) FROM hr_roster_ack)::int AS acks, (SELECT count(*) FROM hr_attendance_import)::int AS imports, (SELECT count(*) FROM hr_attendance_punch)::int AS punches,
          (SELECT count(*) FROM hr_leave)::int AS leave, (SELECT count(*) FROM hr_leave_cover)::int AS covers, (SELECT count(*) FROM hr_shift_swap)::int AS swaps, (SELECT count(*) FROM approval_request)::int AS requests,
          (SELECT count(*) FROM professional_registration)::int AS registrations`
      )[0];
    try {
      // The staff: twelve people with invented names, a verified registration each, no role (they are rostered by their designation), and nothing says demo.
      const staff = await seedPrisma.$queryRaw`
        SELECT s.employee_no AS "employeeNo", s.full_name AS name, d.code AS designation, dp.code AS department, s.status::text AS status,
               (SELECT count(*)::int FROM user_role ur JOIN app_user u ON u.id = ur.user_id WHERE u.staff_id = s.id) AS roles,
               (SELECT count(*)::int FROM professional_registration r WHERE r.staff_id = s.id AND r.verified_at IS NOT NULL AND r.revoked_at IS NULL) AS verified
          FROM staff s JOIN designation d ON d.id = s.designation_id JOIN department dp ON dp.id = s.department_id WHERE s.employee_no = ANY(${DEMO_WORKFORCE_STAFF.map((s) => s.employeeNo)}::text[]) ORDER BY s.employee_no`;
      expect(staff.map((s) => s.employeeNo)).toEqual(DEMO_WORKFORCE_STAFF.map((s) => s.employeeNo));
      expect(staff.slice(0, 9).every((s) => s.designation === "WARD_NURSE" && s.department === "NURSING")).toBe(true);
      expect(staff.slice(9).every((s) => s.designation === "MEDICAL_OFFICER" && s.department === "MEDICINE")).toBe(true);
      expect(staff.every((s) => s.status === "ACTIVE" && s.roles === 0 && s.verified === 1 && !/demo/i.test(s.name))).toBe(true);

      // The norms: every ward, the ICU, the HDU, the emergency unit, the OT and the Medicine department.
      const norms = await seedPrisma.$queryRaw`
        SELECT coalesce(u.code, d.code) AS scope, string_agg(n.shift::text || ':' || coalesce(n.patients_per_staff::text, '-') || '/' || n.minimum_staff, ' ' ORDER BY n.shift) AS shifts
          FROM hr_staffing_norm n LEFT JOIN unit u ON u.id = n.unit_id LEFT JOIN department d ON d.id = n.department_id GROUP BY 1`;
      const normOf = (code) => norms.find((n) => n.scope === code)?.shifts;
      expect(normOf("WARD-MED")).toBe("MORNING:-/2 EVENING:-/2 NIGHT:-/1"); // a minimum, set by the nursing superintendent: the demo's stays have given the ward 39 beds
      expect(normOf("ICU")).toBe("MORNING:1/1 EVENING:1/1 NIGHT:1/1");
      expect(normOf("HDU")).toBe("MORNING:2/1 EVENING:2/1 NIGHT:2/1");
      expect(normOf("ED")).toBe("MORNING:-/3 EVENING:-/3 NIGHT:-/2");
      expect(normOf("OT-MAIN")).toBe("MORNING:-/2 EVENING:-/2 NIGHT:-/1");
      expect(normOf("MEDICINE")).toBe("NIGHT:-/1 GENERAL:-/2");

      // RO-A: the medical ward, this week and next week (copied), both published by the nursing superintendent; this week's one short evening is acknowledged.
      const rosters = await seedPrisma.$queryRaw`
        SELECT r.id::text AS id, coalesce(u.code, d.code) AS scope, r.week_start::text AS "weekStart", EXTRACT(isodow FROM r.week_start)::int AS weekday, r.status::text AS status,
               pb.username AS "publishedBy", cb.username AS "createdBy", r.published_at IS NOT NULL AS "hasPublishedAt",
               (SELECT count(*)::int FROM hr_roster_entry e WHERE e.roster_id = r.id AND e.removed_at IS NULL) AS entries,
               (SELECT count(*)::int FROM hr_roster_entry e WHERE e.roster_id = r.id AND e.removed_at IS NULL AND e.status = 'ON_DUTY' AND e.source = 'PLANNED') AS planned,
               (SELECT count(*)::int FROM hr_roster_entry e WHERE e.roster_id = r.id AND e.removed_at IS NULL AND e.status = 'ON_LEAVE') AS "onLeave",
               (SELECT count(*)::int FROM hr_roster_entry e WHERE e.roster_id = r.id AND e.removed_at IS NULL AND e.source = 'COVER' AND e.leave_id IS NOT NULL) AS covers
          FROM hr_roster r LEFT JOIN unit u ON u.id = r.unit_id LEFT JOIN department d ON d.id = r.department_id LEFT JOIN app_user pb ON pb.id = r.published_by_id LEFT JOIN app_user cb ON cb.id = r.created_by_id
         WHERE coalesce(u.code, d.code) IN ('WARD-MED', 'ICU', 'MEDICINE') ORDER BY coalesce(u.code, d.code), r.week_start`;
      const ward = rosters.filter((r) => r.scope === "WARD-MED");
      expect(ward).toHaveLength(2);
      expect(ward.every((r) => r.weekday === 1 && r.status === "PUBLISHED" && r.publishedBy === "kusum.dimri" && r.createdBy === "kusum.dimri" && r.hasPublishedAt)).toBe(true);
      expect(addDays(ward[0].weekStart, 7)).toBe(ward[1].weekStart);
      expect(ward[0]).toMatchObject({ entries: 34, planned: 34, onLeave: 0, covers: 0 }); // 2 morning, 2 evening and 1 night a day, the last evening one short
      expect(ward[1].onLeave).toBeGreaterThanOrEqual(1); // LV-C's leave is on the roster
      expect(ward[1].covers).toBeGreaterThanOrEqual(1); // and its cover
      const acks = await seedPrisma.$queryRaw`
        SELECT a.date::text AS date, a.shift::text AS shift, a.required, a.rostered, a.note, r.week_start::text AS "weekStart" FROM hr_roster_ack a JOIN hr_roster r ON r.id = a.roster_id WHERE r.id = ${ward[0].id}::uuid`;
      expect(acks).toEqual([{ date: addDays(ward[0].weekStart, 6), shift: "EVENING", required: 2, rostered: 1, note: expect.stringMatching(/short/), weekStart: ward[0].weekStart }]);
      // RO-B: the ICU's roster is next week's, a draft: nothing acknowledged, and Publish is refused until each shortfall is
      const icu = rosters.filter((r) => r.scope === "ICU");
      expect(icu).toHaveLength(1);
      expect(icu[0]).toMatchObject({ weekStart: ward[1].weekStart, status: "DRAFT", publishedBy: null, createdBy: "kusum.dimri", entries: 35, planned: 35, onLeave: 0, covers: 0 });
      expect((await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM hr_roster_ack WHERE roster_id = ${icu[0].id}::uuid`)[0].n).toBe(0);
      const ns = await authOf(seedPrisma, "kusum.dimri");
      const draft = (await getRoster({ prisma: seedPrisma, caller: ns.caller, id: icu[0].id })).roster;
      expect(draft.shortfalls.length).toBe(21);
      expect(draft.shortfalls.every((s) => s.acknowledged === false && s.required === 6)).toBe(true);
      await expect(publishRoster({ prisma: seedPrisma, ctx: ns.ctx, caller: ns.caller, id: icu[0].id, body: { version: draft.version, acknowledgements: [] } })).rejects.toMatchObject({ status: 409, code: "roster_shortfall" });
      expect((await seedPrisma.$queryRaw`SELECT status::text AS status FROM hr_roster WHERE id = ${icu[0].id}::uuid`)[0].status).toBe("DRAFT");
      // RO-C: the Medicine department's doctors, this week, published by the head of the department: 2 general and 1 night a day, no shortfall
      const medicine = rosters.filter((r) => r.scope === "MEDICINE");
      expect(medicine).toHaveLength(1);
      expect(medicine[0]).toMatchObject({ weekStart: ward[0].weekStart, status: "PUBLISHED", publishedBy: "surendra.panwar", createdBy: "surendra.panwar", entries: 21, planned: 21 });
      expect((await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM hr_roster_ack WHERE roster_id = ${medicine[0].id}::uuid`)[0].n).toBe(0);
      // nobody is on two overlapping shifts, and the rosters hold no one but the pools' people
      const [{ overlaps }] = await seedPrisma.$queryRaw`
        SELECT count(*)::int AS overlaps FROM hr_roster_entry a JOIN hr_roster_entry b ON a.staff_id = b.staff_id AND a.id < b.id AND tstzrange(a.starts_at, a.ends_at) && tstzrange(b.starts_at, b.ends_at)
         WHERE a.status = 'ON_DUTY' AND b.status = 'ON_DUTY' AND a.removed_at IS NULL AND b.removed_at IS NULL`;
      expect(overlaps).toBe(0);

      // AT-A, whichever time of day the seed ran: either the four started shifts have their punches, or (before 08:45 on a Monday, when no shift of this week has started an hour ago)
      // the case says why it was skipped
      const again0 = await seedDemoWorkforce(seedPrisma);
      const punches = await seedPrisma.$queryRaw`
        SELECT p.source::text AS source, p.device_code AS device, p.reason, s.employee_no AS "employeeNo", s.id::text AS "staffId", p.punched_at AS "punchedAt", ru.username AS "recordedBy", i.file_name AS "fileName"
          FROM hr_attendance_punch p JOIN staff s ON s.id = p.staff_id LEFT JOIN app_user ru ON ru.id = p.recorded_by_id LEFT JOIN hr_attendance_import i ON i.id = p.import_id WHERE i.file_name = 'ward-medical-today.csv' OR p.reason IS NOT NULL ORDER BY p.punched_at`;
      if (/^skipped/.test(again0.cases["AT-A"])) {
        expect(["skipped: NO_SHIFT_STARTED", "skipped: NO_ROSTER"]).toContain(again0.cases["AT-A"]);
        expect(punches).toEqual([]);
      } else {
        expect(again0.cases["AT-A"]).toBe("kept");
        // early in a week fewer shifts have started: the present one first, then the late one, then the mark by hand
        expect(punches.filter((p) => p.source === "DEVICE_FILE").every((p) => p.device === "DEV-01" && p.recordedBy === null)).toBe(true);
        expect(punches.filter((p) => p.source === "DEVICE_FILE").length).toBeGreaterThanOrEqual(1);
        expect(punches.filter((p) => p.source === "MANUAL").every((p) => p.recordedBy === "kusum.dimri")).toBe(true);
        const hr = await authOf(seedPrisma, "meenakshi.dobhal");
        const today = hospitalDate(new Date());
        const [{ unitId }] = await seedPrisma.$queryRaw`SELECT id::text AS "unitId" FROM unit WHERE code = 'WARD-MED'`;
        const rows = [];
        for (let cursor; ; ) {
          const page = await searchAttendance({ prisma: seedPrisma, caller: hr.caller, body: { unitId, from: addDays(today, -2), to: today, filter: "ALL", ...(cursor ? { cursor } : {}) }, now: () => new Date() });
          rows.push(...page.rows);
          if (!page.nextCursor) break;
          cursor = page.nextCursor;
        }
        const of = (p) => rows.find((r) => r.staff.id === p.staffId && r.inAt === p.punchedAt.toISOString());
        const file = punches.filter((p) => p.source === "DEVICE_FILE").map(of);
        const manual = punches.filter((p) => p.source === "MANUAL").map(of);
        const minutesIn = (r) => (Date.parse(r.inAt) - Date.parse(r.startsAt)) / 60_000;
        expect(file.every((r) => r && r.markedByHand === false && r.status === (minutesIn(r) === 5 ? "PRESENT" : "LATE") && [5, 20].includes(minutesIn(r)))).toBe(true);
        expect(manual.every((r) => r && r.status === "PRESENT" && r.markedByHand === true && minutesIn(r) === 10)).toBe(true);
        for (const p of punches.filter((x) => x.source === "MANUAL")) expect(p.reason).toMatch(/punch reader/);
        // the newest started shift has no punch at all: absent
        const absent = rows.filter((r) => r.status === "ABSENT" && r.inAt === null);
        expect(absent.length).toBeGreaterThanOrEqual(1);
      }

      // AT-B: the punch file in docs/handover is today's twin: it adds 12 punches and refuses the unknown employee number and the bad time; the second time it adds 0
      const hr = await authOf(seedPrisma, "meenakshi.dobhal");
      const file = demoPunchCsv({ today: hospitalDate(new Date()) });
      const importFile = () => importPunches({ prisma: seedPrisma, ctx: hr.ctx, caller: hr.caller, idem: { key: randomUUID(), scope: IMPORT_SCOPE, requestHash: fingerprint(IMPORT_SCOPE, { n: randomUUID() }) }, body: { fileName: file.fileName, csv: file.csv }, now: () => new Date() });
      const first = (await importFile()).import;
      expect([first.added, first.alreadyThere, first.refused]).toEqual([file.added, 0, file.refused]);
      expect(first.refusedRows.map((r) => r.reason).sort()).toEqual(["BAD_TIME", "UNKNOWN_EMPLOYEE"]);
      const second = (await importFile()).import;
      expect([second.added, second.alreadyThere, second.refused]).toEqual([0, file.added, file.refused]);

      // LV-A, LV-B, LV-C: the nurses asked for their own leave, HR recorded the third, who is approved with a cover; the reasons are on the leave and nowhere in a request's summary
      const leave = await seedPrisma.$queryRaw`
        SELECT s.employee_no AS "employeeNo", l.type::text AS type, l.status::text AS status, l.from_date::text AS "from", l.to_date::text AS "to", mk.username AS "askedBy", dc.username AS "decidedBy", l.reason,
               (SELECT count(*)::int FROM hr_leave_cover c WHERE c.leave_id = l.id) AS covers, ar.status::text AS approval, ar.summary
          FROM hr_leave l JOIN staff s ON s.id = l.staff_id JOIN app_user mk ON mk.id = l.created_by_id LEFT JOIN app_user dc ON dc.id = l.decided_by_id
          LEFT JOIN approval_request ar ON ar.kind = 'hr.leave' AND ar.subject_id = l.id ORDER BY s.employee_no`;
      expect(leave).toHaveLength(3);
      const byNo = (no) => leave.find((l) => l.employeeNo === no);
      expect(byNo("EMP-1033")).toMatchObject({ type: "CASUAL", status: "WAITING", askedBy: "pushpa.bisht", decidedBy: null, covers: 1, approval: "PENDING" });
      expect(byNo("EMP-1053")).toMatchObject({ type: "SICK", status: "WAITING", askedBy: "sarojini.rana", decidedBy: null, covers: 0, approval: "PENDING" });
      expect(byNo("EMP-1054")).toMatchObject({ type: "EARNED", status: "APPROVED", askedBy: "pooja.bhatt", decidedBy: "kusum.dimri", covers: 1, approval: "APPROVED" });
      expect(addDays(byNo("EMP-1033").from, 1)).toBe(byNo("EMP-1033").to);
      expect(byNo("EMP-1053").from).toBe(byNo("EMP-1053").to);
      for (const l of leave) {
        expect(l.from > ward[0].weekStart && l.from >= ward[1].weekStart).toBe(true); // next week's, whatever day the seed ran
        expect(l.reason.length).toBeGreaterThan(10);
        expect(l.summary).not.toContain(l.reason);
        expect(l.summary).toMatch(/^Leave: /);
      }
      // SW-A and SW-B
      const swaps = await seedPrisma.$queryRaw`
        SELECT p.employee_no AS "proposer", q.employee_no AS partner, w.status::text AS status, w.take_entry_id IS NOT NULL AS exchange, ar.status::text AS approval, ar.summary
          FROM hr_shift_swap w JOIN staff p ON p.id = w.proposer_staff_id JOIN staff q ON q.id = w.partner_staff_id LEFT JOIN approval_request ar ON ar.kind = 'hr.shift_swap' AND ar.subject_id = w.id ORDER BY p.employee_no`;
      expect(swaps).toHaveLength(2);
      expect(swaps[0]).toMatchObject({ proposer: "EMP-1055", status: "PROPOSED", exchange: false, approval: null });
      expect(swaps[1]).toMatchObject({ proposer: "EMP-1056", status: "AGREED", approval: "PENDING" });
      expect(swaps[1].summary).toMatch(/^Shift swap: /);
      expect(swaps[0].partner).toBe("EMP-1040"); // Geeta Juyal, who can sign in to agree
      // the other scenarios' people are untouched: no leave, swap, roster entry or punch of the OPD nurse, the emergency nurses or the superintendent
      const [other] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM hr_leave l JOIN staff s ON s.id = l.staff_id WHERE s.employee_no IN ('EMP-1010', 'EMP-1026', 'EMP-1027', 'EMP-1039', 'EMP-1044')) AS leave,
               (SELECT count(*)::int FROM hr_roster_entry e JOIN staff s ON s.id = e.staff_id WHERE s.employee_no IN ('EMP-1010', 'EMP-1026', 'EMP-1027', 'EMP-1039', 'EMP-1044')) AS entries`;
      expect(other).toEqual({ leave: 0, entries: 0 });

      // Nothing says demo
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM hr_leave WHERE reason ILIKE '%demo%') + (SELECT count(*)::int FROM hr_roster_ack WHERE note ILIKE '%demo%') + (SELECT count(*)::int FROM hr_attendance_punch WHERE reason ILIKE '%demo%')
             + (SELECT count(*)::int FROM approval_request WHERE kind IN ('hr.leave', 'hr.shift_swap') AND summary ILIKE '%demo%') + (SELECT count(*)::int FROM hr_attendance_import WHERE file_name ILIKE '%demo%' AND file_name <> ${file.fileName}) AS n`;
      expect(demo.n).toBe(0);

      // A second run adds nothing (a roster is found by its scope and week, a leave by its person and reason, a swap by its proposer), and says why for each part
      const before = await counts();
      const again = await seedDemoWorkforce(seedPrisma);
      expect(again.skipped).toBe(false);
      for (const key of ["LV-A", "LV-B", "LV-C", "SW-A", "SW-B", "RO-B", "RO-C"]) expect(again.cases[key], key).toBe("kept");
      expect(again.cases["RO-A"]).toBe("kept");
      expect((await seedDemoWorkforceStaff(seedPrisma)).staff.every((s) => s.outcome === "kept")).toBe(true);
      expect(await counts()).toEqual(before);
      // A run nine days later (a new week): the leave and swap cases and the punches are found, not made again; the new weeks get their rosters (the medical ward's by copying), and the
      // run after that adds nothing
      const later = () => new Date(Date.now() + 9 * 86_400_000);
      const lateRun = await seedDemoWorkforce(seedPrisma, { now: later });
      expect(lateRun.skipped).toBe(false);
      for (const key of ["LV-A", "LV-B", "LV-C", "SW-A", "SW-B"]) expect(lateRun.cases[key], key).toBe("kept");
      expect(lateRun.cases["AT-A"]).toMatch(/^(kept|skipped: NO_SHIFT_STARTED)$/);
      expect((await counts()).leave).toBe(before.leave);
      expect((await counts()).swaps).toBe(before.swaps);
      expect((await counts()).imports).toBe(before.imports);
      const afterLate = await counts();
      await seedDemoWorkforce(seedPrisma, { now: later });
      expect(await counts()).toEqual(afterLate);
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the training, renewal and exit cases (committed, with the owner connection)", () => {
  const authOf = async (db, username) => {
    const user = await db.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    const permissions = buildPermissions(await loadGrantsInEffect(db, { userId: user.id, staffId: user.staffId }, new Date()));
    return { ctx: { userId: user.id, sessionId: null, requestId: null }, caller: { userId: user.id, staffId: user.staffId, perms: permissions } };
  };

  it("makes TR-A to TR-C, RN-A to RN-C and EX-A to EX-D through the services (EXITED only by the job's handler); a second run, a run days later and a run weeks later add nothing; nothing says demo", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB) };
    const counts = async () =>
      (
        await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM app_user)::int AS users, (SELECT count(*) FROM staff)::int AS staff, (SELECT count(*) FROM hr_training_session)::int AS sessions,
          (SELECT count(*) FROM hr_training_attendee)::int AS attendees, (SELECT count(*) FROM hr_training_completion)::int AS completions, (SELECT count(*) FROM hr_renewal_alert)::int AS alerts,
          (SELECT count(*) FROM hr_staff_exit)::int AS exits, (SELECT count(*) FROM hr_exit_clearance WHERE cleared_at IS NOT NULL)::int AS cleared, (SELECT count(*) FROM professional_registration)::int AS registrations,
          (SELECT count(*) FROM hr_roster)::int AS rosters, (SELECT count(*) FROM hr_roster_entry)::int AS entries, (SELECT count(*) FROM approval_request)::int AS requests`
      )[0];
    try {
      const today = hospitalDate(new Date());
      const staffRows = await seedDemoLifecycleStaff(seedPrisma, { now: () => new Date() });
      expect(staffRows.staff).toHaveLength(DEMO_LIFECYCLE_STAFF.length);
      // The full seed of the committed runs above already made every case (the upgrade test below proves the first making on an older database): this run finds them all.
      const first = await seedDemoLifecycle(seedPrisma, { env });
      expect(first.skipped).toBeUndefined();
      expect(Object.keys(first.cases)).toEqual(["TR-A", "TR-B", "TR-C", "RN-A", "RN-B", "RN-C", "EX-A", "EX-B", "EX-C", "EX-D"]);
      for (const [key, outcome] of Object.entries(first.cases)) expect(outcome, key).toBe("kept");
      const idOf = async (no) => (await seedPrisma.$queryRaw`SELECT id::text AS id FROM staff WHERE employee_no = ${no}`)[0].id;
      const hr = await authOf(seedPrisma, "meenakshi.dobhal");
      const trainingOf = async (no) => (await staffTraining({ prisma: seedPrisma, caller: hr.caller, staffId: await idOf(no), now: () => new Date() })).due;

      // TR-A: the FIRE session of yesterday, held; two attended and passed (the database made their completions), one was absent
      const [fire] = await seedPrisma.$queryRaw`SELECT s.id::text AS id, s.status::text AS status, hospital_date(s.starts_at)::text AS day FROM hr_training_session s JOIN hr_training_course c ON c.id = s.course_id WHERE c.code = 'FIRE' AND s.place = 'Seminar hall, ground floor'`;
      expect(fire).toMatchObject({ status: "HELD", day: addDays(today, -1) });
      const marks = await seedPrisma.$queryRaw`SELECT st.employee_no AS no, a.attendance::text AS attendance, a.result::text AS result, (SELECT count(*)::int FROM hr_training_completion k WHERE k.session_id = a.session_id AND k.staff_id = a.staff_id AND k.voided_at IS NULL) AS completions FROM hr_training_attendee a JOIN staff st ON st.id = a.staff_id WHERE a.session_id = ${fire.id}::uuid ORDER BY st.employee_no`;
      expect(marks).toEqual([
        { no: "EMP-1069", attendance: "ATTENDED", result: "PASSED", completions: 1 },
        { no: "EMP-1070", attendance: "ATTENDED", result: "PASSED", completions: 1 },
        { no: "EMP-1071", attendance: "ABSENT", result: null, completions: 0 },
      ]);
      // TR-B: the BLS session a week ahead: four seats, three booked
      const [bls] = await seedPrisma.$queryRaw`SELECT s.status::text AS status, s.capacity, hospital_date(s.starts_at)::text AS day, (SELECT count(*)::int FROM hr_training_attendee a WHERE a.session_id = s.id AND a.removed_at IS NULL) AS booked FROM hr_training_session s JOIN hr_training_course c ON c.id = s.course_id WHERE c.code = 'BLS' AND s.place = 'Skills lab, first floor'`;
      expect(bls).toEqual({ status: "SCHEDULED", capacity: 4, day: addDays(today, 7), booked: 3 });
      // TR-C: BLS current, expiring (20 days), expired; the fourth nurse has BLS and never did FIRE
      const statusOf = (due, code) => due.find((d) => d.course.code === code);
      const current = await trainingOf("EMP-1065");
      const expiring = await trainingOf("EMP-1066");
      const expired = await trainingOf("EMP-1067");
      const noFire = await trainingOf("EMP-1068");
      expect(statusOf(current, "BLS")?.status).toBe("CURRENT");
      expect(statusOf(expiring, "BLS")).toMatchObject({ status: "EXPIRING", validUntil: addDays(today, 20), daysLeft: 20 });
      expect(statusOf(expired, "BLS")).toMatchObject({ status: "EXPIRED", validUntil: addDays(today, -30) });
      expect(statusOf(noFire, "BLS")?.status).toBe("CURRENT");
      expect(statusOf(noFire, "FIRE")?.status).toBe("DUE");
      expect(statusOf(current, "FIRE")?.status).toBe("CURRENT");

      // RN-A to RN-C
      const alerts = await seedPrisma.$queryRaw`
        SELECT st.employee_no AS no, a.threshold::text AS threshold, a.valid_until::text AS "validUntil", a.raised_on::text AS "raisedOn", a.resolved_on::text AS "resolvedOn", ab.username AS "by", a.ack_note AS note
          FROM hr_renewal_alert a JOIN staff st ON st.id = a.staff_id LEFT JOIN app_user ab ON ab.id = a.acknowledged_by_id WHERE st.employee_no IN ('EMP-1072', 'EMP-1073', 'EMP-1074') ORDER BY st.employee_no, a.threshold`;
      expect(alerts).toEqual([
        { no: "EMP-1072", threshold: "D30", validUntil: addDays(today, 25), raisedOn: today, resolvedOn: null, by: null, note: null },
        { no: "EMP-1073", threshold: "EXPIRED", validUntil: addDays(today, -1), raisedOn: today, resolvedOn: null, by: null, note: null },
        { no: "EMP-1074", threshold: "EXPIRED", validUntil: addDays(today, -20), raisedOn: addDays(today, -19), resolvedOn: today, by: "mahesh.dangwal", note: expect.any(String) },
      ]);
      const [renewed] = await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM professional_registration r JOIN staff st ON st.id = r.staff_id WHERE st.employee_no = 'EMP-1074' AND r.verified_at IS NOT NULL AND r.valid_until > ${today}::date`;
      expect(renewed.n).toBe(1);
      // Slice 36: RN-B's doctor still holds the doctor role, so the red flag hr.registration_expired lists him (and not RN-A, whose registration runs, or RN-C, who renewed)
      const lapsed = await createHrModule({ approvals: { registerKind() {}, requestApproval() {} } }).signals.find((x) => x.code === "hr.registration_expired").evaluate(seedPrisma, { today, now: new Date(), threshold: 0 });
      expect(lapsed.items.map((i) => i.ref)).toContain("EMP-1073");
      expect(lapsed.items.map((i) => i.ref)).not.toContain("EMP-1072");
      expect(lapsed.items.map((i) => i.ref)).not.toContain("EMP-1074");
      const ms = await authOf(seedPrisma, "mahesh.dangwal");
      expect((await expiredCount({ prisma: seedPrisma, caller: ms.caller })).waiting).toBeGreaterThanOrEqual(1);

      // EX-A to EX-D
      const exits = await seedPrisma.$queryRaw`
        SELECT st.employee_no AS no, e.status::text AS exit, e.last_working_date::text AS lwd, e.access_ends_at AS "endsAt", st.status::text AS staff, u.access_ends_at AS "loginEnds", e.recorded_by,
               (SELECT count(*)::int FROM hr_exit_clearance c WHERE c.exit_id = e.id AND c.cleared_at IS NOT NULL) AS cleared,
               (SELECT count(*)::int FROM user_role ur WHERE ur.user_id = u.id AND ur.revoked_at IS NULL) AS grants
          FROM (SELECT x.*, (SELECT username FROM app_user WHERE id = x.created_by_id) AS recorded_by FROM hr_staff_exit x) e JOIN staff st ON st.id = e.staff_id JOIN app_user u ON u.staff_id = st.id WHERE st.employee_no IN ('EMP-1075', 'EMP-1076', 'EMP-1077', 'EMP-1078') ORDER BY st.employee_no`;
      const [a, b, c, d] = exits;
      expect(a).toMatchObject({ exit: "OPEN", lwd: addDays(today, 10), staff: "NOTICE", cleared: 2, recorded_by: "pooja.bhatt" });
      expect(new Date(a.endsAt).toISOString()).toBe(accessEndsAtFor(addDays(today, 10)));
      expect(new Date(a.loginEnds).toISOString()).toBe(accessEndsAtFor(addDays(today, 10)));
      const [shift] = await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM hr_roster_entry e JOIN staff st ON st.id = e.staff_id WHERE st.employee_no = 'EMP-1075' AND e.removed_at IS NULL AND e.date > ${addDays(today, 10)}::date`;
      expect(shift.n).toBe(1);
      expect(b).toMatchObject({ exit: "OPEN", lwd: today, staff: "NOTICE", cleared: 0 });
      expect(new Date(b.loginEnds).getTime()).toBeGreaterThan(Date.now()); // access ends tonight, not before
      expect(c).toMatchObject({ exit: "COMPLETED", lwd: addDays(today, -3), staff: "EXITED", cleared: 5, grants: 0 });
      expect(d).toMatchObject({ exit: "WITHDRAWN", staff: "ACTIVE", loginEnds: null });
      const [login] = await seedPrisma.$queryRaw`SELECT (SELECT count(*)::int FROM session s WHERE s.user_id = u.id AND s.revoked_at IS NULL) AS sessions FROM app_user u JOIN staff st ON st.id = u.staff_id WHERE st.employee_no = 'EMP-1077'`;
      expect(login.sessions).toBe(0);

      // Nothing says demo
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM hr_training_session WHERE place ILIKE '%demo%' OR trainer ILIKE '%demo%') + (SELECT count(*)::int FROM hr_training_completion WHERE issuer ILIKE '%demo%' OR certificate_no ILIKE '%demo%')
             + (SELECT count(*)::int FROM hr_renewal_alert WHERE ack_note ILIKE '%demo%') + (SELECT count(*)::int FROM hr_staff_exit WHERE note ILIKE '%demo%' OR withdraw_reason ILIKE '%demo%' OR change_reason ILIKE '%demo%')
             + (SELECT count(*)::int FROM hr_exit_clearance WHERE note ILIKE '%demo%') + (SELECT count(*)::int FROM staff WHERE employee_no BETWEEN 'EMP-1065' AND 'EMP-1078' AND full_name ILIKE '%demo%') AS n`;
      expect(demo.n).toBe(0);

      // A second run adds nothing, and says so for each case
      const before = await counts();
      const again = await seedDemoLifecycle(seedPrisma, { env });
      for (const [key, outcome] of Object.entries(again.cases)) expect(outcome, key).toBe("kept");
      expect((await seedDemoLifecycleStaff(seedPrisma)).staff.every((s) => s.outcome === "kept")).toBe(true);
      expect(await counts()).toEqual(before);
      // Runs three days and six weeks later: the same cases are found, nothing is made again (a registration that has run out is not planted a second time, no alert is raised twice)
      for (const days of [3, 42]) {
        const later = () => new Date(Date.now() + days * 86_400_000);
        const run = await seedDemoLifecycle(seedPrisma, { env, now: later });
        for (const [key, outcome] of Object.entries(run.cases)) expect(outcome, `${key} after ${days} days`).toBe("kept");
        expect(await counts()).toEqual(before);
      }
      // Without the owner connection the registration cases that need it are skipped with a reason and the others still run (here: found)
      const noOwner = await seedDemoLifecycle(seedPrisma, { env: { NODE_ENV: "test" } });
      expect(noOwner.cases["RN-B"]).toBe("skipped: NO_OWNER_CONNECTION");
      expect(noOwner.cases["RN-C"]).toBe("skipped: NO_OWNER_CONNECTION");
      expect(await counts()).toEqual(before);
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the maintenance and biomedical cases (committed, with the owner connection)", () => {
  const authOf = async (db, username) => {
    const user = await db.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    const permissions = buildPermissions(await loadGrantsInEffect(db, { userId: user.id, staffId: user.staffId }, new Date()));
    return { userId: user.id, staffId: user.staffId, permissions };
  };
  const CASES = ["MR-A", "MR-B", "MR-C", "MR-D", "MR-E", "MR-F", "BM-A", "BM-B", "BM-C", "BM-D", "BM-E", "BM-F"];

  it("makes the three people, fifteen assets with contracts, PM and calibrations, and MR-A to MR-F and BM-A to BM-F through the services (MR-A's escalation by the job's handler); a second run, a run days later and runs at a month's end add nothing; nothing says demo", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB) };
    const counts = async () =>
      (
        await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM app_user)::int AS users, (SELECT count(*) FROM staff)::int AS staff, (SELECT count(*) FROM user_role)::int AS grants, (SELECT count(*) FROM fac_asset)::int AS assets,
          (SELECT count(*) FROM fac_asset_contract)::int AS contracts, (SELECT count(*) FROM fac_asset_move)::int AS moves, (SELECT count(*) FROM fac_pm_record)::int AS pm, (SELECT count(*) FROM fac_calibration)::int AS calibrations,
          (SELECT count(*) FROM fac_breakdown)::int AS breakdowns, (SELECT count(*) FROM fac_request)::int AS requests, (SELECT count(*) FROM fac_request_event)::int AS events, (SELECT count(*) FROM fac_request_escalation)::int AS escalations,
          (SELECT count(*) FROM rad_machine WHERE asset_id IS NOT NULL)::int AS linked, (SELECT count(*) FROM rad_machine WHERE out_of_service_since IS NOT NULL)::int AS machines_down,
          (SELECT count(*) FROM job_run)::int AS job_runs, (SELECT count(*) FROM number_series_counter)::int AS counters`
      )[0];
    try {
      const staffRun = await seedDemoFacilitiesStaff(seedPrisma);
      expect(staffRun.staff).toHaveLength(DEMO_FACILITIES_STAFF.length);
      // The full seed of the committed runs above already made every case (the upgrade test below proves the first making on an older database): this run finds them all.
      const first = await seedDemoFacilities(seedPrisma, { env });
      expect(first.skipped).toBe(false);
      expect(Object.keys(first.cases)).toEqual(CASES);
      for (const [key, outcome] of Object.entries(first.cases)) expect(outcome, key).toMatch(/^(kept|created)$/);
      expect(first.assets.created + first.assets.kept).toBe(15);

      // The people: hospital-wide roles, nothing says demo
      const people = await seedPrisma.$queryRaw`
        SELECT s.employee_no AS no, u.username, r.code AS role, ur.unit_id IS NULL AS "hospitalWide", s.full_name AS name
          FROM staff s JOIN app_user u ON u.staff_id = s.id JOIN user_role ur ON ur.user_id = u.id AND ur.revoked_at IS NULL JOIN role r ON r.id = ur.role_id WHERE s.employee_no IN ('EMP-1079', 'EMP-1080', 'EMP-1081') ORDER BY s.employee_no`;
      expect(people.map((p) => [p.no, p.username, p.role, p.hospitalWide])).toEqual([
        ["EMP-1079", "harish.kandpal", "facilities_manager", true],
        ["EMP-1080", "yashpal.rana", "maintenance_technician", true],
        ["EMP-1081", "ruchi.dhyani", "biomedical_engineer", true],
      ]);

      // The assets: fifteen, each kind made by the right person, the radiology machines' four linked and none out of service
      const assets = await seedPrisma.$queryRaw`
        SELECT a.code, a.kind::text AS kind, a.name, a.status::text AS status, a.serial_number AS serial, u.code AS unit, (SELECT username FROM app_user WHERE id = a.created_by_id) AS "madeBy",
               (SELECT count(*)::int FROM fac_asset_contract c WHERE c.asset_id = a.id) AS contracts, (SELECT count(*)::int FROM fac_pm_record p WHERE p.asset_id = a.id) AS pm, (SELECT count(*)::int FROM fac_calibration c WHERE c.asset_id = a.id) AS calibrations,
               (SELECT m.code FROM rad_machine m WHERE m.asset_id = a.id) AS machine
          FROM fac_asset a JOIN unit u ON u.id = a.unit_id ORDER BY a.code`;
      expect(assets).toHaveLength(15);
      expect(assets.filter((a) => a.kind === "BIOMEDICAL")).toHaveLength(12);
      expect(assets.filter((a) => a.kind === "BIOMEDICAL").every((a) => /^BME-\d{5}$/.test(a.code) && a.madeBy === "ruchi.dhyani")).toBe(true);
      expect(assets.filter((a) => a.kind === "FACILITY").every((a) => /^FAC-\d{5}$/.test(a.code) && a.madeBy === "harish.kandpal")).toBe(true);
      expect(assets.filter((a) => a.machine).map((a) => a.machine).sort()).toEqual(["CT-1", "MRI-1", "USG-1", "XR-1"]); // BM-F
      expect(assets.filter((a) => a.contracts > 0)).toHaveLength(13);
      expect(assets.filter((a) => a.pm > 0)).toHaveLength(14); // the monitor of bed 3 has none (BM-A)
      expect(assets.filter((a) => a.calibrations > 0).map((a) => a.serial).sort()).toEqual(["DV-300-1001", "DV-300-1002", "RC-C311-5501"]);
      expect(assets.filter((a) => a.status === "OUT_OF_SERVICE").map((a) => a.serial)).toEqual(["DV-300-1002"]); // BM-C only
      const [radiology] = await seedPrisma.$queryRaw`SELECT count(*)::int AS down FROM rad_machine WHERE out_of_service_since IS NOT NULL`;
      expect(radiology.down).toBe(0); // no radiology machine is out of service: the radiology scenarios keep working

      // BM-A and BM-B through the due list the engineer sees: PM overdue on the monitor of bed 3, calibration due soon on the defibrillator
      const engineer = await authOf(seedPrisma, "ruchi.dhyani");
      const caller = await loadCaller(seedPrisma, { auth: engineer });
      const due = [];
      for (let cursor; ; ) {
        const page = await searchDue({ prisma: seedPrisma, caller, body: cursor ? { cursor } : {}, now: () => new Date() });
        due.push(...page.rows);
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      }
      expect(due.find((r) => r.asset.name === "Patient monitor, ICU bed 3")).toMatchObject({ dueKind: "PM", flag: "PM_OVERDUE" });
      expect(due.find((r) => r.asset.name === "Defibrillator, resuscitation bay" && r.dueKind === "CALIBRATION")).toMatchObject({ flag: "CALIBRATION_DUE_SOON" });
      expect(due.find((r) => r.asset.name === "Ventilator, ICU bed 1")).toBeUndefined(); // serviced and calibrated: nothing due

      // BM-E: the analyser's contract ends 40 days after the day it was made
      const [ending] = await seedPrisma.$queryRaw`SELECT (c.ends_on - hospital_date(c.created_at))::int AS days, c.kind::text AS kind FROM fac_asset_contract c JOIN fac_asset a ON a.id = c.asset_id WHERE a.serial_number = 'RC-C311-5501'`;
      expect(ending).toEqual({ days: 40, kind: "CMC" });

      // BM-C and BM-D: an open breakdown on the ventilator of bed 2; a repaired one on the monitor of bed 1 (down 12 hours)
      const breakdowns = await seedPrisma.$queryRaw`
        SELECT a.serial_number AS serial, a.status::text AS status, b.repaired_at IS NULL AS "open", extract(epoch FROM (coalesce(b.repaired_at, now()) - b.started_at)) / 3600 AS hours
          FROM fac_breakdown b JOIN fac_asset a ON a.id = b.asset_id ORDER BY a.serial_number`;
      expect(breakdowns).toHaveLength(2);
      expect(breakdowns[0]).toMatchObject({ serial: "DV-300-1002", status: "OUT_OF_SERVICE", open: true });
      expect(Number(breakdowns[0].hours)).toBeGreaterThanOrEqual(3);
      expect(breakdowns[1]).toMatchObject({ serial: "PH-MX450-2201", status: "IN_SERVICE", open: false });
      expect(Math.round(Number(breakdowns[1].hours))).toBe(12);

      // The requests
      const requests = await seedPrisma.$queryRaw`
        SELECT r.id::text AS id, r.number, r.state::text AS state, r.priority::text AS priority, r.category::text AS category, r.reopen_count AS reopens, r.description, r.raised_at AS "raisedAt", u.code AS unit,
               (SELECT username FROM app_user WHERE staff_id = r.raised_by_id) AS "raisedBy", (SELECT username FROM app_user WHERE staff_id = r.assignee_id) AS assignee,
               (SELECT username FROM app_user WHERE staff_id = r.done_by_id) AS "doneBy", (SELECT username FROM app_user WHERE staff_id = r.closed_by_id) AS "closedBy", a.serial_number AS asset,
               (SELECT array_agg(x.kind::text ORDER BY x.kind) FROM fac_request_escalation x WHERE x.request_id = r.id) AS escalations,
               (SELECT count(*)::int FROM fac_request_event e WHERE e.request_id = r.id AND e.kind = 'ESCALATED' AND e.by_id IS NULL) AS "escalatedEvents"
          FROM fac_request r JOIN unit u ON u.id = r.unit_id LEFT JOIN fac_asset a ON a.id = r.asset_id ORDER BY r.raised_at, r.number`;
      expect(requests).toHaveLength(8);
      const by = (part) => requests.find((r) => r.description.includes(part));
      // MR-A: critical, raised five hours ago, still NEW, both escalations written by the job (no person)
      const mrA = by("bed 4 wall sockets");
      expect(mrA).toMatchObject({ state: "NEW", priority: "CRITICAL", unit: "ICU", raisedBy: "lalita.rawat", escalations: ["NOT_ASSIGNED", "NOT_DONE"], escalatedEvents: 2 });
      expect(Date.now() - mrA.raisedAt.getTime()).toBeGreaterThanOrEqual(5 * 3_600_000 - 1000);
      expect(Date.now() - mrA.raisedAt.getTime()).toBeLessThan(6 * 3_600_000);
      expect(mrA.raisedAt.getTime()).toBe(requests[0].raisedAt.getTime()); // the oldest
      // MR-B to MR-F
      expect(by("call bell")).toMatchObject({ state: "IN_PROGRESS", priority: "HIGH", assignee: "yashpal.rana", raisedBy: "pushpa.bisht", escalations: null });
      expect(by("tap in the dressing room")).toMatchObject({ state: "DONE", assignee: "yashpal.rana", doneBy: "yashpal.rana", closedBy: null, raisedBy: "pushpa.bisht", unit: "WARD-ORTHO" });
      expect(by("light over bed 2")).toMatchObject({ state: "CLOSED", doneBy: "yashpal.rana", closedBy: "lalita.rawat", unit: "HDU" });
      expect(by("door of the plaster room")).toMatchObject({ state: "ASSIGNED", reopens: 1, assignee: "yashpal.rana", doneBy: null });
      const ac = requests.filter((r) => r.asset === "DK-FTKM-7701");
      expect(ac.map((r) => r.state)).toEqual(["CLOSED", "ASSIGNED", "NEW"]);
      expect(ac.every((r) => r.category === "AIR_CONDITIONING")).toBe(true);
      const manager = await authOf(seedPrisma, "harish.kandpal");
      const managerCaller = await loadCaller(seedPrisma, { auth: manager });
      const detail = async (id) => (await getRequest({ prisma: seedPrisma, caller: managerCaller, id, now: () => new Date() })).request;
      expect((await detail(ac[2].id)).repeatFault).toBe(true); // MR-E: the third in 30 days
      expect((await detail(ac[1].id)).repeatFault).toBe(false);
      expect((await detail(mrA.id)).escalated).toEqual(["NOT_ASSIGNED", "NOT_DONE"]);
      // MR-C waits for a nurse of the orthopaedic ward: Pushpa Bisht may sign it off (she raised it) and the technician may not
      const waiting = await searchSignOff({ prisma: seedPrisma, caller: { ...(await loadCaller(seedPrisma, { auth: await authOf(seedPrisma, "pushpa.bisht") })) }, body: {}, now: () => new Date() });
      expect(waiting.requests.map((r) => r.description)).toContain(by("tap in the dressing room").description);
      // no scenario of another slice is touched: only the two nurses raised requests, and the staff of the other demos hold the roles they held
      expect([...new Set(requests.map((r) => r.raisedBy))].sort()).toEqual(["lalita.rawat", "pushpa.bisht"]);
      const roles = await seedPrisma.$queryRaw`SELECT u.username, array_agg(DISTINCT r.code ORDER BY r.code) AS roles FROM app_user u JOIN user_role ur ON ur.user_id = u.id AND ur.revoked_at IS NULL JOIN role r ON r.id = ur.role_id WHERE u.username IN ('pushpa.bisht', 'lalita.rawat') GROUP BY u.username ORDER BY 1`;
      expect(roles).toEqual([{ username: "lalita.rawat", roles: ["ward_nurse"] }, { username: "pushpa.bisht", roles: ["ward_nurse"] }]);

      // Nothing says demo
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM fac_asset WHERE name ILIKE '%demo%' OR place ILIKE '%demo%' OR make ILIKE '%demo%' OR model ILIKE '%demo%' OR serial_number ILIKE '%demo%') + (SELECT count(*)::int FROM fac_asset_contract WHERE vendor_name ILIKE '%demo%' OR notes ILIKE '%demo%' OR contract_number ILIKE '%demo%')
             + (SELECT count(*)::int FROM fac_pm_record WHERE notes ILIKE '%demo%') + (SELECT count(*)::int FROM fac_calibration WHERE agency ILIKE '%demo%' OR certificate_no ILIKE '%demo%')
             + (SELECT count(*)::int FROM fac_breakdown WHERE description ILIKE '%demo%' OR action_taken ILIKE '%demo%') + (SELECT count(*)::int FROM fac_request WHERE description ILIKE '%demo%' OR place ILIKE '%demo%' OR action_taken ILIKE '%demo%')
             + (SELECT count(*)::int FROM fac_request_event WHERE note ILIKE '%demo%') + (SELECT count(*)::int FROM staff WHERE employee_no BETWEEN 'EMP-1079' AND 'EMP-1081' AND full_name ILIKE '%demo%') AS n`;
      expect(demo.n).toBe(0);

      // A second run adds nothing, and says so for each case
      const before = await counts();
      const again = await seedDemoFacilities(seedPrisma, { env });
      for (const [key, outcome] of Object.entries(again.cases)) expect(outcome, key).toBe("kept");
      expect((await seedDemoFacilitiesStaff(seedPrisma)).staff.every((s) => s.outcome === "kept")).toBe(true);
      expect(await counts()).toEqual(before);
      // Runs three days and six weeks later, on the last day of a month and on 29 February: the same cases are found and nothing is made again (MR-A is not planted or escalated twice)
      const instants = [() => new Date(Date.now() + 3 * 86_400_000), () => new Date(Date.now() + 42 * 86_400_000), () => new Date("2028-02-29T06:00:00.000Z"), () => new Date("2027-01-31T20:00:00.000Z")];
      for (const later of instants) {
        const run = await seedDemoFacilities(seedPrisma, { env, now: later });
        for (const [key, outcome] of Object.entries(run.cases)) expect(outcome, `${key} at ${later().toISOString()}`).toBe("kept");
        expect(await counts()).toEqual(before);
      }
      // Without the owner connection nothing needing it is made, and what exists is found
      const noOwner = await seedDemoFacilities(seedPrisma, { env: { NODE_ENV: "test" } });
      expect(noOwner.cases["MR-A"]).toBe("kept");
      expect(await counts()).toEqual(before);
    } finally {
      await seedPrisma.$disconnect();
    }
  });

  it("skips with a reason instead of failing: a missing login, no owner connection, a missing unit", { timeout: 120_000 }, async () => {
    const seedPrisma = createPrisma({ url: urlFor(testDb().appUrl, PRIVATE_DB), poolMax: 1 });
    try {
      // A client where one of the logins does not exist: the whole step is skipped with its reason and nothing is written
      const noLogin = new Proxy(seedPrisma, {
        get(target, prop) {
          if (prop === "user") return { findUnique: async ({ where }) => (where.username === "harish.kandpal" ? null : target.user.findUnique({ where })) };
          const value = Reflect.get(target, prop, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      expect(await seedDemoFacilities(noLogin, {})).toEqual({ skipped: true, reason: "NO_LOGIN_MANAGER" });
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the housekeeping, waste and licence cases (committed, with the owner connection)", () => {
  const authOf = async (db, username) => {
    const user = await db.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    const permissions = buildPermissions(await loadGrantsInEffect(db, { userId: user.id, staffId: user.staffId }, new Date()));
    return { userId: user.id, staffId: user.staffId, permissions };
  };
  const CASES = ["HK-A", "HK-B", "HK-C", "HK-D", "BW-A", "BW-B", "BW-C", "BW-D", "BW-E", "LC-A", "LC-B", "LC-C", "LC-D", "LC-E", "LC-F", "SD-A", "SD-B", "SD-C", "SD-D"];

  it("makes the three people, the second role of the supervisor and the cases HK-A to HK-D, BW-A to BW-E, LC-A to LC-F and SD-A to SD-D through the services (Missed and the alerts by the jobs' handlers); a second run, a run days later and runs at a month's end add nothing; nothing says demo", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB) };
    const counts = async () =>
      (
        await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM app_user)::int AS users, (SELECT count(*) FROM staff)::int AS staff, (SELECT count(*) FROM user_role)::int AS grants,
          (SELECT count(*) FROM fac_clean_area)::int AS areas, (SELECT count(*) FROM fac_clean_slot)::int AS slots, (SELECT count(*) FROM fac_clean_round)::int AS rounds,
          (SELECT count(*) FROM fac_waste_operator)::int AS operators, (SELECT count(*) FROM fac_waste_entry)::int AS entries, (SELECT count(*) FROM fac_waste_handover)::int AS handovers,
          (SELECT count(*) FROM fac_waste_handover_line)::int AS lines, (SELECT count(*) FROM fac_licence)::int AS licences, (SELECT count(*) FROM fac_licence_term)::int AS terms,
          (SELECT count(*) FROM fac_licence_renewal)::int AS renewals, (SELECT count(*) FROM fac_statutory_duty)::int AS duties, (SELECT count(*) FROM fac_statutory_done)::int AS done,
          (SELECT count(*) FROM fac_compliance_alert)::int AS alerts, (SELECT count(*) FROM number_series_counter)::int AS counters`
      )[0];
    try {
      const staffRun = await seedDemoComplianceStaff(seedPrisma);
      expect(staffRun.staff).toHaveLength(DEMO_COMPLIANCE_STAFF.length);
      // The full seed of the committed runs above already made every case (the upgrade test below proves the first making on an older database): this run finds them all.
      const first = await seedDemoCompliance(seedPrisma, { env });
      expect(first.skipped).toBe(false);
      expect(Object.keys(first.cases)).toEqual(CASES);
      for (const [key, outcome] of Object.entries(first.cases)) expect(outcome, key).toMatch(key === "HK-A" ? /^(kept|created|skipped: NO_ROUND_OPEN_YET)$/ : /^(kept|created)$/);

      // The people: the three new ones hold their roles (the housekeeping staff member on three units), the supervisor holds both of hers
      const people = await seedPrisma.$queryRaw`
        SELECT s.employee_no AS no, u.username, r.code AS role, un.code AS unit FROM staff s JOIN app_user u ON u.staff_id = s.id JOIN user_role ur ON ur.user_id = u.id AND ur.revoked_at IS NULL
          JOIN role r ON r.id = ur.role_id LEFT JOIN unit un ON un.id = ur.unit_id WHERE s.employee_no IN ('EMP-1082', 'EMP-1083', 'EMP-1084', 'EMP-1035') ORDER BY s.employee_no, r.code, un.code`;
      expect(people.map((p) => [p.no, p.username, p.role, p.unit])).toEqual([
        ["EMP-1035", "dharmendra.negi", "housekeeping", null],
        ["EMP-1035", "dharmendra.negi", "housekeeping_supervisor", null],
        ["EMP-1082", "sunita.bhatt", "housekeeping", "HDU"],
        ["EMP-1082", "sunita.bhatt", "housekeeping", "ICU"],
        ["EMP-1082", "sunita.bhatt", "housekeeping", "WARD-MED"],
        ["EMP-1083", "mahesh.joshi", "admin_head", null],
        ["EMP-1084", "kamal.semwal", "waste_incharge", null],
      ]);

      // HK-A, HK-B, HK-D: the areas, made by the supervisor, each with its slots
      const areas = await seedPrisma.$queryRaw`
        SELECT a.id::text AS id, u.code AS unit, a.name, a.risk_level::text AS risk, (SELECT username FROM app_user WHERE id = a.created_by_id) AS "madeBy",
               (SELECT count(*)::int FROM fac_clean_slot s WHERE s.area_id = a.id AND s.active) AS slots,
               (SELECT array_agg(s.time_of_day ORDER BY s.time_of_day) FROM fac_clean_slot s WHERE s.area_id = a.id AND s.kind = 'DEEP') AS deep,
               (SELECT array_agg(DISTINCT s.weekday_mask::int) FROM fac_clean_slot s WHERE s.area_id = a.id AND s.kind = 'DEEP') AS "deepMask"
          FROM fac_clean_area a JOIN unit u ON u.id = a.unit_id WHERE a.name IN ('Patient bays', 'Toilets', 'Corridor and nursing station') AND u.code IN ('ICU', 'WARD-MED', 'HDU') ORDER BY u.code`;
      expect(areas.map((a) => [a.unit, a.name, a.risk, a.madeBy, a.slots])).toEqual([
        ["HDU", "Corridor and nursing station", "MODERATE", "dharmendra.negi", 2],
        ["ICU", "Patient bays", "HIGH", "dharmendra.negi", 7],
        ["WARD-MED", "Toilets", "MODERATE", "dharmendra.negi", 3],
      ]);
      const bays = areas.find((a) => a.name === "Patient bays");
      expect(bays.deep).toEqual(["06:00"]);
      expect(bays.deepMask).toEqual([64]); // Sunday only
      const toilets = areas.find((a) => a.name === "Toilets");
      const corridor = areas.find((a) => a.name === "Corridor and nursing station");
      const rounds = (areaId) =>
        seedPrisma.$queryRaw`
          SELECT r.id::text AS id, r.kind::text AS kind, r.state::text AS state, r.round_on::text AS day, r.due_at AS "dueAt", r.done_at AS "doneAt", r.window_minutes AS "window", r.redo_of_id::text AS "redoOf",
                 (SELECT username FROM app_user WHERE staff_id = r.done_by_id) AS "doneBy", (SELECT username FROM app_user WHERE staff_id = r.inspected_by_id) AS "inspectedBy", r.inspection_reason AS reason,
                 (SELECT username FROM app_user WHERE staff_id = r.requested_by_id) AS "askedBy", r.urgency::text AS urgency, r.missed_at IS NOT NULL AS missed, r.updated_by_id::text AS "updatedBy"
            FROM fac_clean_round r WHERE r.area_id = ${areaId}::uuid ORDER BY r.round_on, r.due_at, r.id`;

      // HK-A: today's rounds are made for every slot (the weekday's); of the rounds before now one passed and, once a second round was open, one failed with its redo round
      const [{ today }] = await seedPrisma.$queryRaw`SELECT hospital_today()::text AS today`;
      const bayRounds = await rounds(bays.id);
      const todays = bayRounds.filter((r) => r.day === today && r.kind !== "REDO");
      expect(todays.filter((r) => r.kind === "ROUTINE").length).toBeGreaterThanOrEqual(6);
      expect(todays.filter((r) => r.kind === "DEEP").length).toBe(new Date(`${today}T00:00:00Z`).getUTCDay() === 0 ? 1 : 0); // deep cleaning on Sundays only
      const passed = bayRounds.filter((r) => r.state === "PASSED");
      expect(passed.length).toBeGreaterThanOrEqual(1);
      expect(passed.every((r) => r.doneBy === "sunita.bhatt" && r.inspectedBy === "dharmendra.negi")).toBe(true);
      const failed = bayRounds.filter((r) => r.state === "FAILED");
      if (failed.length > 0) {
        expect(failed[0]).toMatchObject({ doneBy: "sunita.bhatt", inspectedBy: "dharmendra.negi" });
        expect(failed[0].reason).toContain("floor");
        expect(bayRounds.filter((r) => r.redoOf === failed[0].id)).toHaveLength(1); // its redo round
      }
      expect(bayRounds.some((r) => r.state === "DUE")).toBe(true); // the rest are due

      // HK-B: the oldest day's three rounds: one passed, one done and waiting for inspection, one Missed by the job (no person)
      const toiletRounds = await rounds(toilets.id);
      const firstDay = toiletRounds.filter((r) => r.kind === "ROUTINE").slice(0, 3);
      expect(new Set(firstDay.map((r) => r.day)).size).toBe(1);
      expect(firstDay.map((r) => r.state)).toEqual(["PASSED", "DONE", "MISSED"]);
      expect(firstDay[2]).toMatchObject({ missed: true, doneBy: null });
      expect(firstDay[0].doneAt.getTime()).toBe(firstDay[0].dueAt.getTime() + 10 * 60_000); // on time
      expect(firstDay[2].updatedBy).toBe(SYSTEM_USER_ID);

      // HK-C: the urgent extra cleaning asked for by the medical ward's nurse
      const extra = toiletRounds.filter((r) => r.kind === "EXTRA");
      expect(extra).toHaveLength(1);
      expect(extra[0]).toMatchObject({ askedBy: "pushpa.bisht", urgency: "URGENT", window: 30 });

      // HK-D: a week of history: fourteen rounds, two Missed, two done late, six passed and six waiting for inspection; Cleaning compliance gives numbers
      const week = (await rounds(corridor.id)).filter((r) => r.day < today);
      expect(week).toHaveLength(14);
      expect(new Set(week.map((r) => r.day)).size).toBe(7);
      expect(week.filter((r) => r.state === "MISSED")).toHaveLength(2);
      expect(week.filter((r) => r.state === "PASSED")).toHaveLength(6);
      expect(week.filter((r) => r.state === "DONE")).toHaveLength(6);
      expect(week.filter((r) => r.doneAt && r.doneAt.getTime() > r.dueAt.getTime() + r.window * 60_000)).toHaveLength(2); // late
      const supervisor = await loadCaller(seedPrisma, { auth: await authOf(seedPrisma, "dharmendra.negi") });
      const hdu = (await seedPrisma.$queryRaw`SELECT id::text AS id FROM unit WHERE code = 'HDU'`)[0].id;
      const report = await complianceReport({ prisma: seedPrisma, caller: supervisor, body: { unitId: hdu, from: week[0].day, to: week.at(-1).day, groupBy: "RANGE" }, now: () => new Date() });
      expect(report.report.total.counts).toMatchObject({ due: 14, onTime: 10, late: 2, missed: 2 });

      // BW-D and BW-B: two operators (one whose authorisation has ended); one handover, the bags of yesterday, the operator's own weight within 5%
      const operators = await seedPrisma.$queryRaw`SELECT id::text AS id, name, authorisation_no AS no, authorised_until < hospital_today() AS ended FROM fac_waste_operator WHERE authorisation_no IN ('AUTH-000101', 'AUTH-000102') ORDER BY authorisation_no`;
      expect(operators.map((o) => [o.no, o.ended])).toEqual([["AUTH-000101", false], ["AUTH-000102", true]]);
      const incharge = await loadCaller(seedPrisma, { auth: await authOf(seedPrisma, "kamal.semwal") });
      await expect(
        createHandover({ prisma: seedPrisma, ctx: { userId: (await authOf(seedPrisma, "kamal.semwal")).userId, sessionId: null, requestId: null }, caller: incharge, idem: { key: randomUUID(), scope: "facilities.waste_handover", requestHash: fingerprint("facilities.waste_handover", { operatorId: operators[1].id }) }, body: { operatorId: operators[1].id, vehicleNo: "UK-00-AA-0002", collectorName: "Collector", manifestNo: null, leftOut: [] } }),
      ).rejects.toMatchObject({ status: 409, code: "operator_authorisation_ended" });
      const handovers = await seedPrisma.$queryRaw`
        SELECT h.number, h.operator_grams AS "operatorGrams", (SELECT sum(grams)::int FROM fac_waste_handover_line l WHERE l.handover_id = h.id) AS grams, (SELECT sum(bags)::int FROM fac_waste_handover_line l WHERE l.handover_id = h.id) AS bags,
               (SELECT count(*)::int FROM fac_waste_entry e WHERE e.handover_id = h.id) AS entries, (SELECT username FROM app_user WHERE staff_id = h.handed_over_by_id) AS "by"
          FROM fac_waste_handover h WHERE h.operator_id = ${operators[0].id}::uuid`;
      expect(handovers).toHaveLength(1);
      expect(handovers[0]).toMatchObject({ operatorGrams: 22700, grams: 22300, bags: 11, entries: 4, by: "kamal.semwal" });
      expect(handovers[0].number).toMatch(/^BMW-\d{4}-\d{6}$/);
      expect(weightDifference(handovers[0].grams, handovers[0].operatorGrams).flagged).toBe(false);

      // BW-A: today's bags in four units and all four categories; BW-C waiting over 48 hours; BW-E a corrected entry
      const waiting = await seedPrisma.$queryRaw`
        SELECT u.code AS unit, e.category::text AS category, e.bags, e.grams, (SELECT username FROM app_user WHERE staff_id = e.recorded_by_id) AS "by", e.recorded_at AS "recordedAt"
          FROM fac_waste_entry e JOIN unit u ON u.id = e.unit_id WHERE e.handover_id IS NULL AND e.voided_at IS NULL ORDER BY e.recorded_at`;
      expect(waiting).toHaveLength(7); // five of today, the old ones and the corrected entry
      expect(Date.now() - waiting[0].recordedAt.getTime()).toBeGreaterThan(48 * 3_600_000); // BW-C
      expect(waiting[0]).toMatchObject({ unit: "WARD-ORTHO", category: "YELLOW", bags: 3, grams: 6900, by: "pushpa.bisht" });
      const recent = waiting.slice(1);
      expect(new Set(recent.map((w) => w.unit))).toEqual(new Set(["ICU", "HDU", "WARD-MED", "WARD-ORTHO"]));
      expect(new Set(recent.map((w) => w.category))).toEqual(new Set(["YELLOW", "RED", "WHITE", "BLUE"]));
      const corrected = await seedPrisma.$queryRaw`
        SELECT v.void_reason AS reason, v.bags AS "oldBags", n.bags AS "newBags", n.grams AS "newGrams", n.replaces_id = v.id AS linked, n.handover_id IS NULL AS waiting
          FROM fac_waste_entry v JOIN fac_waste_entry n ON n.replaces_id = v.id WHERE v.voided_at IS NOT NULL`;
      expect(corrected).toEqual([{ reason: expect.stringContaining("corrected"), oldBags: 2, newBags: 3, newGrams: 3600, linked: true, waiting: true }]);
      expect(waiting.some((w) => w.unit === "WARD-ORTHO" && w.category === "RED" && w.bags === 3 && w.grams === 3600)).toBe(true);
      const wasteCounts = await wasteCountsOf({ prisma: seedPrisma, caller: incharge, now: () => new Date() });
      expect(wasteCounts.over48).toBeGreaterThanOrEqual(1);

      // The licences: LC-A due for renewal in 45 days with its alert, LC-B with a renewal open, LC-C on the CT scanner, LC-D expired, LC-E two terms and a renewal closed, LC-F no expiry
      const head = await loadCaller(seedPrisma, { auth: await authOf(seedPrisma, "mahesh.joshi") });
      const lic = await seedPrisma.$queryRaw`
        SELECT l.name, l.kind::text AS kind, l.state::text AS state, l.id::text AS id, (SELECT username FROM app_user WHERE staff_id = l.owner_id) AS owner, a.serial_number AS asset,
               (SELECT count(*)::int FROM fac_licence_term t WHERE t.licence_id = l.id) AS terms, (SELECT count(*)::int FROM fac_licence_term t WHERE t.licence_id = l.id AND t.valid_until IS NULL) AS "noExpiry",
               (SELECT array_agg(r.status::text ORDER BY r.started_at) FROM fac_licence_renewal r WHERE r.licence_id = l.id) AS renewals,
               (SELECT (max(t.valid_until) - hospital_date(max(t.recorded_at)))::int FROM fac_licence_term t WHERE t.licence_id = l.id) AS "daysFromAdded",
               (SELECT array_agg(x.threshold::text ORDER BY x.threshold) FROM fac_compliance_alert x WHERE x.licence_id = l.id) AS alerts
          FROM fac_licence l LEFT JOIN fac_asset a ON a.id = l.asset_id ORDER BY l.name`;
      const licence = (part) => lic.find((l) => l.name.includes(part));
      expect(lic.map((l) => l.name)).toEqual(expect.arrayContaining(["Fire safety certificate", "Biomedical waste authorisation", "Radiation licence, CT scanner", "Drug licence, pharmacy", "Clinical establishment registration", "Lift installation certificate"]));
      expect(licence("Fire safety")).toMatchObject({ kind: "FIRE_SAFETY", owner: "mahesh.joshi", terms: 1 });
      expect(licence("Fire safety").alerts).toContain("LEAD");
      expect(licence("Biomedical waste")).toMatchObject({ kind: "BIOMEDICAL_WASTE", renewals: ["OPEN"] });
      expect(licence("Radiation")).toMatchObject({ kind: "RADIATION", asset: "SM-SGT-6603", owner: "ruchi.dhyani" });
      expect(licence("Drug")).toMatchObject({ kind: "DRUG" });
      expect(licence("Clinical establishment")).toMatchObject({ terms: 2, renewals: ["RENEWED"] });
      expect(licence("Lift")).toMatchObject({ terms: 1, noExpiry: 1 });
      const detailOf = async (id) => (await getLicence({ prisma: seedPrisma, caller: head, id, now: () => new Date() })).licence;
      expect((await detailOf(licence("Fire safety").id)).flags).toContain("RENEWAL_DUE");
      expect((await detailOf(licence("Lift").id)).flags).toContain("NO_EXPIRY");
      expect((await detailOf(licence("Drug").id)).flags).toContain("EXPIRED");
      const expiredNow = (await expiredLicences({ prisma: seedPrisma, now: () => new Date() })).licences;
      expect(expiredNow.find((l) => l.name === "Drug licence, pharmacy")).toMatchObject({ kind: "DRUG" });
      expect(expiredNow.find((l) => l.name === "Drug licence, pharmacy").daysSince).toBeGreaterThanOrEqual(3);

      // The duties: SD-A overdue by 10 days with its alert, SD-B on the generator due in 20 days, SD-C in fixed-date mode, SD-D done 5 days ago
      const duties = await seedPrisma.$queryRaw`
        SELECT d.name, d.id::text AS id, d.mode::text AS mode, d.frequency_months AS months, d.active, (d.due_on - hospital_date(d.created_at))::int AS "dueFromMade", a.serial_number AS asset,
               (SELECT username FROM app_user WHERE staff_id = d.owner_id) AS owner, (SELECT count(*)::int FROM fac_statutory_done x WHERE x.duty_id = d.id) AS done,
               (SELECT (hospital_date(max(x.recorded_at)) - max(x.done_on))::int FROM fac_statutory_done x WHERE x.duty_id = d.id) AS "doneAgo",
               (SELECT array_agg(x.threshold::text ORDER BY x.threshold) FROM fac_compliance_alert x WHERE x.duty_id = d.id) AS alerts
          FROM fac_statutory_duty d LEFT JOIN fac_asset a ON a.id = d.asset_id ORDER BY d.name`;
      const duty = (part) => duties.find((d) => d.name.includes(part));
      expect(duties.map((d) => d.name)).toEqual(expect.arrayContaining(["Fire drill", "Generator annual inspection", "Annual return to the pollution control board", "Monthly water quality test"]));
      expect(duty("Fire drill")).toMatchObject({ months: 3, mode: "FROM_DONE", dueFromMade: -10, done: 0, owner: "mahesh.joshi" });
      expect(duty("Fire drill").alerts).toContain("OVERDUE");
      expect(duty("Generator")).toMatchObject({ dueFromMade: 20, asset: "KL-250-7702", owner: "harish.kandpal" });
      expect(duty("Generator").alerts).toContain("LEAD");
      expect(duty("Annual return")).toMatchObject({ mode: "FIXED", months: 12, done: 1 });
      expect(duty("Monthly water")).toMatchObject({ months: 1, done: 1, doneAgo: 5, mode: "FROM_DONE" });
      const dutyDetail = async (id) => (await getDuty({ prisma: seedPrisma, caller: head, id, now: () => new Date() })).duty;
      expect((await dutyDetail(duty("Fire drill").id)).flags).toContain("OVERDUE");
      const [water] = await seedPrisma.$queryRaw`SELECT (x.done_on - hospital_date(x.recorded_at))::int AS days, (d.due_on - x.done_on) AS gap FROM fac_statutory_done x JOIN fac_statutory_duty d ON d.id = x.duty_id WHERE d.name = 'Monthly water quality test'`;
      expect(water.days).toBe(-5);
      expect(water.gap).toBeGreaterThanOrEqual(28); // a month after it was done

      // Nothing says demo
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM fac_clean_area WHERE name ILIKE '%demo%') + (SELECT count(*)::int FROM fac_clean_round WHERE request_reason ILIKE '%demo%' OR inspection_reason ILIKE '%demo%' OR done_note ILIKE '%demo%')
             + (SELECT count(*)::int FROM fac_waste_operator WHERE name ILIKE '%demo%' OR authorisation_no ILIKE '%demo%') + (SELECT count(*)::int FROM fac_waste_handover WHERE vehicle_no ILIKE '%demo%' OR collector_name ILIKE '%demo%' OR manifest_no ILIKE '%demo%')
             + (SELECT count(*)::int FROM fac_waste_entry WHERE void_reason ILIKE '%demo%') + (SELECT count(*)::int FROM fac_licence WHERE name ILIKE '%demo%' OR authority ILIKE '%demo%')
             + (SELECT count(*)::int FROM fac_licence_term WHERE licence_number ILIKE '%demo%' OR filed_at ILIKE '%demo%' OR no_expiry_reason ILIKE '%demo%') + (SELECT count(*)::int FROM fac_licence_renewal WHERE application_ref ILIKE '%demo%')
             + (SELECT count(*)::int FROM fac_statutory_duty WHERE name ILIKE '%demo%') + (SELECT count(*)::int FROM fac_statutory_done WHERE reference ILIKE '%demo%')
             + (SELECT count(*)::int FROM staff WHERE employee_no BETWEEN 'EMP-1082' AND 'EMP-1084' AND full_name ILIKE '%demo%') AS n`;
      expect(demo.n).toBe(0);
      // no pronoun-gendered text is needed: the texts above use the role or "they"

      // A second run adds nothing, and says so for each case
      const before = await counts();
      const again = await seedDemoCompliance(seedPrisma, { env });
      for (const [key, outcome] of Object.entries(again.cases)) expect(outcome, key).toBe("kept");
      expect((await seedDemoComplianceStaff(seedPrisma)).staff.every((s) => s.outcome === "kept")).toBe(true);
      expect(await counts()).toEqual(before);
      // Runs three days and six weeks later, on the last day of a month, on 29 February and on a Sunday: the same cases are found and nothing is made again
      const instants = [
        () => new Date(Date.now() + 3 * 86_400_000),
        () => new Date(Date.now() + 42 * 86_400_000),
        () => new Date("2028-02-29T06:00:00.000Z"),
        () => new Date("2027-01-31T20:00:00.000Z"),
        () => new Date("2027-01-03T06:00:00.000Z"), // a Sunday
      ];
      for (const later of instants) {
        const run = await seedDemoCompliance(seedPrisma, { env, now: later });
        for (const [key, outcome] of Object.entries(run.cases)) expect(outcome, `${key} at ${later().toISOString()}`).toBe("kept");
        expect(await counts()).toEqual(before);
      }
      // Without the owner connection nothing needing it is made, and what exists is found
      const noOwner = await seedDemoCompliance(seedPrisma, { env: { NODE_ENV: "test" } });
      for (const [key, outcome] of Object.entries(noOwner.cases)) expect(outcome, key).toBe("kept");
      expect(await counts()).toEqual(before);
    } finally {
      await seedPrisma.$disconnect();
    }
  });

  it("skips with a reason instead of failing: a missing login", { timeout: 120_000 }, async () => {
    const seedPrisma = createPrisma({ url: urlFor(testDb().appUrl, PRIVATE_DB), poolMax: 1 });
    try {
      const noLogin = new Proxy(seedPrisma, {
        get(target, prop) {
          if (prop === "user") return { findUnique: async ({ where }) => (where.username === "kamal.semwal" ? null : target.user.findUnique({ where })) };
          const value = Reflect.get(target, prop, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      expect(await seedDemoCompliance(noLogin, {})).toEqual({ skipped: true, reason: "NO_LOGIN_INCHARGE" });
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the incident and alert cases (committed, with the owner connection)", () => {
  const CASES = ["IN-A", "IN-B", "IN-C", "IN-D", "IN-E", "IN-F", "AL-A", "AL-B", "AL-C", "AL-D", "ACK-TIME"];
  const QUALITY_TABLES = ["qa_incident", "qa_incident_action", "qa_incident_event", "alert", "alert_recipient", "alert_event", "alert_ack_setting", "lab_critical_entry", "rad_critical_entry", "encounter", "number_series_counter", "app_user", "staff", "user_role"];
  const countsOf = async (db) => Object.fromEntries(await Promise.all(QUALITY_TABLES.map(async (t) => [t, (await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${t}`))[0].n])));

  it("makes IN-A to IN-F, AL-A to AL-D and the changed time through the services (escalations by the job's handler at past clocks); a second run, runs days later and at a month's end add nothing; nothing says demo", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB) };
    try {
      // The full seed of the committed runs above already made every case: this run finds them all (the upgrade test below proves the first making).
      const first = await seedDemoIncidents(seedPrisma, { env });
      expect(first.skipped).toBe(false);
      expect(Object.keys(first.cases)).toEqual(CASES);
      for (const [key, outcome] of Object.entries(first.cases)) expect(outcome, key).toMatch(/^(kept|created)$/);

      const incident = async (like) =>
        (await seedPrisma.$queryRawUnsafe(
          `SELECT i.id::text AS id, i.number, i.status, i.serious, i.graded_harm AS "gradedHarm", i.investigation_due_on::text AS due, i.closure_note AS "closureNote", i.duplicate_of_id::text AS "duplicateOf",
                  i.reported_at AS "reportedAt", (SELECT username FROM app_user WHERE staff_id = i.reported_by_staff_id) AS reporter, (SELECT username FROM app_user WHERE staff_id = i.investigator_staff_id) AS investigator,
                  (SELECT username FROM app_user WHERE staff_id = i.closed_by_staff_id) AS closer, hospital_today()::text AS today
             FROM qa_incident i WHERE i.description LIKE $1`, `${like}%`))[0];
      const a = await incident("An elderly patient slipped");
      const b = await incident("A double dose of a sedative");
      const c = await incident("A pressure sore");
      const d = await incident("A syringe pump");
      const e = await incident("Two patients with the same first name");
      const f = await incident("I saw the elderly patient fall");
      expect(a).toMatchObject({ status: "REPORTED", reporter: "pushpa.bisht", serious: false });
      expect(b).toMatchObject({ status: "REPORTED", reporter: "lalita.rawat", serious: true });
      expect(c).toMatchObject({ status: "INVESTIGATING", investigator: "surendra.panwar", gradedHarm: "MODERATE" });
      expect(c.due < c.today).toBe(true); // the investigation is overdue
      expect(d).toMatchObject({ status: "FINDINGS_RECORDED", investigator: "ashutosh.nainwal" });
      expect(e).toMatchObject({ status: "CLOSED", investigator: "surendra.panwar", closer: "garima.rana" });
      expect(e.closureNote).toMatch(/Thank you for reporting/);
      expect(e.closer).not.toBe(e.investigator);
      expect(f).toMatchObject({ status: "DECLINED", duplicateOf: a.id, reporter: "lalita.rawat" });
      for (const x of [a, b, c, d, e, f]) expect(x.number).toMatch(/^IR-\d{4}-\d{6,}$/);

      // IN-D: two actions, one done by its owner, one open and overdue
      const actions = await seedPrisma.$queryRaw`
        SELECT x.status, x.due_on < hospital_today() AS late, (SELECT username FROM app_user WHERE staff_id = x.owner_staff_id) AS owner FROM qa_incident_action x WHERE x.incident_id = ${d.id}::uuid ORDER BY x.created_at`;
      expect(actions.map((x) => [x.owner, x.status, x.late])).toEqual([["harish.kandpal", "DONE", false], ["dharmendra.negi", "OPEN", true]]);

      // IN-B: the serious-incident alert, open, never acknowledged, past its 30 minutes (and no level above it to escalate to)
      const alertOf = async (kind, sourceId) =>
        (await seedPrisma.$queryRaw`SELECT id::text AS id, status, level, raised_at AS "raisedAt", level_due_at AS "dueAt", level_due_at < now() AS "pastDue", acknowledged_at AS "ackAt", ack_note AS "ackNote",
            (SELECT username FROM app_user WHERE staff_id = acknowledged_by_staff_id) AS "ackBy", settled_reason AS "settledReason"
          FROM alert WHERE kind = ${kind} AND source_id = ${sourceId}::uuid`)[0];
      const serious = await alertOf("quality.serious_incident", b.id);
      expect(serious).toMatchObject({ status: "OPEN", level: 1, pastDue: true, ackAt: null });
      expect(new Date(serious.raisedAt).getTime()).toBeLessThan(Date.now() - 40 * 60_000);
      expect(await alertOf("quality.serious_incident", a.id)).toBeUndefined();
      const recipientsOf = async (id, level) => (await seedPrisma.$queryRaw`SELECT u.username FROM alert_recipient r JOIN app_user u ON u.staff_id = r.staff_id WHERE r.alert_id = ${id}::uuid AND r.level = ${level} ORDER BY u.username`).map((r) => r.username);
      expect(await recipientsOf(serious.id, 1)).toEqual(expect.arrayContaining(["garima.rana", "mahesh.dangwal"]));
      const eventsOf = async (id) => (await seedPrisma.$queryRaw`SELECT kind, level, at FROM alert_event WHERE alert_id = ${id}::uuid ORDER BY at, created_at`).map((x) => `${x.kind}${x.level ?? ""}`);

      // AL-A, AL-B, AL-D: the lab critical values; AL-C: the radiology finding
      const labEntry = async (value) =>
        (await seedPrisma.$queryRaw`SELECT e.id::text AS id, e.closed_how::text AS "closedHow", (SELECT username FROM app_user WHERE staff_id = e.ordering_doctor_staff_id) AS doctor FROM lab_critical_entry e WHERE e.parameter_code = 'K' AND e.value_text LIKE ${value + "%"}`)[0];
      const alertA = await alertOf("lab.critical_value", (await labEntry("7.1")).id);
      expect(alertA).toMatchObject({ status: "OPEN", level: 1, pastDue: false });
      expect(await recipientsOf(alertA.id, 1)).toEqual(["anil.joshi"]);
      expect(await eventsOf(alertA.id)).toEqual(["RAISED1"]);
      const alertB = await alertOf("lab.critical_value", (await labEntry("6.9")).id);
      expect(alertB).toMatchObject({ status: "OPEN", level: 2 });
      expect(await recipientsOf(alertB.id, 2)).toContain("surendra.panwar");
      expect(await eventsOf(alertB.id)).toEqual(["RAISED1", "ESCALATED2"]);
      const entryD = await labEntry("7.0");
      const alertD = await alertOf("lab.critical_value", entryD.id);
      expect(alertD).toMatchObject({ status: "SETTLED", settledReason: "SOURCE_CLOSED" });
      expect(entryD).toMatchObject({ closedHow: "ACKNOWLEDGED", doctor: "anil.joshi" });
      expect(await eventsOf(alertD.id)).toEqual(["RAISED1", "SETTLED1"]);
      const [rad] = await seedPrisma.$queryRaw`SELECT source_id::text AS id FROM alert WHERE kind = 'radiology.critical_finding' ORDER BY raised_at LIMIT 1`;
      const alertC = await alertOf("radiology.critical_finding", rad.id);
      expect(alertC).toMatchObject({ status: "ACKNOWLEDGED", level: 3, ackBy: "mahesh.dangwal" });
      expect(alertC.ackNote).toMatch(/radiologist/);
      expect(await eventsOf(alertC.id)).toEqual(["RAISED1", "ESCALATED2", "ESCALATED3", "ACKNOWLEDGED3"]);
      expect(await recipientsOf(alertC.id, 3)).toEqual(["mahesh.dangwal"]);
      // Every instant of the escalations is in the past (the handler ran at past clocks)
      const [future] = await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM alert_event WHERE at > now() + interval '1 minute'`;
      expect(future.n).toBe(0);

      // The changed time: two versions, the starting one (nobody) and the medical superintendent's
      const versions = await seedPrisma.$queryRaw`SELECT s.minutes, (SELECT username FROM app_user WHERE staff_id = s.set_by_staff_id) AS "by" FROM alert_ack_setting s WHERE s.kind = 'lab.critical_value' AND s.level = 2 ORDER BY s.effective_from`;
      expect(versions).toEqual([{ minutes: 15, by: null }, { minutes: 20, by: "mahesh.dangwal" }]);

      // Nothing says demo, and no text uses a gendered pronoun for a person
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM qa_incident WHERE description ILIKE '%demo%' OR immediate_action ILIKE '%demo%' OR findings ILIKE '%demo%' OR closure_note ILIKE '%demo%' OR declined_reason ILIKE '%demo%')
             + (SELECT count(*)::int FROM qa_incident_action WHERE description ILIKE '%demo%' OR done_note ILIKE '%demo%') + (SELECT count(*)::int FROM alert WHERE title ILIKE '%demo%' OR ack_note ILIKE '%demo%')
             + (SELECT count(*)::int FROM alert_ack_setting WHERE reason ILIKE '%demo%') AS n`;
      expect(demo.n).toBe(0);
      const [pronouns] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM qa_incident WHERE description ~* '\\m(he|she|him|her|his|hers)\\M' OR immediate_action ~* '\\m(he|she|him|her|his|hers)\\M' OR findings ~* '\\m(he|she|him|her|his|hers)\\M' OR closure_note ~* '\\m(he|she|him|her|his|hers)\\M' OR declined_reason ~* '\\m(he|she|him|her|his|hers)\\M')
             + (SELECT count(*)::int FROM qa_incident_action WHERE description ~* '\\m(he|she|him|her|his|hers)\\M' OR done_note ~* '\\m(he|she|him|her|his|hers)\\M') AS n`;
      expect(pronouns.n).toBe(0);

      // A second run adds nothing to any of the tables, and says so for each case
      const before = await countsOf(seedPrisma);
      const again = await seedDemoIncidents(seedPrisma, { env });
      for (const [key, outcome] of Object.entries(again.cases)) expect(outcome, key).toBe("kept");
      expect(await countsOf(seedPrisma)).toEqual(before);
      // Runs three days and six weeks later, on the last day of a month, on 29 February and on a Sunday: nothing is made again
      const instants = [
        () => new Date(Date.now() + 3 * 86_400_000),
        () => new Date(Date.now() + 42 * 86_400_000),
        () => new Date("2028-02-29T06:00:00.000Z"),
        () => new Date("2027-01-31T20:00:00.000Z"),
        () => new Date("2027-01-03T06:00:00.000Z"), // a Sunday
      ];
      for (const later of instants) {
        const run = await seedDemoIncidents(seedPrisma, { env, now: later });
        for (const [key, outcome] of Object.entries(run.cases)) expect(outcome, `${key} at ${later().toISOString()}`).toBe("kept");
        expect(await countsOf(seedPrisma)).toEqual(before);
      }
      // Without the owner connection what exists is found
      const noOwner = await seedDemoIncidents(seedPrisma, { env: { NODE_ENV: "test" } });
      for (const [key, outcome] of Object.entries(noOwner.cases)) expect(outcome, key).toBe("kept");
      expect(await countsOf(seedPrisma)).toEqual(before);
    } finally {
      await seedPrisma.$disconnect();
    }
  });

  it("skips with a reason instead of failing: a missing login", { timeout: 120_000 }, async () => {
    const seedPrisma = createPrisma({ url: urlFor(testDb().appUrl, PRIVATE_DB), poolMax: 1 });
    try {
      const noLogin = new Proxy(seedPrisma, {
        get(target, prop) {
          if (prop === "user") return { findUnique: async ({ where }) => (where.username === "mahesh.dangwal" ? null : target.user.findUnique({ where })) };
          const value = Reflect.get(target, prop, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      expect(await seedDemoIncidents(noLogin, {})).toEqual({ skipped: true, reason: "NO_LOGIN_SUPERINTENDENT" });
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the feedback and complaint cases (committed, with the owner connection)", () => {
  const CASES = FEEDBACK_CASES;
  const noonOf = (day) => new Date(`${day}T12:00:00+05:30`);
  const TABLES = ["qa_feedback_link", "qa_feedback_response", "qa_complaint", "qa_complaint_event", "alert", "alert_recipient", "alert_event", "encounter", "number_series_counter", "app_user", "staff", "user_role"];
  const countsOf = async (db) => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, (await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${t}`))[0].n])));

  /** Moves hospital_today() of the private copy to `day` (or back to the real date with null): the services and the guards judge the slip window by it. */
  async function moveToday(day) {
    await admin.query("SELECT 1");
    const owner = new pg.Client({ connectionString: urlFor(testDb().ownerUrl, PRIVATE_DB) });
    await owner.connect();
    try {
      await owner.query(`CREATE SCHEMA IF NOT EXISTS his_test_clock;
        CREATE TABLE IF NOT EXISTS his_test_clock.today (one boolean PRIMARY KEY DEFAULT true CHECK (one), today date NOT NULL);
        GRANT USAGE ON SCHEMA his_test_clock TO his_app; GRANT SELECT ON his_test_clock.today TO his_app;
        CREATE OR REPLACE FUNCTION public.hospital_today() RETURNS date LANGUAGE sql STABLE PARALLEL SAFE AS $$ SELECT coalesce((SELECT t.today FROM his_test_clock.today t), public.hospital_date(now())) $$;`);
      if (day === null) await owner.query("DELETE FROM his_test_clock.today");
      else await owner.query("INSERT INTO his_test_clock.today (today) VALUES ($1::date) ON CONFLICT (one) DO UPDATE SET today = EXCLUDED.today", [day]);
    } finally {
      await owner.end();
    }
  }

  it("makes the answers, CP-A to CP-G and one open slip through the services and his_feedback_submit; a second run and runs on later days add nothing; nothing says demo", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl, patientUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 2 });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB), PATIENT_DATABASE_URL: urlFor(patientUrl, PRIVATE_DB) };
    try {
      // The full seed of the committed runs above already made every case: this run finds them all (the upgrade test below proves the first making).
      const first = await seedDemoFeedback(seedPrisma, { env });
      expect(first.skipped).toBe(false);
      expect(Object.keys(first.cases)).toEqual(CASES);
      for (const [key, outcome] of Object.entries(first.cases)) expect(outcome, key).toMatch(/^(kept|created)$/);
      expect(first.onlineAs).toBe("his_patient");
      expect(first.openSlipUrl).toBeNull(); // the address is shown once, by the run that made the slip

      // ---- The answers: three departments, two doctors with 5 or more and one with fewer, both channels, low scores, comments and none, the last 60 days
      const answers = await seedPrisma.$queryRaw`
        SELECT d.code AS department, r.kind, r.channel, r.overall, r.comment, r.received_on::text AS "receivedOn", hospital_today()::text AS today, (SELECT employee_no FROM staff WHERE id = r.doctor_staff_id) AS doctor,
               (SELECT username FROM app_user WHERE id = r.entered_by_id) AS "enteredBy"
          FROM qa_feedback_response r JOIN department d ON d.id = r.department_id`;
      expect(new Set(answers.map((a) => a.department))).toEqual(new Set(["MEDICINE", "ORTHOPAEDICS", "CARDIOLOGY"]));
      const countOf = (dept, doctor) => answers.filter((a) => a.department === dept && a.doctor === doctor && a.kind === "OPD_VISIT").length;
      expect(countOf("MEDICINE", "EMP-1003")).toBeGreaterThanOrEqual(5);
      expect(countOf("MEDICINE", "EMP-1012")).toBeGreaterThanOrEqual(5);
      expect(countOf("ORTHOPAEDICS", "EMP-1013")).toBe(1);
      expect(answers.filter((a) => a.department === "CARDIOLOGY")).toHaveLength(3);
      expect(answers.filter((a) => a.kind === "DISCHARGE")).toHaveLength(4);
      expect(new Set(answers.map((a) => a.channel))).toEqual(new Set(["ONLINE", "PAPER"]));
      expect(answers.some((a) => a.overall <= 2)).toBe(true);
      expect(answers.some((a) => a.comment === null)).toBe(true);
      expect(answers.some((a) => a.comment !== null)).toBe(true);
      const oldest = Math.min(...answers.map((a) => new Date(a.receivedOn).getTime()));
      expect(Date.now() - oldest).toBeGreaterThan(40 * 86_400_000);
      expect(Date.now() - oldest).toBeLessThan(60 * 86_400_000);
      for (const a of answers) expect(a.receivedOn <= a.today, a.receivedOn).toBe(true);
      expect(answers.filter((a) => a.channel === "ONLINE").every((a) => a.enteredBy === "patient_feedback_page")).toBe(true); // the patient page's own system user
      expect(answers.filter((a) => a.channel === "PAPER").every((a) => ["kavita.rawat", "manoj.rautela"].includes(a.enteredBy))).toBe(true);

      // ---- The complaints: each told apart by department, category and words
      const complaints = await seedPrisma.$queryRaw`
        SELECT c.id::text AS id, c.number, c.status, c.source, c.received_via AS "via", c.category, d.code AS department, c.text, c.wants_contact AS "wantsContact", c.received_on::text AS "receivedOn", c.reply_due_on::text AS due,
               c.outcome, c.reply_method AS "replyMethod", hospital_today()::text AS today, (SELECT username FROM app_user WHERE staff_id = c.recorded_by_staff_id) AS "recordedBy",
               (SELECT username FROM app_user WHERE staff_id = c.replied_by_staff_id) AS "repliedBy", (SELECT username FROM app_user WHERE staff_id = c.closed_by_staff_id) AS "closedBy",
               (SELECT username FROM app_user WHERE staff_id = c.withdrawn_by_staff_id) AS "withdrawnBy"
          FROM qa_complaint c JOIN department d ON d.id = c.department_id ORDER BY c.created_at`;
      const byText = (like) => {
        const found = complaints.filter((c) => c.text.startsWith(like));
        expect(found, like).toHaveLength(1);
        return found[0];
      };
      const cpA = byText("The nurse at the front desk");
      const cpB = byText("Waited three hours");
      const cpC = byText("A relative waited forty minutes");
      const cpD = byText("The toilet next to the medicine OPD");
      const cpE = byText("Left without being seen");
      const cpF = byText("The consultation fee was charged twice");
      const cpG = byText("A letter says the follow-up visit");
      expect(cpA).toMatchObject({ status: "OPEN", source: "PATIENT_FORM", via: "ONLINE_FORM", department: "MEDICINE", category: "OTHER", wantsContact: true, receivedOn: cpA.today });
      expect(cpB).toMatchObject({ status: "OPEN", source: "LOW_SCORE", via: "ONLINE_FORM", department: "MEDICINE", category: "OTHER", wantsContact: true });
      expect(cpB.due < cpB.today).toBe(true); // overdue
      expect(cpB.receivedOn).toBe(addDays(cpB.today, -10));
      expect(cpC).toMatchObject({ status: "REPLIED", source: "RECORDED", via: "IN_PERSON", department: "EMERGENCY", category: "WAITING", recordedBy: "kavita.rawat", repliedBy: "ashutosh.nainwal", replyMethod: "PHONE" });
      expect(cpD).toMatchObject({ status: "CLOSED", source: "RECORDED", via: "PHONE", department: "MEDICINE", category: "CLEANLINESS", recordedBy: "sarita.uniyal", repliedBy: "surendra.panwar", closedBy: "surendra.panwar", outcome: "UPHELD" });
      expect(cpE).toMatchObject({ status: "CLOSED", source: "LOW_SCORE", via: "PAPER_FORM", department: "MEDICINE", wantsContact: false, closedBy: "surendra.panwar", outcome: "NOT_UPHELD", repliedBy: null });
      expect(cpF).toMatchObject({ status: "WITHDRAWN", source: "RECORDED", department: "MEDICINE", category: "BILLING", withdrawnBy: "garima.rana" });
      expect(cpG).toMatchObject({ status: "OPEN", source: "RECORDED", via: "LETTER", department: "ORTHOPAEDICS", category: "DOCTOR" });
      for (const c of complaints) expect(c.number).toMatch(/^CP-\d{4}-P?\d{6,}$/);

      // ---- The alerts: raised by the service that made the complaint, or (patient page) by the intake job at the complaint's day; Orthopaedics has no head, so its alert went to level 2
      const alertOf = async (id) =>
        (await seedPrisma.$queryRaw`SELECT a.id::text AS id, a.status, a.level, a.raised_at AS "raisedAt", a.level_due_at < now() AS "pastDue", a.patient_id AS "patientId" FROM alert a WHERE a.kind = 'quality.complaint' AND a.source_id = ${id}::uuid`)[0];
      const recipients = async (alertId, level) => (await seedPrisma.$queryRaw`SELECT u.username FROM alert_recipient r JOIN app_user u ON u.staff_id = r.staff_id WHERE r.alert_id = ${alertId}::uuid AND r.level = ${level}`).map((r) => r.username);
      const events = async (alertId) => (await seedPrisma.$queryRaw`SELECT kind, level FROM alert_event WHERE alert_id = ${alertId}::uuid ORDER BY at, created_at`).map((e) => `${e.kind}${e.level ?? ""}`);
      const alertA = await alertOf(cpA.id);
      expect(alertA).toMatchObject({ status: "OPEN", level: 1, patientId: null });
      expect(await recipients(alertA.id, 1)).toContain("surendra.panwar");
      const alertB = await alertOf(cpB.id);
      expect(alertB).toMatchObject({ status: "OPEN", level: 1, pastDue: true, patientId: null });
      expect(Date.now() - new Date(alertB.raisedAt).getTime()).toBeGreaterThan(9 * 86_400_000);
      const alertG = await alertOf(cpG.id);
      expect(alertG).toMatchObject({ status: "OPEN", level: 2 });
      expect(await recipients(alertG.id, 2)).toContain("mahesh.dangwal");
      expect((await events(alertG.id)).some((e) => e.startsWith("LEVEL_SKIPPED"))).toBe(true);
      for (const c of [cpD, cpE, cpF]) expect(await alertOf(c.id), c.number).toMatchObject({ status: "SETTLED" });
      expect(await alertOf(cpC.id)).toMatchObject({ status: "OPEN" });
      // CP-A and CP-B: the timeline carries the alert only after the job; CP-E and CP-C carry their own steps
      const timeline = async (id) => (await seedPrisma.$queryRaw`SELECT kind FROM qa_complaint_event WHERE complaint_id = ${id}::uuid ORDER BY at, created_at`).map((e) => e.kind);
      expect(await timeline(cpA.id)).toEqual(["RECEIVED", "ALERT_RAISED"]);
      expect(await timeline(cpB.id)).toEqual(["RECEIVED", "ALERT_RAISED"]);
      expect((await timeline(cpD.id)).slice(-2)).toEqual(["REPLIED", "CLOSED"]);
      expect((await timeline(cpF.id)).at(-1)).toBe("WITHDRAWN");

      // ---- The open slip: an open, unexpired link, and its token never stored
      const [slip] = await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM qa_feedback_link WHERE status = 'OPEN' AND expires_on >= hospital_today()`;
      expect(slip.n).toBe(1);
      const [secret] = await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM idempotency_key WHERE scope LIKE 'quality.feedback%' AND (response_status IS NULL OR resource_id IS NULL)`;
      expect(secret.n).toBe(0);

      // ---- Nothing says demo, and no text uses a gendered pronoun for a person
      const [demo] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM qa_complaint WHERE text ILIKE '%demo%' OR reply_text ILIKE '%demo%' OR close_note ILIKE '%demo%' OR withdrawn_reason ILIKE '%demo%')
             + (SELECT count(*)::int FROM qa_feedback_response WHERE comment ILIKE '%demo%') + (SELECT count(*)::int FROM alert WHERE kind = 'quality.complaint' AND title ILIKE '%demo%') AS n`;
      expect(demo.n).toBe(0);
      const [pronouns] = await seedPrisma.$queryRaw`
        SELECT (SELECT count(*)::int FROM qa_complaint WHERE text ~* '\\m(he|she|him|her|his|hers)\\M' OR reply_text ~* '\\m(he|she|him|her|his|hers)\\M' OR close_note ~* '\\m(he|she|him|her|his|hers)\\M' OR withdrawn_reason ~* '\\m(he|she|him|her|his|hers)\\M')
             + (SELECT count(*)::int FROM qa_feedback_response WHERE comment ~* '\\m(he|she|him|her|his|hers)\\M') AS n`;
      expect(pronouns.n).toBe(0);

      // ---- A second run adds nothing to any table, and says kept for every case
      const before = await countsOf(seedPrisma);
      const again = await seedDemoFeedback(seedPrisma, { env });
      for (const [key, outcome] of Object.entries(again.cases)) expect(outcome, key).toBe("kept");
      expect(again.openSlipUrl).toBeNull();
      expect(await countsOf(seedPrisma)).toEqual(before);

      // ---- Runs on later days (the database's own date moved, as the guards and the services judge the slip window by it): three days (visits still inside it), twelve days (outside the window,
      // the slip still open), a month's end and 29 February (the slip expired and no visit is left: nothing is made)
      try {
        for (const day of [addDays(cpA.today, 3), addDays(cpA.today, 12), "2027-01-31", "2028-02-29", "2027-01-03"]) {
          await moveToday(day);
          const run = await seedDemoFeedback(seedPrisma, { env, now: () => noonOf(day) });
          for (const [key, outcome] of Object.entries(run.cases)) expect(outcome, `${key} on ${day}`).toMatch(key === "OPEN-SLIP" ? /^(kept|skipped: NO_VISIT_IN_THE_SLIP_WINDOW)$/ : /^kept$/);
          expect(run.openSlipUrl, day).toBeNull();
          expect(await countsOf(seedPrisma), day).toEqual(before);
        }
      } finally {
        await moveToday(null);
      }
      // Without the owner connection what exists is found; nothing is made
      const noOwner = await seedDemoFeedback(seedPrisma, { env: { NODE_ENV: "test" } });
      for (const [key, outcome] of Object.entries(noOwner.cases)) expect(outcome, key).toBe("kept");
      expect(await countsOf(seedPrisma)).toEqual(before);
    } finally {
      await seedPrisma.$disconnect();
    }
  });

  it("skips with a reason instead of failing: a missing login", { timeout: 120_000 }, async () => {
    const seedPrisma = createPrisma({ url: urlFor(testDb().appUrl, PRIVATE_DB), poolMax: 1 });
    try {
      const noLogin = new Proxy(seedPrisma, {
        get(target, prop) {
          if (prop === "user") return { findUnique: async ({ where }) => (where.username === "garima.rana" ? null : target.user.findUnique({ where })) };
          const value = Reflect.get(target, prop, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      expect(await seedDemoFeedback(noLogin, {})).toEqual({ skipped: true, reason: "NO_LOGIN_QUALITY" });
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, a his_dev seeded before the stay-end slice", () => {
  const OLD_DB = `${PRIVATE_DB}_up`;
  it("upgrades cleanly: the older seed has no stay-end case, the next run adds the eight cases and the emergency MLC case, the one after adds the seven medical records cases and the releases, the last adds the packages and the ten billing and insurance cases, and nothing else changes", { timeout: 600_000 }, async () => {
    const { appUrl, ownerUrl } = testDb();
    if (!/^his_test[a-z0-9_]*$/.test(OLD_DB)) throw new Error("not a test database name");
    await admin.query(`DROP DATABASE IF EXISTS ${OLD_DB}`);
    await admin.query(`CREATE DATABASE ${OLD_DB} TEMPLATE ${TEMPLATE_DB} OWNER his_owner`);
    await admin.query(`REVOKE ALL ON DATABASE ${OLD_DB} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${OLD_DB} TO his_app, his_report, his_maint, his_patient`);
    await admin.query(`ALTER DATABASE ${OLD_DB} SET TimeZone TO 'UTC'`);
    const old = createPrisma({ url: urlFor(appUrl, OLD_DB), poolMax: 2 });
    // The guard's one query answers as his_dev, as in the committed runs above.
    const asDev = (client) => {
      let asked = false;
      return new Proxy(client, {
        get(target, prop) {
          if (prop === "$queryRaw" && !asked) {
            return () => {
              asked = true;
              return Promise.resolve([{ db: "his_dev", role: "his_app" }]);
            };
          }
          const value = Reflect.get(target, prop, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    };
    try {
      // Before this slice: no owner connection (so no stay-end case), as an older his_dev would have been seeded.
      await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test" }, skipStores: true, skipWorkforce: true, skipLifecycle: true, skipFacilities: true, skipIncidents: true, skipFeedback: true });
      const snapshot = async () => (await old.$queryRaw`SELECT (SELECT count(*) FROM admission)::int AS admissions, (SELECT count(*) FROM ed_case)::int AS ed, (SELECT count(*) FROM patient)::int AS patients, (SELECT count(*) FROM ip_end_record)::int AS ends, (SELECT count(*) FROM case_review)::int AS reviews, (SELECT count(*) FROM app_user)::int AS users`)[0];
      const older = await snapshot();
      expect(older.ends).toBe(0);
      await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, skipRecords: true, skipBillingInsurance: true, skipStores: true, skipWorkforce: true, skipLifecycle: true, skipFacilities: true, skipIncidents: true, skipFeedback: true });
      const upgraded = await snapshot();
      expect(upgraded.admissions).toBe(older.admissions + 8);
      expect(upgraded.ends).toBe(8);
      expect(upgraded.ed).toBe(older.ed + 1);
      expect(upgraded.users).toBe(older.users);
      // the older rows are unchanged: the same admissions in the same states
      const [{ ended }] = await old.$queryRaw`SELECT count(*)::int AS ended FROM admission WHERE status::text = 'ENDED'`;
      expect(ended).toBeGreaterThanOrEqual(8);
      // Slice 26: a his_dev seeded up to slice 25 takes the medical records cases and the releases, and nothing else changes.
      expect((await old.$queryRaw`SELECT count(*)::int AS n FROM mrd_chart`)[0].n).toBe(0);
      await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, skipBillingInsurance: true, skipStores: true, skipWorkforce: true, skipLifecycle: true, skipFacilities: true, skipIncidents: true, skipFeedback: true });
      const records = await snapshot();
      expect(records.admissions).toBe(upgraded.admissions + 7);
      expect(records.ed).toBe(upgraded.ed + 1);
      expect(records.ends).toBe(upgraded.ends + 4); // the death and the three LAMAs (the discharges have gate passes)
      expect(records.users).toBe(upgraded.users);
      const [mr] = await old.$queryRaw`
        SELECT (SELECT count(*)::int FROM mrd_chart) AS charts, (SELECT count(*)::int FROM mrd_chart WHERE status = 'CLOSED') AS closed, (SELECT count(*)::int FROM record_release) AS releases,
               (SELECT count(*)::int FROM icd10_code WHERE code = ANY(${RECORDS_DEMO_ICD10.map((c) => c.code)}::text[])) AS codes, (SELECT count(*)::int FROM procedure_code) AS procedures`;
      expect(mr).toEqual({ charts: 6, closed: 3, releases: 5, codes: RECORDS_DEMO_ICD10.length, procedures: RECORDS_DEMO_PROCEDURES.length });
      // the slice 25 rows are unchanged
      const [{ ended: endedAfter }] = await old.$queryRaw`SELECT count(*)::int AS ended FROM admission WHERE status::text = 'ENDED'`;
      expect(endedAfter).toBe(ended + 7);
      // Slice 27: a his_dev seeded up to slice 26 takes the ten billing and insurance cases, and nothing else changes.
      // (the packages need no owner connection, so the first run made them; the cases need it)
      expect((await old.$queryRaw`SELECT count(*)::int AS n FROM billing_package`)[0].n).toBe(3);
      expect((await old.$queryRaw`SELECT count(*)::int AS n FROM ip_admission_package`)[0].n).toBe(0);
      const casesBefore = (await old.$queryRaw`SELECT count(*)::int AS n FROM ins_case`)[0].n;
      await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, skipBillingControls: true, skipStores: true, skipWorkforce: true, skipLifecycle: true, skipFacilities: true, skipIncidents: true, skipFeedback: true });
      const billing = await snapshot();
      expect(billing.admissions).toBe(records.admissions + 10);
      expect(billing.users).toBe(records.users);
      expect(billing.ends).toBe(records.ends); // INS-E, INS-F and INS-G left with a gate pass: no end record
      const [bi] = await old.$queryRaw`
        SELECT (SELECT count(*)::int FROM billing_package) AS packages, (SELECT count(*)::int FROM ins_case) AS cases, (SELECT count(*)::int FROM ins_payer_rule) AS rules,
               (SELECT count(*)::int FROM ip_admission_package WHERE status = 'ACTIVE') AS active, (SELECT count(*)::int FROM ip_admission_package WHERE status = 'PENDING') AS pending`;
      expect(bi).toMatchObject({ packages: 3, rules: 3, active: 1, pending: 1 });
      expect(bi.cases).toBe(casesBefore + 8); // the eight panel admissions (a case opens with each)
      // the slice 26 rows are unchanged
      expect((await old.$queryRaw`SELECT count(*)::int AS n FROM mrd_chart`)[0].n).toBe(6);
      // Slice 28: a his_dev seeded up to slice 27 takes the six billing controls cases and the limit change, and nothing else changes; the limits come with the migration.
      const [lim] = await old.$queryRaw`SELECT (SELECT count(*)::int FROM billing_approval_limit WHERE valid_to IS NULL) AS limits, (SELECT count(*)::int FROM billing_limit_change) AS changes, (SELECT count(*)::int FROM ip_concession) AS concessions`;
      expect(lim.limits).toBeGreaterThanOrEqual(4);
      expect(lim.changes).toBe(0);
      expect(lim.concessions).toBe(0);
      await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, skipStores: true, skipWorkforce: true, skipLifecycle: true, skipFacilities: true, skipIncidents: true, skipFeedback: true });
      const controls = await snapshot();
      expect(controls.admissions).toBe(billing.admissions + 6);
      expect(controls.users).toBe(billing.users);
      expect(controls.ends).toBe(billing.ends);
      const [cn] = await old.$queryRaw`SELECT (SELECT count(*)::int FROM billing_limit_change WHERE status = 'PENDING') AS changes, (SELECT count(*)::int FROM ip_concession) AS concessions, (SELECT count(*)::int FROM ins_case) AS cases`;
      expect(cn).toEqual({ changes: 1, concessions: 4, cases: bi.cases + 1 });
      // the slice 27 rows are unchanged, and a further run adds nothing
      expect((await old.$queryRaw`SELECT count(*)::int AS n FROM ins_case_event`)[0].n).toBeGreaterThan(0);
      await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, skipStores: true, skipWorkforce: true, skipLifecycle: true, skipFacilities: true, skipIncidents: true, skipFeedback: true });
      expect(await snapshot()).toEqual(controls);
      // Slice 29: a his_dev seeded up to slice 28 takes the three stores people, the contracts and levels and the cases PO-A to PO-D, IND-A to IND-C, CNT-A, CNT-B, NF-A, NF-B and LIMP-A, and nothing else changes.
      const stores = async () =>
        (
          await old.$queryRaw`SELECT (SELECT count(*) FROM pharmacy_rate_contract)::int AS contracts, (SELECT count(*) FROM pharmacy_reorder_level)::int AS levels, (SELECT count(*) FROM pharmacy_purchase_order)::int AS orders,
            (SELECT count(*) FROM pharmacy_indent)::int AS indents, (SELECT count(*) FROM pharmacy_stock_count)::int AS counts, (SELECT count(*) FROM pharmacy_non_formulary_use)::int AS nf,
            (SELECT count(*) FROM pharmacy_limit_change)::int AS limits, (SELECT count(*) FROM goods_receipt)::int AS receipts, (SELECT count(*) FROM stock_ledger)::int AS ledger`
        )[0];
      expect(await stores()).toMatchObject({ contracts: 0, levels: 0, orders: 0, indents: 0, counts: 0, nf: 0, limits: 0 });
      const receiptsBefore = (await stores()).receipts;
      await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, skipWorkforce: true, skipLifecycle: true, skipFacilities: true, skipIncidents: true, skipFeedback: true });
      const withStores = await snapshot();
      expect(withStores.users).toBe(controls.users + 3);
      expect(withStores.admissions).toBe(controls.admissions); // the stores cases take no admission and add no patient
      expect(withStores.patients).toBe(controls.patients);
      expect(withStores.ends).toBe(controls.ends);
      expect(await stores()).toMatchObject({ contracts: DEMO_CONTRACTS.length, levels: 9, orders: 4, indents: 3, counts: 2, nf: 2, limits: 1, receipts: receiptsBefore + 2 });
      const [exp] = await old.$queryRaw`SELECT b.expiry_date < hospital_today() AS expired FROM drug_batch b WHERE b.batch_no = ${EXPIRED_BATCH}`;
      expect(exp.expired).toBe(true);
      // a further run (a later day looks the same: every case is found by what it is) adds nothing
      const done = { ...(await stores()), ...withStores };
      await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, skipWorkforce: true, skipLifecycle: true, skipFacilities: true, skipIncidents: true, skipFeedback: true });
      expect({ ...(await stores()), ...(await snapshot()) }).toEqual(done);
      // Slice 30: a his_dev seeded up to slice 29 takes the twelve rostered staff, the norms and the rosters, punches, leave and swaps, and nothing else changes.
      const workforce = async () =>
        (
          await old.$queryRaw`SELECT (SELECT count(*) FROM hr_staffing_norm)::int AS norms, (SELECT count(*) FROM hr_roster)::int AS rosters, (SELECT count(*) FROM hr_roster_entry)::int AS entries,
            (SELECT count(*) FROM hr_attendance_punch)::int AS punches, (SELECT count(*) FROM hr_leave)::int AS leave, (SELECT count(*) FROM hr_shift_swap)::int AS swaps`
        )[0];
      expect(await workforce()).toEqual({ norms: 0, rosters: 0, entries: 0, punches: 0, leave: 0, swaps: 0 });
      await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, skipLifecycle: true, skipFacilities: true, skipIncidents: true, skipFeedback: true });
      const withWorkforce = await snapshot();
      expect(withWorkforce.users).toBe(withStores.users + 12);
      expect(withWorkforce.admissions).toBe(withStores.admissions); // the rosters take no admission and add no patient
      expect(withWorkforce.patients).toBe(withStores.patients);
      expect(withWorkforce.ends).toBe(withStores.ends);
      const upgradedWorkforce = await workforce();
      expect(upgradedWorkforce).toMatchObject({ leave: 3, swaps: 2 });
      expect(upgradedWorkforce.rosters).toBe(4); // the ward this week and next, the ICU next week, the Medicine department this week
      expect(upgradedWorkforce.norms).toBeGreaterThan(20);
      // a further run (and one on a later day: every roster is found by its scope and week, the rest by what it is) adds nothing to what it made
      const doneWorkforce = { ...upgradedWorkforce, ...withWorkforce };
      await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, skipLifecycle: true, skipFacilities: true, skipIncidents: true, skipFeedback: true });
      expect({ ...(await workforce()), ...(await snapshot()) }).toEqual(doneWorkforce);
      // Slice 31: a his_dev seeded up to slice 30 takes the fourteen people and the cases TR-A to TR-C, RN-A to RN-C and EX-A to EX-D, and nothing else changes; the courses come with the platform seed.
      const lifecycle = async () =>
        (
          await old.$queryRaw`SELECT (SELECT count(*) FROM hr_training_session)::int AS sessions, (SELECT count(*) FROM hr_training_completion)::int AS completions, (SELECT count(*) FROM hr_renewal_alert)::int AS alerts,
            (SELECT count(*) FROM hr_staff_exit)::int AS exits, (SELECT count(*) FROM hr_exit_clearance WHERE cleared_at IS NOT NULL)::int AS cleared, (SELECT count(*) FROM hr_roster)::int AS rosters`
        )[0];
      expect(await lifecycle()).toEqual({ sessions: 0, completions: 0, alerts: 0, exits: 0, cleared: 0, rosters: upgradedWorkforce.rosters });
      const lifecycleRun = await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, skipFacilities: true, skipIncidents: true, skipFeedback: true });
      for (const [key, outcome] of Object.entries(lifecycleRun.lifecycle.cases)) expect(outcome, key).toMatch(/^created/);
      const withLifecycle = await snapshot();
      expect(withLifecycle.users).toBe(withWorkforce.users + DEMO_LIFECYCLE_STAFF.length);
      expect(withLifecycle.admissions).toBe(withWorkforce.admissions);
      expect(withLifecycle.patients).toBe(withWorkforce.patients);
      expect(withLifecycle.ends).toBe(withWorkforce.ends);
      const upgradedLifecycle = await lifecycle();
      expect(upgradedLifecycle).toEqual({ sessions: 2, completions: 2 + 4 + 3, alerts: 3, exits: 4, cleared: 2 + 5, rosters: upgradedWorkforce.rosters + 1 });
      // slice 30's rows are unchanged, and a further run adds nothing
      expect(await workforce()).toEqual({ ...upgradedWorkforce, rosters: upgradedWorkforce.rosters + 1, entries: upgradedWorkforce.entries + 1 }); // EX-A's shift on an emergency roster
      const doneLifecycle = { ...upgradedLifecycle, ...withLifecycle };
      await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, skipFacilities: true, skipIncidents: true, skipFeedback: true });
      expect({ ...(await lifecycle()), ...(await snapshot()) }).toEqual(doneLifecycle);
      // Slice 32: a his_dev seeded up to slice 31 takes the three people, the fifteen assets and the cases MR-A to MR-F and BM-A to BM-F, and nothing else changes. First without the owner connection (MR-A,
      // raised five hours ago, needs it: skipped with its reason, the other eleven made), then with it (MR-A made, the rest found).
      const facilities = async () =>
        (
          await old.$queryRaw`SELECT (SELECT count(*) FROM fac_asset)::int AS assets, (SELECT count(*) FROM fac_asset_contract)::int AS contracts, (SELECT count(*) FROM fac_pm_record)::int AS pm, (SELECT count(*) FROM fac_calibration)::int AS calibrations,
            (SELECT count(*) FROM fac_breakdown)::int AS breakdowns, (SELECT count(*) FROM fac_request)::int AS requests, (SELECT count(*) FROM fac_request_escalation)::int AS escalations, (SELECT count(*) FROM rad_machine WHERE asset_id IS NOT NULL)::int AS linked`
        )[0];
      expect(await facilities()).toEqual({ assets: 0, contracts: 0, pm: 0, calibrations: 0, breakdowns: 0, requests: 0, escalations: 0, linked: 0 });
      await seedDemoFacilitiesStaff(old);
      const partial = await seedDemoFacilities(old, { env: { NODE_ENV: "test" } });
      for (const [key, outcome] of Object.entries(partial.cases)) expect(outcome, key).toBe(key === "MR-A" ? "skipped: NO_OWNER_CONNECTION" : "created");
      expect(await facilities()).toEqual({ assets: 15, contracts: 13, pm: 14, calibrations: 3, breakdowns: 2, requests: 7, escalations: 0, linked: 4 });
      const facilitiesRun = await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, skipCompliance: true, skipIncidents: true, skipFeedback: true });
      for (const [key, outcome] of Object.entries(facilitiesRun.facilities.cases)) expect(outcome, key).toBe(key === "MR-A" ? "created" : "kept");
      const withFacilities = await snapshot();
      expect(withFacilities.users).toBe(withLifecycle.users + DEMO_FACILITIES_STAFF.length);
      expect(withFacilities.admissions).toBe(withLifecycle.admissions);
      expect(withFacilities.patients).toBe(withLifecycle.patients);
      expect(withFacilities.ends).toBe(withLifecycle.ends);
      const upgradedFacilities = await facilities();
      expect(upgradedFacilities).toEqual({ assets: 15, contracts: 13, pm: 14, calibrations: 3, breakdowns: 2, requests: 8, escalations: 2, linked: 4 });
      // slice 31's rows are unchanged, and a further run, and one days later, add nothing
      expect(await lifecycle()).toEqual(upgradedLifecycle);
      const doneFacilities = { ...upgradedFacilities, ...withFacilities };
      await runDemoSeed({ prisma: asDev(old), env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, skipCompliance: true, skipIncidents: true, skipFeedback: true });
      expect({ ...(await facilities()), ...(await snapshot()) }).toEqual(doneFacilities);
      const laterRun = await seedDemoFacilities(old, { env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) }, now: () => new Date(Date.now() + 9 * 86_400_000) });
      for (const [key, outcome] of Object.entries(laterRun.cases)) expect(outcome, `${key} nine days later`).toBe("kept");
      expect({ ...(await facilities()), ...(await snapshot()) }).toEqual(doneFacilities);
      // Slice 33: a his_dev seeded up to slice 32 takes the three people, the supervisor's second role and the cases HK-A to HK-D, BW-A to BW-E, LC-A to LC-F and SD-A to SD-D, and nothing else changes.
      // First without the owner connection (what needs the past planted is skipped with its reason, the rest made), then with it (the rest made, what was made found).
      const compliance = async () =>
        (
          await old.$queryRaw`SELECT (SELECT count(*) FROM fac_clean_area)::int AS areas, (SELECT count(*) FROM fac_clean_slot)::int AS slots, (SELECT count(*) FROM fac_clean_round)::int AS rounds, (SELECT count(*) FROM fac_waste_operator)::int AS operators,
            (SELECT count(*) FROM fac_waste_entry)::int AS entries, (SELECT count(*) FROM fac_waste_handover)::int AS handovers, (SELECT count(*) FROM fac_licence)::int AS licences, (SELECT count(*) FROM fac_licence_term)::int AS terms,
            (SELECT count(*) FROM fac_statutory_duty)::int AS duties, (SELECT count(*) FROM fac_compliance_alert)::int AS alerts`
        )[0];
      expect(await compliance()).toEqual({ areas: 0, slots: 0, rounds: 0, operators: 0, entries: 0, handovers: 0, licences: 0, terms: 0, duties: 0, alerts: 0 });
      const ownerEnv = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB) };
      await seedDemoComplianceStaff(old);
      const noOwnerRun = await seedDemoCompliance(old, { env: { NODE_ENV: "test" } });
      const needOwner = ["HK-A", "HK-B", "HK-D", "BW-B", "BW-C", "LC-A", "LC-B", "LC-C", "LC-D", "LC-E", "SD-A", "SD-B"];
      for (const [key, outcome] of Object.entries(noOwnerRun.cases)) expect(outcome, key).toBe(needOwner.includes(key) ? "skipped: NO_OWNER_CONNECTION" : "created");
      expect(await compliance()).toMatchObject({ areas: 3, slots: 12, rounds: 1, operators: 2, entries: 7, handovers: 0, licences: 6, duties: 4, alerts: 2 }); // one round: HK-C's extra cleaning (every other round needs the past); two alerts: the drug licence that has expired and the overdue drill (the others need the past too)
      const complianceRun = await runDemoSeed({ prisma: asDev(old), env: ownerEnv, skipFacilities: false, skipIncidents: true, skipFeedback: true });
      for (const [key, outcome] of Object.entries(complianceRun.compliance.cases)) expect(outcome, key).toMatch(key === "HK-A" ? /^(created|skipped: NO_ROUND_OPEN_YET)$/ : needOwner.includes(key) ? /^created$/ : /^kept$/);
      const withCompliance = await snapshot();
      expect(withCompliance.users).toBe(withFacilities.users + DEMO_COMPLIANCE_STAFF.length - 1); // the three new people (the supervisor already had a login)
      expect(withCompliance.admissions).toBe(withFacilities.admissions);
      expect(withCompliance.patients).toBe(withFacilities.patients);
      expect(withCompliance.ends).toBe(withFacilities.ends);
      const upgradedCompliance = await compliance();
      expect(upgradedCompliance).toMatchObject({ areas: 3, slots: 12, operators: 2, handovers: 1, licences: 6, terms: 7, duties: 4 });
      expect(upgradedCompliance.alerts).toBeGreaterThanOrEqual(5);
      // slice 32's rows are unchanged, and a further run, and one days later, add nothing
      expect(await facilities()).toEqual(upgradedFacilities);
      const doneCompliance = { ...upgradedCompliance, ...withCompliance };
      await runDemoSeed({ prisma: asDev(old), env: ownerEnv, skipIncidents: true, skipFeedback: true });
      expect({ ...(await compliance()), ...(await snapshot()) }).toEqual(doneCompliance);
      const complianceLater = await seedDemoCompliance(old, { env: ownerEnv, now: () => new Date(Date.now() + 9 * 86_400_000) });
      for (const [key, outcome] of Object.entries(complianceLater.cases)) expect(outcome, `${key} nine days later`).toBe("kept");
      expect({ ...(await compliance()), ...(await snapshot()) }).toEqual(doneCompliance);
      // Slice 34: a his_dev seeded up to slice 33 takes the incident cases IN-A to IN-F, the alert cases AL-A to AL-D and the changed time, and nothing else changes (the people and the critical findings they need are older).
      const incidents = async () =>
        (
          await old.$queryRaw`SELECT (SELECT count(*) FROM qa_incident)::int AS incidents, (SELECT count(*) FROM qa_incident_action)::int AS actions, (SELECT count(*) FROM alert)::int AS alerts, (SELECT count(*) FROM alert_ack_setting)::int AS settings,
            (SELECT count(*) FROM lab_critical_entry)::int AS "labEntries", (SELECT count(*) FROM rad_critical_entry)::int AS "radEntries"`
        )[0];
      const olderIncidents = await incidents();
      expect(olderIncidents).toMatchObject({ incidents: 0, actions: 0, settings: 6 }); // the older steps already raise the alerts of the critical values they open
      const incidentsRun = await runDemoSeed({ prisma: asDev(old), env: ownerEnv, skipFeedback: true });
      expect(incidentsRun.incidents.skipped).toBe(false);
      for (const [key, outcome] of Object.entries(incidentsRun.incidents.cases)) expect(outcome, key).toBe("created");
      const upgradedIncidents = await incidents();
      expect(upgradedIncidents).toEqual({ incidents: 6, actions: 2, alerts: olderIncidents.alerts + 4, settings: 7, labEntries: olderIncidents.labEntries + 3, radEntries: olderIncidents.radEntries });
      const withIncidents = await snapshot();
      expect(withIncidents.users).toBe(withCompliance.users);
      expect(withIncidents.admissions).toBe(withCompliance.admissions);
      expect(withIncidents.patients).toBe(withCompliance.patients);
      expect(await compliance()).toEqual(upgradedCompliance);
      // a further run, and one days later, add nothing (slice 35 is held back: its upgrade is next)
      await runDemoSeed({ prisma: asDev(old), env: ownerEnv, skipFeedback: true });
      expect(await incidents()).toEqual(upgradedIncidents);
      const incidentsLater = await seedDemoIncidents(old, { env: ownerEnv, now: () => new Date(Date.now() + 9 * 86_400_000) });
      for (const [key, outcome] of Object.entries(incidentsLater.cases)) expect(outcome, `${key} nine days later`).toBe("kept");
      expect(await incidents()).toEqual(upgradedIncidents);
    } finally {
      await old.$disconnect();
      await admin.query(`DROP DATABASE IF EXISTS ${OLD_DB} WITH (FORCE)`);
    }
  });
});

describe("runDemoSeed, a his_dev seeded before the feedback slice (committed, with the owner connection)", () => {
  const OLD_DB = `${PRIVATE_DB}_fb`;
  it("upgrades cleanly: a his_dev seeded up to slice 34 takes the answers, CP-A to CP-G and the open slip, nothing else changes, and a further run and one days later add nothing", { timeout: 600_000 }, async () => {
    const { appUrl, ownerUrl, patientUrl } = testDb();
    if (!/^his_test[a-z0-9_]*$/.test(OLD_DB)) throw new Error("not a test database name");
    await admin.query(`DROP DATABASE IF EXISTS ${OLD_DB}`);
    await admin.query(`CREATE DATABASE ${OLD_DB} TEMPLATE ${TEMPLATE_DB} OWNER his_owner`);
    await admin.query(`REVOKE ALL ON DATABASE ${OLD_DB} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${OLD_DB} TO his_app, his_report, his_maint, his_patient`);
    await admin.query(`ALTER DATABASE ${OLD_DB} SET TimeZone TO 'UTC'`);
    const old = createPrisma({ url: urlFor(appUrl, OLD_DB), poolMax: 2 });
    const asDev = (client) => {
      let asked = false;
      return new Proxy(client, {
        get(target, prop) {
          if (prop === "$queryRaw" && !asked) {
            return () => {
              asked = true;
              return Promise.resolve([{ db: "his_dev", role: "his_app" }]);
            };
          }
          const value = Reflect.get(target, prop, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    };
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, OLD_DB), PATIENT_DATABASE_URL: urlFor(patientUrl, OLD_DB) };
    try {
      await runDemoSeed({ prisma: asDev(old), env, skipFeedback: true });
      const snapshot = async () =>
        (
          await old.$queryRaw`SELECT (SELECT count(*) FROM app_user)::int AS users, (SELECT count(*) FROM patient)::int AS patients, (SELECT count(*) FROM admission)::int AS admissions, (SELECT count(*) FROM encounter)::int AS encounters,
            (SELECT count(*) FROM qa_incident)::int AS incidents`
        )[0];
      const feedbackRows = async () =>
        (
          await old.$queryRaw`SELECT (SELECT count(*) FROM qa_feedback_response)::int AS responses, (SELECT count(*) FROM qa_complaint)::int AS complaints, (SELECT count(*) FROM qa_feedback_link WHERE status = 'OPEN')::int AS "openLinks",
            (SELECT count(*) FROM alert WHERE kind = 'quality.complaint')::int AS alerts, (SELECT count(*) FROM alert_ack_setting)::int AS settings`
        )[0];
      const older = await snapshot();
      const olderFeedback = await feedbackRows();
      expect(olderFeedback).toMatchObject({ responses: 0, complaints: 0, openLinks: 0, alerts: 0 });
      // Slice 35: a his_dev seeded up to slice 34 takes the answers, the complaint cases CP-A to CP-G and the open slip, and nothing else changes.
      const feedbackEnv = env;
      const feedbackRun = await runDemoSeed({ prisma: asDev(old), env: feedbackEnv });
      expect(feedbackRun.feedback.skipped).toBe(false);
      expect(feedbackRun.feedback.onlineAs).toBe("his_patient");
      expect(feedbackRun.feedback.openSlipUrl).toMatch(/#t=[A-Za-z0-9_-]{43}$/);
      for (const [key, outcome] of Object.entries(feedbackRun.feedback.cases)) expect(outcome, key).toBe("created");
      const upgradedFeedback = await feedbackRows();
      expect(upgradedFeedback).toEqual({ responses: 24, complaints: 7, openLinks: 1, alerts: 7, settings: olderFeedback.settings });
      const withFeedback = await snapshot();
      expect(withFeedback).toEqual(older);
      // the summary names every case and shows the address of the slip once; a further run does not show it again
      const lines = demoSeedSummary(feedbackRun).join("\n");
      expect(lines).toMatch(/Feedback and complaints \(R-ANIL-1 created/);
      expect(lines).toContain(feedbackRun.feedback.openSlipUrl);
      const feedbackAgain = await runDemoSeed({ prisma: asDev(old), env: feedbackEnv });
      expect(feedbackAgain.feedback.openSlipUrl).toBeNull();
      expect(demoSeedSummary(feedbackAgain).join("\n")).not.toMatch(/#t=/);
      expect(await feedbackRows()).toEqual(upgradedFeedback);
      expect(await snapshot()).toEqual(withFeedback);
      const feedbackLater = await seedDemoFeedback(old, { env: feedbackEnv, now: () => new Date(Date.now() + 9 * 86_400_000) });
      for (const [key, outcome] of Object.entries(feedbackLater.cases)) expect(outcome, `${key} nine days later`).toBe("kept");
      expect(await feedbackRows()).toEqual(upgradedFeedback);
    } finally {
      await old.$disconnect();
      await admin.query(`DROP DATABASE IF EXISTS ${OLD_DB} WITH (FORCE)`);
    }
  });
});

describe("demoSeedSummary", () => {
  const rest = { database: "his_dev", patients: { skipped: true }, billing: { added: false } };

  it("says a shared password was set, per login, and never shows it", () => {
    const text = demoSeedSummary({
      ...rest,
      users: [
        { username: "kavita.rawat", role: "front_office", outcome: "created", sharedPassword: true },
        { username: "sunita.pant", role: "billing_head", outcome: "reset", sharedPassword: true },
        { username: "rohit.bisht", role: "cashier", outcome: "kept" },
      ],
    }).join("\n");
    expect(text).toContain(`${"kavita.rawat".padEnd(18)} ${"front_office".padEnd(18)} password: set from DEMO_PASSWORD`);
    expect(text).toContain(`${"sunita.pant".padEnd(18)} ${"billing_head".padEnd(18)} password: set from DEMO_PASSWORD`);
    expect(text).toContain(`${"rohit.bisht".padEnd(18)} ${"cashier".padEnd(18)} existing password kept (add -- --reset-passwords for a new one)`);
    expect(text).not.toContain("Passwords are shown only now");
  });

  it("says when a request left waiting past its date was proposed again", () => {
    const billing = { added: true, servicesCreated: 0, panelsCreated: 0, pricesCreated: 0, pendingCreated: 1, renewed: 1 };
    const text = demoSeedSummary({ ...rest, billing, users: [] }).join("\n");
    expect(text).toContain("Billing: 1 requests waiting for sunita.pant; 1 left waiting past its date withdrawn and proposed again.");
  });

  it("shows a random password once, with the warning", () => {
    const password = newDemoPassword();
    const text = demoSeedSummary({ ...rest, users: [{ username: "anil.joshi", role: "doctor", outcome: "created", password }] }).join("\n");
    expect(text).toContain(`${"anil.joshi".padEnd(18)} ${"doctor".padEnd(18)} password: ${password}`);
    expect(text).toContain("Passwords are shown only now.");
  });

  it("lists the logins later slices added after the demo logins, with the warning, and names the HR cases left without one", () => {
    const password = newDemoPassword();
    const extraStaff = {
      staff: [{ username: "priya.semwal", outcome: "created" }, { username: "anita.bhandari", outcome: "created" }],
      registrations: [],
      grants: [],
      logins: [{ username: "priya.semwal", role: "doctor", outcome: "created", password }],
    };
    const emergencyStaff = { staff: [{ username: "nitin.bahuguna", outcome: "kept" }], logins: [{ username: "nitin.bahuguna", role: "emergency_doctor", outcome: "kept" }] };
    const text = demoSeedSummary({ ...rest, users: [{ username: "anil.joshi", role: "doctor", outcome: "kept" }], extraStaff, emergencyStaff }).join("\n");
    const more = text.indexOf("More demo logins");
    expect(more).toBeGreaterThan(text.indexOf("anil.joshi"));
    expect(text.indexOf(`${"priya.semwal".padEnd(18)} ${"doctor".padEnd(18)} password: ${password}`)).toBeGreaterThan(more);
    expect(text).toContain(`${"nitin.bahuguna".padEnd(18)} ${"emergency_doctor".padEnd(18)} existing password kept (add -- --reset-passwords for a new one)`);
    // The warning follows a password shown in either list.
    expect(text).toContain("Passwords are shown only now.");
    expect(text).toContain("More staff: priya.semwal, anita.bhandari. The HR cases among them (anita.bhandari) have logins nobody has the password of");
    expect(text).not.toContain("anita.bhandari".padEnd(18));
  });
});

describe("demoSeedSummary: professional registrations", () => {
  const rest = { database: "his_dev", users: [], patients: { skipped: true }, billing: { added: false } };

  it("names the registrations verified and the clinical roles granted, and says older clinical grants need a registration", () => {
    const text = demoSeedSummary({
      ...rest,
      registrations: [
        { username: "anil.joshi", profession: "MEDICAL", outcome: "verified" },
        { username: "neha.negi", profession: "PHARMACY", outcome: "kept" },
      ],
      clinicalGrants: [
        { username: "anil.joshi", role: "doctor", outcome: "granted" },
        { username: "neha.negi", role: "pharmacist", outcome: "kept" },
      ],
    }).join("\n");
    expect(text).toContain("Professional registrations: anil.joshi (MEDICAL) entered by pooja.bhatt and verified by meenakshi.dobhal.");
    expect(text).toContain("Clinical roles granted after verification: anil.joshi (doctor).");
    expect(text).toContain("on a his_dev seeded before");
  });

  it("says when every registration was already there", () => {
    const text = demoSeedSummary({ ...rest, registrations: [{ username: "anil.joshi", profession: "MEDICAL", outcome: "kept" }], clinicalGrants: [] }).join("\n");
    expect(text).toContain("Professional registrations: the demo doctor and pharmacist already hold current ones; none added.");
    expect(text).not.toContain("Clinical roles granted");
  });
});

describe("scripts/seed-demo.js", () => {
  const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../scripts/seed-demo.js");
  // No connection settings at all: if the argument check were missing, the
  // script would stop at "DATABASE_URL is not set" (exit 1), never reach a database.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DATABASE_URL|MIGRATION_DATABASE_URL|HIS_)/i.test(k)));

  it.each([["--bogus"], ["--reset-passwords", "--resetpasswords"], ["--reset-passwords=yes"], ["his_test"]])(
    "refuses the arguments %j with exit code 2, without echoing them",
    (...args) => {
      const run = spawnSync(process.execPath, [script, ...args], { env, encoding: "utf8", timeout: 60_000 });
      expect(run.status).toBe(2);
      expect(run.stderr).toMatch(/^Unknown argument\. Usage: npm run db:seed:demo \[-- --reset-passwords\]\. Set DEMO_PASSWORD /);
      for (const a of args) if (a !== "--reset-passwords") expect(run.stderr).not.toContain(a);
      expect(run.stdout).toBe("");
    },
    60_000,
  );

  it.each([
    ["too short", () => newDemoPassword().slice(0, 11)],
    ["too long", () => newDemoPassword().repeat(13)],
  ])("refuses a DEMO_PASSWORD that is %s with exit code 1, before it needs a database, never printing it", (_label, make) => {
    const value = make();
    const run = spawnSync(process.execPath, [script, "--reset-passwords"], { env: { ...env, DEMO_PASSWORD: value }, encoding: "utf8", timeout: 60_000 });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/^Demo seed stopped, nothing was written: DEMO_PASSWORD must have 12 to 256 characters, the rule for a new password\s*$/);
    expect(run.stderr + run.stdout).not.toContain(value);
    expect(run.stdout).toBe("");
  }, 60_000);

  it("accepts a valid DEMO_PASSWORD and goes on to need a database, never printing it", () => {
    const value = `${newDemoPassword()}-${newDemoPassword()}`;
    const run = spawnSync(process.execPath, [script], { env: { ...env, DEMO_PASSWORD: value }, encoding: "utf8", timeout: 60_000 });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/^DATABASE_URL is not set/);
    expect(run.stderr + run.stdout).not.toContain(value);
  }, 60_000);
});

// A his_dev seeded by an older version holds a bed the discharge cases expect free (M-05 was reserved by an earlier seed's case), so only five of the six beds of DC-A to DC-F were free
// and the whole slice was skipped (NO_FREE_BEDS). The seed now adds two spare beds to the Medicine ward and uses them.
describe("runDemoSeed, the discharge cases on a his_dev whose bed is already taken (committed)", () => {
  const DB = `${PRIVATE_DB}b`;
  let own;
  beforeAll(async () => {
    if (!/^his_test[a-z0-9_]*$/.test(DB)) throw new Error("not a test database name");
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`CREATE DATABASE ${DB} TEMPLATE ${TEMPLATE_DB} OWNER his_owner`);
    await admin.query(`REVOKE ALL ON DATABASE ${DB} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${DB} TO his_app, his_report, his_maint, his_patient`);
    await admin.query(`ALTER DATABASE ${DB} SET TimeZone TO 'UTC'`);
    own = new pg.Client({ connectionString: urlFor(testDb().ownerUrl, DB) });
    await own.connect();
  }, 120_000);
  afterAll(async () => {
    await own?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
  });

  it("uses spare beds when one of the six is not free, and makes all six cases", { timeout: 400_000 }, async () => {
    const seedPrisma = createPrisma({ url: urlFor(testDb().appUrl, DB), poolMax: 4 });
    let guardAsked = false;
    let taken = false;
    // The moment the discharge seed first asks for free beds among its six rooms, M-05 is reserved, as on the older his_dev (the bed's guards are off for that one planted change).
    const client = new Proxy(seedPrisma, {
      get(target, prop) {
        if (prop === "$queryRaw") {
          return async (strings, ...values) => {
            if (!guardAsked) {
              guardAsked = true;
              return [{ db: "his_dev", role: "his_app" }];
            }
            if (!taken && Array.isArray(strings) && strings.join("?").includes("JOIN bed_class c") && values.some((v) => Array.isArray(v) && v.includes("M-05"))) {
              taken = true;
              try {
                await own.query("ALTER TABLE bed DISABLE TRIGGER USER");
                await own.query("UPDATE bed SET state = 'RESERVED', version = version + 1 WHERE code = 'M-05'");
              } finally {
                await own.query("ALTER TABLE bed ENABLE TRIGGER USER");
              }
            }
            return target.$queryRaw(strings, ...values);
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    try {
      const result = await runDemoSeed({ prisma: client, env: { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(testDb().ownerUrl, DB) } });
      expect(taken).toBe(true);
      expect(result.discharge).toMatchObject({ skipped: false });
      expect(result.discharge.cases).toHaveLength(6);
      const beds = await seedPrisma.$queryRaw`SELECT code FROM bed WHERE code = ANY(${["M-60", "M-61"]}::text[]) ORDER BY code`;
      expect(beds.map((b) => b.code)).toEqual(["M-60", "M-61"]);
      const [{ n }] = await seedPrisma.$queryRaw`SELECT count(*)::int AS n FROM admission_request WHERE note = ANY(${DC_NOTES}::text[]) AND status = 'ADMITTED'`;
      expect(n).toBe(6);
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});

describe("runDemoSeed, the president's red flags and digest (slice 36; committed, with the owner connection)", () => {
  it("makes the president login, 8 frozen days, one restatement, a shadow and a live digest and a rule change; a second run adds nothing", { timeout: 300_000 }, async () => {
    const { appUrl, ownerUrl, patientUrl } = testDb();
    const seedPrisma = createPrisma({ url: urlFor(appUrl, PRIVATE_DB), poolMax: 4 });
    let asked = 0;
    const client = new Proxy(seedPrisma, {
      get(target, prop) {
        if (prop === "$queryRaw" && asked === 0) {
          return () => {
            asked += 1;
            return Promise.resolve([{ db: "his_dev", role: "his_app" }]);
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const env = { NODE_ENV: "test", MIGRATION_DATABASE_URL: urlFor(ownerUrl, PRIVATE_DB), PATIENT_DATABASE_URL: urlFor(patientUrl, PRIVATE_DB) };
    const counts = async () =>
      (await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM mis_daily_value)::int AS v, (SELECT count(*) FROM mis_restatement)::int AS r, (SELECT count(*) FROM mis_digest)::int AS d,
        (SELECT count(*) FROM mis_digest_flag)::int AS f, (SELECT count(*) FROM mis_red_flag_rule_version)::int AS rv, (SELECT count(*) FROM mis_digest_setting)::int AS s`)[0];
    // Slice 37: everything the monthly MIS seed adds, counted, so a second run is shown to add nothing.
    const monthlyCounts = async () =>
      (await seedPrisma.$queryRaw`SELECT (SELECT count(*) FROM mis_kpi_proposal)::int AS proposals, (SELECT count(*) FROM mis_kpi_definition_version)::int AS versions, (SELECT count(*) FROM mis_monthly_setting)::int AS settings,
        (SELECT count(*) FROM mis_monthly_pack)::int AS packs, (SELECT count(*) FROM mis_monthly_value)::int AS values, (SELECT count(*) FROM mis_scorecard)::int AS scorecards,
        (SELECT count(*) FROM mis_scorecard_query)::int AS queries, (SELECT count(*) FROM mis_scorecard_query_answer)::int AS answers, (SELECT count(*) FROM mis_daily_value)::int AS daily,
        (SELECT count(*) FROM approval_request WHERE kind = 'mis.kpi_definition')::int AS requests`)[0];
    try {
      await runDemoSeed({ prisma: client, env });
      const [president] = await seedPrisma.$queryRaw`
        SELECT u.username, r.code AS role FROM app_user u JOIN staff s ON s.id = u.staff_id JOIN user_role ur ON ur.user_id = u.id JOIN role r ON r.id = ur.role_id WHERE ur.revoked_at IS NULL AND s.employee_no = 'EMP-1085'`;
      expect(president).toEqual({ username: "sudhir.gairola", role: "president" });
      const c1 = await counts();
      expect(c1.v).toBeGreaterThan(0);
      expect(c1.d).toBe(2);
      expect(c1.s).toBe(1);
      expect(c1.rv).toBeGreaterThan(12);
      const digests = await seedPrisma.$queryRaw`SELECT audience AS audience, derived FROM mis_digest ORDER BY date`;
      expect(digests.map((d) => d.audience)).toEqual(["SHADOW", "LIVE"]);
      // Slice 37: the KPI definitions are signed before the digests are built, so both digests' derived figures carry a signed version.
      for (const d of digests) {
        expect(d.derived.map((x) => x.code).sort()).toEqual(["bed_occupancy", "emergency_conversion", "opd_to_inpatient"]);
        expect(d.derived.every((x) => Number.isInteger(x.signedVersion) && x.signedVersion >= 1), JSON.stringify(d.derived)).toBe(true);
      }
      const [job] = await seedPrisma.$queryRaw`SELECT max(version)::int AS v FROM mis_red_flag_rule_version WHERE code = 'platform.job_missed'`;
      expect(job.v).toBe(2);
      // Slice 37: the definitions (garima.rana proposes, mahesh.dangwal signs), the audience, last month's pack, the queries.
      const m1 = await monthlyCounts();
      const versions = await seedPrisma.$queryRaw`SELECT code, version FROM mis_kpi_definition_version`;
      const signedCodes = new Set(versions.map((v) => v.code));
      expect(signedCodes.has("lab_tat_median")).toBe(false);
      expect(signedCodes.has("rad_tat_median")).toBe(false);
      for (const code of ["opd_visits", "clabsi_rate", "cauti_rate", "vap_rate", "doc_opd_consultations"]) expect(signedCodes.has(code), code).toBe(true);
      const [who] = await seedPrisma.$queryRaw`
        SELECT (SELECT username FROM app_user WHERE staff_id = v.proposed_by_staff_id) AS proposer, (SELECT username FROM app_user WHERE staff_id = v.signed_by_staff_id) AS signer
          FROM mis_kpi_definition_version v WHERE v.code = 'opd_visits' AND v.version = 1`;
      expect(who).toEqual({ proposer: "garima.rana", signer: "mahesh.dangwal" });
      const waiting = await seedPrisma.$queryRaw`SELECT p.code FROM mis_kpi_proposal p JOIN approval_request r ON r.subject_id = p.id AND r.kind = 'mis.kpi_definition' WHERE r.status = 'PENDING'`;
      expect(waiting.map((w) => w.code)).toEqual(["opd_visits"]);
      expect(m1.settings).toBe(1);
      expect(m1.packs).toBe(1);
      const [pack] = await seedPrisma.$queryRaw`SELECT audience, month FROM mis_monthly_pack`;
      expect(pack.audience).toBe("LIVE");
      const unsignedValues = await seedPrisma.$queryRaw`SELECT status, value FROM mis_monthly_value WHERE kpi_code IN ('lab_tat_median', 'rad_tat_median')`;
      expect(unsignedValues.every((r) => r.status === "UNSIGNED" && r.value === null)).toBe(true);
      const infection = await seedPrisma.$queryRaw`SELECT status FROM mis_monthly_value WHERE kpi_code IN ('clabsi_rate', 'cauti_rate', 'vap_rate')`;
      expect(infection.map((r) => r.status)).toEqual(["NO_SOURCE", "NO_SOURCE", "NO_SOURCE"]);
      // Queries exist only when a doctor with a login had activity last month; when they do, one is answered by the medical superintendent and one stays open.
      if (m1.queries > 0) {
        expect(m1.queries).toBe(2);
        expect(m1.answers).toBe(1);
        const [answered] = await seedPrisma.$queryRaw`SELECT (SELECT username FROM app_user WHERE staff_id = a.answered_by_staff_id) AS by FROM mis_scorecard_query_answer a`;
        expect(answered.by).toBe("mahesh.dangwal");
      }
      asked = 0; // a second run adds nothing
      await runDemoSeed({ prisma: client, env });
      expect(await counts()).toEqual(c1);
      expect(await monthlyCounts()).toEqual(m1);
    } finally {
      await seedPrisma.$disconnect();
    }
  });
});
