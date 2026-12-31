// The job facilities.compliance_alerts (slice 33, spec E6): the alerts a licence term and a duty have reached on the run's date (the shared alertsToWrite), each exactly once whatever the number of
// runs or racing runs, a missed night caught up by the next run (the sweeper runs the same handler with today's key), no back-fill of a threshold that fell before the item existed (except Expired and
// Overdue), no alert for a surrendered, renewed or inactive subject, a month's end and 29 February, and counts-only logging. The job takes its date from the run key, so no clock is faked; terms and due-set
// times are moved into the past as the owner (backdate) where a test needs an item that existed long ago. Each test makes its own licences and duties and reads only its own alerts.
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JOB_CATALOGUE, JOB_NAMES } from "@his/shared/census-rules";
import { addDays } from "@his/shared/dates";
import { alertSchedule } from "@his/shared/facilities-compliance-rules";
import { runJob } from "#platform/jobs/index.js";
import { asSystem, createTestContext, ownerExec } from "#test/helpers.js";
import { backdate, complianceWorld, F, key, newDuty, newLicence, rnd, termBody, today } from "#test/facilities-compliance-fixtures.js";
import { createFacilitiesModule } from "../../index.js";
import { complianceAlertsJob, raiseComplianceAlerts } from "./compliance.job.js";

