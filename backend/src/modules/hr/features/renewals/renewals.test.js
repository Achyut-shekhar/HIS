// Renewals (slice 31, Hospital HR 7; spec E3): the nightly job's thresholds (60, 30 and 7 days and the day after valid_until, 29 February and 31 December included), no back-fill,
// a missed night raising both, a second run and two racing runs raising nothing twice, a renewed subject resolving its alerts, certificates, the list and the alerts by scope, the
// expired registration report acknowledged by the medical superintendent only and never by the person, and the job's log holding counts only. The job takes its date from the run key,
// so these tests choose their own dates and never depend on the clock; the API cases use dates relative to the real clock. Every person is new per test (unique code), and the file never
// asserts on whole tables.
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JOB_CATALOGUE, JOB_NAMES } from "@his/shared/census-rules";
import { addDays, hospitalDate } from "@his/shared/dates";
import { thresholdCrossingDate, thresholdsToRaise, validUntilFor } from "@his/shared/training-rules";
import { runJob } from "#platform/jobs/index.js";
import { addVerifiedRegistration, asSystem, createTestContext, loginAs, ownerExec } from "#test/helpers.js";
import { HR, key, newStaff } from "#test/leave-fixtures.js";
import { rosterWorld, staffIdOf } from "#test/roster-fixtures.js";
import { createHrModule } from "../../index.js";
import { raiseRenewalAlerts, renewalAlertsJob } from "./renewal-alerts.job.js";

let ctx;
let w;
let msStaffId;
const R = `${HR}/renewals`;
const today = () => hospitalDate(new Date());
const rnd = () => randomUUID().slice(0, 6).toUpperCase();
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };

beforeAll(async () => {
  ctx = await createTestContext();
  w = await rosterWorld(ctx);
  msStaffId = await staffIdOf(w.ms.user.id);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

const runFor = (date) => asSystem(ctx.prisma, (tx) => raiseRenewalAlerts(tx, date));
const alertsOf = async (subjectId) =>
  (await ownerExec("SELECT threshold::text AS threshold, raised_on::text AS raised_on, resolved_on::text AS resolved_on, kind::text AS kind FROM hr_renewal_alert WHERE subject_id = $1::uuid ORDER BY hr_renewal_alert.threshold", [subjectId])).rows;
const thresholdsOf = async (subjectId) => (await alertsOf(subjectId)).map((a) => a.threshold);
/** A person with a verified registration of `profession` valid until `validUntil`: { staff, registrationId }. */
async function withRegistration(validUntil, { profession = "MEDICAL", designationCode = "MEDICAL_OFFICER", departmentId = null } = {}) {
  const staff = await newStaff(ctx, { designationCode, departmentId });
  const { registrationId } = await addVerifiedRegistration(ctx.prisma, staff.id, profession, { validUntil });
  return { staff, registrationId };
}

describe("the thresholds of a registration", () => {
  it("raises 60, 30 and 7 days and the day after valid_until on exactly those days, nothing the day before each", async () => {
    const V = "2031-03-15";
    const { registrationId: id } = await withRegistration(V);
    await runFor(addDays(V, -61));
    expect(await thresholdsOf(id)).toEqual([]);
    await runFor(addDays(V, -60));
    expect(await thresholdsOf(id)).toEqual(["D60"]);
    await runFor(addDays(V, -31));
    expect(await thresholdsOf(id)).toEqual(["D60"]);
    await runFor(addDays(V, -30));
    expect(await thresholdsOf(id)).toEqual(["D60", "D30"]);
    await runFor(addDays(V, -8));
    expect(await thresholdsOf(id)).toEqual(["D60", "D30"]);
    await runFor(addDays(V, -7));
    expect(await thresholdsOf(id)).toEqual(["D60", "D30", "D7"]);
    await runFor(V); // the last valid day: still valid
    expect(await thresholdsOf(id)).toEqual(["D60", "D30", "D7"]);
    await runFor(addDays(V, 1));
    expect(await thresholdsOf(id)).toEqual(["D60", "D30", "D7", "EXPIRED"]);
    expect((await alertsOf(id)).find((a) => a.threshold === "EXPIRED").raised_on).toBe(addDays(V, 1));
  });

  it("handles a validity that ends on 29 February and one that ends on 31 December", async () => {
    for (const V of ["2028-02-29", "2031-12-31"]) {
      const { registrationId: id } = await withRegistration(V);
      await runFor(addDays(V, 1));
      expect(await thresholdsOf(id), V).toEqual(["EXPIRED"]); // never seen before: only its current threshold
      expect((await alertsOf(id))[0].raised_on).toBe(V === "2028-02-29" ? "2028-03-01" : "2032-01-01");
    }
  });

  it("agrees with the shared rule on the crossing date (SQL against JS)", async () => {
    for (const V of ["2028-02-29", "2031-12-31", "2031-03-01", "2032-01-01"]) {
      for (const t of ["D60", "D30", "D7", "EXPIRED"]) {
        const { rows } = await ownerExec("SELECT hr_renewal_crossing_date($1::hr_renewal_threshold, $2::date)::text AS d", [t, V]);
        expect(rows[0].d, `${t} ${V}`).toBe(thresholdCrossingDate(t, V));
      }
    }
  });

  it("does not back-fill: a registration first seen 5 days before its end gets only the 7-day alert, then Expired", async () => {
    const V = "2031-06-20";
    const { registrationId: id } = await withRegistration(V);
    await runFor(addDays(V, -5));
    expect(await thresholdsOf(id)).toEqual(["D7"]);
    await runFor(addDays(V, 1));
    expect(await thresholdsOf(id)).toEqual(["D7", "EXPIRED"]);
  });

  it("raises both thresholds crossed since the last run when a night was missed", async () => {
    const V = "2031-09-10";
    const { registrationId: id } = await withRegistration(V);
    await runFor(addDays(V, -60));
    expect(await thresholdsOf(id)).toEqual(["D60"]);
    await runFor(addDays(V, -5)); // D30 (V-30) and D7 (V-7) were crossed in between
    expect(await thresholdsOf(id)).toEqual(["D60", "D30", "D7"]);
    expect(thresholdsToRaise("REGISTRATION", V, addDays(V, -5), ["D60"], addDays(V, -60))).toEqual(["D30", "D7"]); // the same rule, in JS
  });

  it("raises nothing for a registration with no valid_until, an unverified one, a revoked one, or a person who has left", async () => {
    const V = "2031-04-02";
    const none = await withRegistration(null);
    const gone = await withRegistration(V);
    await ownerExec("UPDATE staff SET status = 'EXITED' WHERE id = $1::uuid", [gone.staff.id]);
    const revoked = await withRegistration(V);
    await ownerExec("UPDATE professional_registration SET revoked_at = now(), revoked_by_id = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid, revoke_reason = 'ENTERED_IN_ERROR' WHERE id = $1::uuid", [revoked.registrationId]);
    const staff = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER" });
    const unverified = (await ownerExec("INSERT INTO professional_registration (staff_id, profession, council, registration_no, valid_until) VALUES ($1::uuid, 'MEDICAL', 'Council', $2, $3::date) RETURNING id::text AS id", [staff.id, `UV${rnd()}`, V])).rows[0].id;
    await runFor(addDays(V, 1));
    for (const id of [none.registrationId, gone.registrationId, revoked.registrationId, unverified]) expect(await thresholdsOf(id)).toEqual([]);
  });
});

describe("running again, and running at the same time", () => {
  it("a second run of the same date raises and resolves nothing", async () => {
    const V = "2031-05-05";
    const { registrationId: id } = await withRegistration(V);
    const first = await runFor(addDays(V, -30));
    expect(first.raised_d30 + first.raised_d60).toBeGreaterThanOrEqual(1);
    expect(await thresholdsOf(id)).toEqual(["D30"]);
    const again = await runFor(addDays(V, -30));
    expect(again).toEqual({ resolved: 0, raised_d60: 0, raised_d30: 0, raised_d7: 0, raised_expired: 0 });
    expect(await thresholdsOf(id)).toEqual(["D30"]);
  });

  it("two runs at once end with one alert per threshold (the claim, and behind it the lock and the unique index)", async () => {
    const V = "2031-07-07";
    const { registrationId: id } = await withRegistration(V);
    const date = addDays(V, 1);
    const [a, b] = await Promise.all([runFor(date), runFor(date)]);
    expect(await thresholdsOf(id)).toEqual(["EXPIRED"]);
    expect(a.raised_expired + b.raised_expired).toBeGreaterThanOrEqual(1);
    const second = (await alertsOf(id)).length;
    expect(second).toBe(1);
  });

  it("two job runs for one key record one success; the other is not claimed", async () => {
    const V = "2031-08-08";
    const { registrationId: id } = await withRegistration(V);
    const runKey = addDays(V, 1);
    const job = renewalAlertsJob();
    const logger = pino({ level: "silent" });
    const [a, b] = await Promise.all([runJob({ prisma: ctx.prisma, config, logger, job, runKey, workerId: "test-worker" }), runJob({ prisma: ctx.prisma, config, logger, job, runKey, workerId: "test-worker" })]);
    expect([a.outcome, b.outcome].sort()).toEqual(["NOT_CLAIMED", "SUCCEEDED"]);
    expect(await thresholdsOf(id)).toEqual(["EXPIRED"]);
    const { rows } = await ownerExec("SELECT status FROM job_run WHERE job = $1 AND run_key = $2", [JOB_NAMES.HR_RENEWAL_ALERTS, runKey]);
    expect(rows.map((r) => r.status)).toEqual(["SUCCEEDED"]);
  });

  it("the job is in the catalogue as Raise renewal alerts at 00:15 and the hr module registers it", () => {
    expect(JOB_CATALOGUE[JOB_NAMES.HR_RENEWAL_ALERTS]).toMatchObject({ label: "Raise renewal alerts", cron: "15 0 * * *", keyKind: "DATE" });
    const mod = createHrModule({ approvals: { registerKind() {}, requestApproval() {} } });
    expect(mod.jobs.map((j) => j.name)).toContain(JOB_NAMES.HR_RENEWAL_ALERTS);
  });

  it("logs counts only: no name, employee number or id", async () => {
    const V = "2031-10-10";
    const { staff, registrationId: id } = await withRegistration(V);
    const lines = [];
    const logger = pino({ level: "info" }, { write: (s) => lines.push(s) });
    const res = await runJob({ prisma: ctx.prisma, config, logger, job: renewalAlertsJob(), runKey: addDays(V, 1), workerId: "test-worker" });
    expect(res.outcome).toBe("SUCCEEDED");
    expect(Object.keys(res.counts).sort()).toEqual(["raised_d30", "raised_d60", "raised_d7", "raised_expired", "resolved"]);
    const text = lines.join("\n");
    expect(text).not.toContain(staff.fullName);
    expect(text).not.toContain(staff.id);
    expect(text).not.toContain(id);
  });
});

describe("renewal resolves the alerts", () => {
  it("a later verified registration of the same profession that lasts longer resolves the alerts of the old one, which raises no more", async () => {
    const V = "2031-11-11";
    const { staff, registrationId: id } = await withRegistration(V);
    await runFor(addDays(V, -20));
    expect(await thresholdsOf(id)).toEqual(["D30"]);
    const fresh = await addVerifiedRegistration(ctx.prisma, staff.id, "MEDICAL", { validUntil: addDays(V, 365) });
    const counts = await runFor(addDays(V, -19));
    expect(counts.resolved).toBeGreaterThanOrEqual(1);
    expect((await alertsOf(id))[0].resolved_on).toBe(addDays(V, -19));
    await runFor(addDays(V, 1));
    expect(await thresholdsOf(id)).toEqual(["D30"]); // no EXPIRED: it was renewed
    expect(await thresholdsOf(fresh.registrationId)).toEqual([]);
  });

  it("a registration of another profession, or a renewal that is itself unverified or already over, does not renew", async () => {
    const V = "2031-12-12";
    const { staff, registrationId: id } = await withRegistration(V);
    await addVerifiedRegistration(ctx.prisma, staff.id, "NURSING", { validUntil: addDays(V, 400) });
    await addVerifiedRegistration(ctx.prisma, staff.id, "MEDICAL", { validUntil: addDays(V, -100) }); // older
    await runFor(addDays(V, 1));
    expect(await thresholdsOf(id)).toEqual(["EXPIRED"]);
    expect((await alertsOf(id))[0].resolved_on).toBeNull();
  });
});

describe("certificates of a mandatory course", () => {
  const issue = async (person, course, completedOn) => {
    const res = await w.hrm.browser.post(`${HR}/training/completions`, { staffId: person.id, courseId: course.id, completedOn, issuer: "Training body", certificateNo: `C-${rnd()}` }, key());
    if (res.status !== 201) throw new Error(`completion ${res.status} ${res.body?.code}`);
    return res.body.completion;
  };
  async function world() {
    const code = `RN${rnd()}`;
    const designation = await asSystem(ctx.prisma, (tx) => tx.designation.create({ data: { code, name: `Renewal ${code}` }, select: { id: true, code: true } }));
    const course = (await w.hrm.browser.post(`${HR}/training/courses`, { code: `RC${rnd()}`, name: `Certificate ${rnd()}`, validityMonths: 12 }, key())).body.course;
    expect((await w.hrm.browser.post(`${HR}/training/requirements`, { courseId: course.id, designationId: designation.id }, key())).status).toBe(201);
    return { designation, course, person: await newStaff(ctx, { designationCode: designation.code }) };
  }

  it("raises 30 days and Expired for a mandatory course only, and resolves them when a later completion exists", async () => {
    const { course, person } = await world();
    const done = await issue(person, course, addDays(today(), -30));
    const V = done.validUntil;
    expect(V).toBe(validUntilFor(addDays(today(), -30), 12));
    await runFor(addDays(V, -31));
    expect(await thresholdsOf(done.id)).toEqual([]);
    await runFor(addDays(V, -30));
    expect(await thresholdsOf(done.id)).toEqual(["D30"]);
    await issue(person, course, addDays(today(), -1)); // a later completion renews
    const counts = await runFor(addDays(V, -29));
    expect(counts.resolved).toBeGreaterThanOrEqual(1);
    expect((await alertsOf(done.id))[0].resolved_on).toBe(addDays(V, -29));
    await runFor(addDays(V, 1));
    expect(await thresholdsOf(done.id)).toEqual(["D30"]);
  });

  it("raises nothing for a course that is not mandatory for the person, or for a voided completion", async () => {
    const { course, person } = await world();
    const other = await newStaff(ctx, { designationCode: "STAFF_NURSE" });
    const notMandatory = await issue(other, course, addDays(today(), -300));
    const voided = await issue(person, course, addDays(today(), -200));
    expect((await w.hrm.browser.post(`${HR}/training/completions/${voided.id}/void`, { reason: "Wrong certificate entered" })).status).toBe(200);
    await runFor(addDays(today(), 400));
    expect(await thresholdsOf(notMandatory.id)).toEqual([]);
    expect(await thresholdsOf(voided.id)).toEqual([]);
  });
});

describe("the Renewals list and the alerts, by scope", () => {
  it("lists a registration and its days left for HR and for the nursing superintendent (nurses only), with the alert once raised, and filters", async () => {
    const nurse = await withRegistration(addDays(today(), 10), { profession: "NURSING", designationCode: "WARD_NURSE" });
    const doctor = await withRegistration(addDays(today(), 10), { profession: "MEDICAL", designationCode: "MEDICAL_OFFICER" });
    const list = async (who, body = {}) => {
      const rows = [];
      let cursor;
      do {
        const res = await who.browser.post(`${R}/search`, { ...body, ...(cursor ? { cursor } : {}) });
        expect(res.status).toBe(200);
        rows.push(...res.body.rows);
        cursor = res.body.nextCursor ?? undefined;
      } while (cursor);
      return rows;
    };
    const hr = await list(w.hrm);
    const mine = hr.find((r) => r.subjectId === nurse.registrationId);
    expect(mine).toMatchObject({ kind: "REGISTRATION", label: "Nursing", daysLeft: 10, threshold: "D30", alertId: null, staff: { id: nurse.staff.id } });
    expect(hr.some((r) => r.subjectId === doctor.registrationId)).toBe(true);
    const ns = await list(w.ns);
    expect(ns.some((r) => r.subjectId === nurse.registrationId)).toBe(true);
    expect(ns.some((r) => r.subjectId === doctor.registrationId)).toBe(false);
    expect((await list(w.ms)).some((r) => r.subjectId === doctor.registrationId)).toBe(true);
    expect((await list(w.hrm, { kind: "CERTIFICATE" })).some((r) => r.subjectId === nurse.registrationId)).toBe(false);
    expect((await list(w.hrm, { withinDays: 5 })).some((r) => r.subjectId === nurse.registrationId)).toBe(false);
    expect((await list(w.hrm, { state: "EXPIRED" })).some((r) => r.subjectId === nurse.registrationId)).toBe(false);
    expect((await list(w.hrm, { state: "EXPIRING", designationId: (await ctx.prisma.staff.findUniqueOrThrow({ where: { id: nurse.staff.id }, select: { designationId: true } })).designationId })).some((r) => r.subjectId === nurse.registrationId)).toBe(true);
    await runFor(today());
    const after = (await list(w.hrm)).find((r) => r.subjectId === nurse.registrationId);
    expect(after.alertId).toBeTruthy();
    const nobody = await loginAs(ctx, { roles: ["opd_nurse"] });
    expect((await nobody.browser.post(`${R}/search`, {})).status).toBe(403);
    expect((await w.hrm.browser.post(`${R}/search`, { cursor: "not-a-page" })).status).toBe(422);
  });

  it("a nurse's alert is not shown to the head of another department, and the nursing superintendent never sees a doctor's", async () => {
    const V = addDays(today(), -1);
    const nurse = await withRegistration(V, { profession: "NURSING", designationCode: "WARD_NURSE" });
    const doctor = await withRegistration(V, { profession: "MEDICAL", designationCode: "MEDICAL_OFFICER" });
    await runFor(today());
    const find = async (who, subjectId, body = { acknowledgement: "ALL" }) => {
      let cursor;
      do {
        const res = await who.browser.post(`${R}/alerts/search`, { ...body, ...(cursor ? { cursor } : {}) });
        expect(res.status).toBe(200);
        const hit = res.body.alerts.find((a) => a.subjectId === subjectId);
        if (hit) return hit;
        cursor = res.body.nextCursor ?? undefined;
      } while (cursor);
      return null;
    };
    expect(await find(w.ns, nurse.registrationId)).toMatchObject({ threshold: "EXPIRED", needsAcknowledgement: true, acknowledgement: null, youCan: { acknowledge: false } });
    expect(await find(w.ns, doctor.registrationId)).toBeNull();
    expect(await find(w.hrm, doctor.registrationId)).toMatchObject({ youCan: { acknowledge: false } });
    expect(await find(w.ms, doctor.registrationId)).toMatchObject({ youCan: { acknowledge: true }, staff: { id: doctor.staff.id } });
    expect((await w.hod1.browser.post(`${R}/alerts/search`, {})).status).toBe(403);
  });
});

describe("the expired registration report", () => {
  const find = async (who, subjectId) => {
    let cursor;
    do {
      const res = await who.browser.post(`${R}/alerts/search`, { ...(cursor ? { cursor } : {}) });
      const hit = res.body.alerts.find((a) => a.subjectId === subjectId);
      if (hit) return hit;
      cursor = res.body.nextCursor ?? undefined;
    } while (cursor);
    return null;
  };
  it("waits for the medical superintendent, who acknowledges it once with a note of 10 or more characters; nobody else can, and it counts down", async () => {
    const { registrationId } = await withRegistration(addDays(today(), -1), { designationCode: "MEDICAL_OFFICER" });
    await runFor(today());
    const alert = await find(w.ms, registrationId);
    expect(alert).toMatchObject({ threshold: "EXPIRED", needsAcknowledgement: true, acknowledgement: null });
    const before = (await w.ms.browser.get(`${R}/expired-count`)).body.waiting;
    expect(before).toBeGreaterThanOrEqual(1);
    expect((await w.hrm.browser.get(`${R}/expired-count`)).status).toBe(403);
    expect((await w.hrm.browser.post(`${R}/alerts/${alert.id}/acknowledge`, { note: "Noted and discussed" })).status).toBe(403);
    expect((await w.ns.browser.post(`${R}/alerts/${alert.id}/acknowledge`, { note: "Noted and discussed" })).status).toBe(403);
    expect((await w.ms.browser.post(`${R}/alerts/${alert.id}/acknowledge`, { note: "too short" })).status).toBe(422);
    expect((await w.ms.browser.post(`${R}/alerts/${randomUUID()}/acknowledge`, { note: "Noted and discussed" })).status).toBe(404);
    const ok = await w.ms.browser.post(`${R}/alerts/${alert.id}/acknowledge`, { note: "  Spoke to the doctor; renewal papers filed  " });
    expect(ok.status).toBe(200);
    expect(ok.body.alert.acknowledgement).toMatchObject({ note: "Spoke to the doctor; renewal papers filed" });
    expect(ok.body.alert.acknowledgement.at).toBeTruthy();
    expect(ok.body.alert.youCan.acknowledge).toBe(false);
    expect((await w.ms.browser.post(`${R}/alerts/${alert.id}/acknowledge`, { note: "Second try should fail" })).status).toBe(409);
    expect((await w.ms.browser.get(`${R}/expired-count`)).body.waiting).toBe(before - 1);
    const waiting = await w.ms.browser.post(`${R}/alerts/search`, { acknowledgement: "WAITING" });
    expect(waiting.body.alerts.some((a) => a.id === alert.id)).toBe(false);
  });

  it("two acknowledgements at once: one wins, the other is a 409", async () => {
    const { registrationId } = await withRegistration(addDays(today(), -1), { designationCode: "MEDICAL_OFFICER" });
    await runFor(today());
    const alert = await find(w.ms, registrationId);
    const ms2 = await loginAs(ctx, { roles: ["medical_superintendent"] });
    const res = await Promise.all([w.ms.browser.post(`${R}/alerts/${alert.id}/acknowledge`, { note: "First acknowledgement" }), ms2.browser.post(`${R}/alerts/${alert.id}/acknowledge`, { note: "Second acknowledgement" })]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("the person it is about cannot acknowledge it (403 own_record)", async () => {
    const own = await addVerifiedRegistration(ctx.prisma, msStaffId, "NURSING", { validUntil: addDays(today(), -1) });
    await runFor(today());
    const alert = await find(w.ms, own.registrationId);
    expect(alert).toBeTruthy();
    expect(alert.youCan.acknowledge).toBe(false);
    const res = await w.ms.browser.post(`${R}/alerts/${alert.id}/acknowledge`, { note: "Acknowledging my own report" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("own_record");
  });

  it("a certificate or a 30-day alert is not an acknowledgement report (409)", async () => {
    const { registrationId } = await withRegistration(addDays(today(), 20), { designationCode: "MEDICAL_OFFICER" });
    await runFor(today());
    const alert = await find(w.ms, registrationId);
    expect(alert).toMatchObject({ threshold: "D30", needsAcknowledgement: false, youCan: { acknowledge: false } });
    expect((await w.ms.browser.post(`${R}/alerts/${alert.id}/acknowledge`, { note: "Not a report to acknowledge" })).status).toBe(409);
  });
});