let ctx;
let w;
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
beforeAll(async () => {
  ctx = await createTestContext();
  w = await complianceWorld(ctx);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

const runFor = (date) => asSystem(ctx.prisma, (tx) => raiseComplianceAlerts(tx, date));
const alertsOf = async (id) =>
  (await ownerExec("SELECT threshold::text AS threshold, due_on::text AS due_on, raised_on::text AS raised_on, subject_kind::text AS kind FROM fac_compliance_alert WHERE coalesce(licence_id, duty_id) = $1::uuid ORDER BY raised_on, threshold", [id])).rows;
const thresholdsOf = async (id) => (await alertsOf(id)).map((a) => a.threshold).sort();
/** A licence whose single term was recorded long ago (2030-01-01), valid until `until`. */
async function oldLicence(until, over = {}) {
  const lic = await newLicence(w, { name: `Job ${rnd()}`, renewalLeadDays: 90, firstTerm: termBody({ validFrom: "2029-01-01", validUntil: until }), ...over });
  await backdate("fac_licence_term", "fac_licence_term_guard", lic.terms[0].id, "recorded_at", "'2030-01-01T00:00:00Z'::timestamptz");
  return lic;
}
async function oldDuty(due, over = {}) {
  const duty = await newDuty(w, { name: `Job ${rnd()}`, firstDueOn: due, leadDays: 30, ...over });
  await backdate("fac_statutory_duty", "fac_statutory_duty_guard", duty.id, "due_set_at", "'2020-01-01T00:00:00Z'::timestamptz");
  return duty;
}

describe("a licence term", () => {
  it("gets its alerts on the day each threshold is reached: the lead time, 30 days, 7 days and the day after valid-until; a month's end is honoured", async () => {
    const V = "2031-03-31";
    const lic = await oldLicence(V);
    const schedule = alertSchedule("LICENCE", V, 90);
    expect(schedule.map((s) => [s.threshold, s.on])).toEqual([["LEAD", "2030-12-31"], ["DAYS_30", "2031-03-01"], ["DAYS_7", "2031-03-24"], ["EXPIRED", "2031-04-01"]]);
    await runFor("2030-12-30");
    expect(await alertsOf(lic.id)).toEqual([]);
    await runFor("2030-12-31");
    expect((await alertsOf(lic.id)).map((a) => [a.threshold, a.raised_on, a.due_on])).toEqual([["LEAD", "2030-12-31", V]]);
    await runFor("2030-12-31"); // a second run of the same date writes nothing more
    expect(await thresholdsOf(lic.id)).toEqual(["LEAD"]);
    await runFor("2031-03-01");
    await runFor("2031-03-24");
    await runFor("2031-03-31"); // the last valid day: not yet expired
    expect(await thresholdsOf(lic.id)).toEqual(["DAYS_30", "DAYS_7", "LEAD"]);
    await runFor("2031-04-01");
    expect((await alertsOf(lic.id)).find((a) => a.threshold === "EXPIRED")).toMatchObject({ raised_on: "2031-04-01", due_on: V });
    expect(await thresholdsOf(lic.id)).toEqual(["DAYS_30", "DAYS_7", "EXPIRED", "LEAD"]);
  });

  it("a night that was missed is caught up by the next run: it writes every threshold reached since, once", async () => {
    const V = "2031-08-15";
    const lic = await oldLicence(V, { renewalLeadDays: 60 });
    await runFor("2031-06-16"); // LEAD (2031-06-16)
    expect(await thresholdsOf(lic.id)).toEqual(["LEAD"]);
    const counts = await runFor("2031-08-10"); // two nights' work in one: DAYS_30 (07-16), DAYS_7 (08-08)
    expect(counts.raised_days_30).toBeGreaterThanOrEqual(1);
    expect(await thresholdsOf(lic.id)).toEqual(["DAYS_30", "DAYS_7", "LEAD"]);
    await runFor("2031-12-01"); // the sweeper's late run: EXPIRED, never the others again
    expect(await thresholdsOf(lic.id)).toEqual(["DAYS_30", "DAYS_7", "EXPIRED", "LEAD"]);
  });

  it("a lead time of 30 days or less has no 30-day alert; the 7-day alert is always written", async () => {
    const V = "2031-09-30";
    const lic = await oldLicence(V, { renewalLeadDays: 20 });
    await runFor("2031-10-02");
    expect(await thresholdsOf(lic.id)).toEqual(["DAYS_7", "EXPIRED", "LEAD"]);
  });

  it("a threshold that fell before the term was recorded is not written for the days that have gone, but Expired is; a term recorded already expired is Expired only", async () => {
    const lic = await newLicence(w, { name: `Fresh ${rnd()}`, renewalLeadDays: 90, firstTerm: termBody({ validFrom: addDays(today(), -300), validUntil: addDays(today(), 10) }) });
    await runFor(addDays(today(), 20));
    expect(await thresholdsOf(lic.id)).toEqual(["DAYS_7", "EXPIRED"]); // LEAD (today-80) and DAYS_30 (today-20) came before the term existed
    const late = await newLicence(w, { name: `Late ${rnd()}`, firstTerm: termBody({ validFrom: addDays(today(), -400), validUntil: addDays(today(), -5) }) });
    await runFor(today());
    expect(await thresholdsOf(late.id)).toEqual(["EXPIRED"]);
  });

  it("raises nothing for a licence that is renewed (a later term), surrendered, without a term or without an expiry, and nothing for the old term of a renewed one", async () => {
    const V = "2031-05-31";
    const renewed = await oldLicence(V);
    const r = await w.admin.browser.post(`${F}/licences/${renewed.id}/terms`, termBody({ validFrom: "2031-06-01", validUntil: "2032-05-31" }), key());
    expect(r.status).toBe(201);
    const surrendered = await oldLicence(V);
    expect((await w.admin.browser.post(`${F}/licences/${surrendered.id}/surrender`, { reason: "The service closed" })).status).toBe(200);
    const none = await newLicence(w, { name: `None ${rnd()}` });
    const forever = await newLicence(w, { name: `Forever ${rnd()}`, firstTerm: termBody({ validFrom: "2010-01-01", validUntil: null, noExpiryReason: "Registered for life" }) });
    await runFor("2031-06-05");
    for (const lic of [renewed, surrendered, none, forever]) expect(await alertsOf(lic.id)).toEqual([]);
    // the new term has its own alerts on its own dates
    await runFor("2032-05-31");
    expect((await alertsOf(renewed.id)).every((a) => a.due_on === "2032-05-31")).toBe(true);
    expect(await thresholdsOf(renewed.id)).toEqual(["DAYS_30", "DAYS_7", "LEAD"]);
  });
});

describe("a statutory duty", () => {
  it("gets its lead-time alert and, the day after its due date, Overdue; a due date of 29 February is honoured", async () => {
    const due = "2032-02-29";
    const duty = await oldDuty(due);
    expect(alertSchedule("DUTY", due, 30).map((s) => [s.threshold, s.on])).toEqual([["LEAD", "2032-01-30"], ["OVERDUE", "2032-03-01"]]);
    await runFor("2032-01-29");
    expect(await alertsOf(duty.id)).toEqual([]);
    await runFor("2032-01-30");
    await runFor("2032-02-29"); // the due day itself: not overdue
    expect(await thresholdsOf(duty.id)).toEqual(["LEAD"]);
    await runFor("2032-03-01");
    expect((await alertsOf(duty.id)).find((a) => a.threshold === "OVERDUE")).toMatchObject({ raised_on: "2032-03-01", due_on: due, kind: "DUTY" });
    await runFor("2032-03-01");
    expect(await thresholdsOf(duty.id)).toEqual(["LEAD", "OVERDUE"]);
  });

  it("a duty added already overdue gets Overdue only; one added inside its lead time gets nothing for the days that have gone", async () => {
    const overdue = await newDuty(w, { name: `Over ${rnd()}`, firstDueOn: addDays(today(), -10) });
    const soon = await newDuty(w, { name: `Soon ${rnd()}`, firstDueOn: addDays(today(), 10) });
    await runFor(addDays(today(), 1));
    expect(await thresholdsOf(overdue.id)).toEqual(["OVERDUE"]);
    expect(await alertsOf(soon.id)).toEqual([]);
    await runFor(addDays(today(), 11));
    expect(await thresholdsOf(soon.id)).toEqual(["OVERDUE"]);
  });

  it("raises nothing once the duty is done (a new due date), made inactive, or complete; the new due date has its own alerts", async () => {
    const due = "2025-01-31";
    const done = await oldDuty(due, { frequencyMonths: 1, mode: "FIXED" });
    const inactive = await oldDuty(due);
    const once = await oldDuty(due, { frequencyMonths: null });
    const okDone = await w.admin.browser.post(`${F}/duties/${done.id}/done`, { doneOn: "2025-01-20", reference: `CERT-${rnd()}` }, key());
    expect(okDone.body.duty.dueOn).toBe("2025-02-28");
    expect((await w.admin.browser.post(`${F}/duties/${inactive.id}/deactivate`, { reason: "The lift was removed" })).status).toBe(200);
    expect((await w.admin.browser.post(`${F}/duties/${once.id}/done`, { doneOn: "2025-01-20", reference: `CERT-${rnd()}` }, key())).status).toBe(201);
    await runFor("2025-02-05");
    expect(await alertsOf(inactive.id)).toEqual([]);
    expect(await alertsOf(once.id)).toEqual([]);
    expect(await alertsOf(done.id)).toEqual([]); // the new due date (28 Feb) was set today: its lead-time day has gone
    await runFor("2025-03-01");
    expect((await alertsOf(done.id)).map((a) => [a.threshold, a.due_on])).toEqual([["OVERDUE", "2025-02-28"]]);
  });
});

describe("repeated and racing runs", () => {
  it("write each alert once: four runs of one date at once, and then again", async () => {
    const lic = await oldLicence("2032-06-30");
    const duty = await oldDuty("2032-06-30");
    const date = "2032-07-02";
    const counts = await Promise.all([runFor(date), runFor(date), runFor(date), runFor(date)]);
    const total = (k) => counts.reduce((s, c) => s + c[k], 0);
    expect(await thresholdsOf(lic.id)).toEqual(["DAYS_30", "DAYS_7", "EXPIRED", "LEAD"]);
    expect(await thresholdsOf(duty.id)).toEqual(["LEAD", "OVERDUE"]);
    expect(total("raised_expired")).toBeGreaterThanOrEqual(1);
    const again = await runFor(date);
    expect(Object.values(again).reduce((s, n) => s + n, 0)).toBe(0);
    const rows = (await ownerExec("SELECT count(*)::int AS n FROM fac_compliance_alert WHERE licence_id = $1::uuid", [lic.id])).rows[0].n;
    expect(rows).toBe(4);
  });

  it("the same run key is claimed once through the job runner, and a write that races the job still leaves each alert once", async () => {
    const lic = await oldLicence("2032-09-30");
    const logger = pino({ level: "silent" });
    const runKey = "2032-10-02";
    const job = complianceAlertsJob();
    const [a, b] = await Promise.all([runJob({ prisma: ctx.prisma, config, logger, job, runKey, workerId: "test-worker" }), runJob({ prisma: ctx.prisma, config, logger, job, runKey, workerId: "test-worker" })]);
    expect([a.outcome, b.outcome].sort()).toEqual(["NOT_CLAIMED", "SUCCEEDED"]);
    expect(await thresholdsOf(lic.id)).toEqual(["DAYS_30", "DAYS_7", "EXPIRED", "LEAD"]);
    const { rows } = await ownerExec("SELECT status FROM job_run WHERE job = $1 AND run_key = $2", [JOB_NAMES.FACILITIES_COMPLIANCE_ALERTS, runKey]);
    expect(rows.map((r) => r.status)).toEqual(["SUCCEEDED"]);
  });

  it("an alert row written twice by hand is refused by the unique key (raw SQL), and a bad run key is skipped", async () => {
    const lic = await oldLicence("2032-11-30");
    await runFor("2032-12-02");
    await expect(
      asSystem(ctx.prisma, (tx) =>
        tx.$executeRaw`INSERT INTO fac_compliance_alert (subject_kind, licence_id, due_on, threshold, raised_on) VALUES ('LICENCE', ${lic.id}::uuid, '2032-11-30'::date, 'EXPIRED', '2032-12-02'::date)`,
      ),
    ).rejects.toBeTruthy();
    const res = await runJob({ prisma: ctx.prisma, config, logger: pino({ level: "silent" }), job: complianceAlertsJob(), runKey: "not-a-date", workerId: "test-worker" }).catch((e) => ({ outcome: String(e) }));
    expect(res.outcome).not.toBe("SUCCEEDED");
  });
});

describe("the job's place in the system", () => {
  it("is in the catalogue as Raise licence and statutory duty alerts at 00:20 with a 180 minute deadline, and the facilities module registers it", () => {
    expect(JOB_CATALOGUE[JOB_NAMES.FACILITIES_COMPLIANCE_ALERTS]).toMatchObject({ label: "Raise licence and statutory duty alerts", cron: "20 0 * * *", keyKind: "DATE", deadline: { dayOffset: 0, minutes: 180 } });
    expect(createFacilitiesModule().jobs.map((j) => j.name)).toContain(JOB_NAMES.FACILITIES_COMPLIANCE_ALERTS);
  });

  it("logs counts only: no licence or duty name, no id, no date", async () => {
    const lic = await oldLicence("2033-03-31", { name: `Secret licence name ${rnd()}` });
    const lines = [];
    const logger = pino({ level: "info" }, { write: (s) => lines.push(s) });
    const res = await runJob({ prisma: ctx.prisma, config, logger, job: complianceAlertsJob(), runKey: "2033-04-02", workerId: "test-worker" });
    expect(res.outcome).toBe("SUCCEEDED");
    expect(Object.keys(res.counts).sort()).toEqual(["raised_days_30", "raised_days_7", "raised_expired", "raised_lead", "raised_overdue"]);
    const text = lines.join("\n");
    expect(text).not.toContain(lic.name);
    expect(text).not.toContain(lic.id);
    expect(text).not.toContain("2033-03-31");
  });
});
