// The database's own guarantees for renewal alerts (migration renewal_alert_guards, SQLSTATE HIS40), tried directly in SQL as the app role (his_app): only the nightly job (the system user)
// raises or resolves an alert; an alert is about a registration or certificate of the person, with its valid-until day, and only once its threshold is crossed; one alert per subject and
// threshold; the acknowledgement is whole, once, only for an expired registration, only by a holder of hr.renewal.acknowledge and never the person; nothing is deleted; reports never read the
// note. Each statement runs in a transaction that is rolled back; the fixtures are made as the owner.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { thresholdCrossingDate } from "@his/shared/training-rules";
import { addVerifiedRegistration, createTestContext, loginAs, ownerClient, ownerExec, testDb } from "#test/helpers.js";
import { newStaff } from "#test/leave-fixtures.js";

const SYSTEM = "4e6f11f8-7568-4f99-a722-9781243261c1";
let ctx;
let owner;
let app;
let ms; // holds hr.renewal.acknowledge
let msStaffId;
let hr; // does not
let person;
let reg; // an expired registration of `person`
let alert; // its EXPIRED alert, unacknowledged
let own; // an expired registration of the medical superintendent and its alert
const V = addDays(hospitalDate(new Date()), -1);

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  [ms, hr] = [await loginAs(ctx, { roles: ["medical_superintendent"] }), await loginAs(ctx, { roles: ["hr_manager"] })];
  msStaffId = (await ownerExec("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [ms.user.id])).rows[0].id;
  person = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER" });
  reg = (await addVerifiedRegistration(ctx.prisma, person.id, "MEDICAL", { validUntil: V })).registrationId;
  alert = await raise(reg, person.id, "EXPIRED", V);
  const mine = (await addVerifiedRegistration(ctx.prisma, msStaffId, "NURSING", { validUntil: V })).registrationId;
  own = { reg: mine, alert: await raise(mine, msStaffId, "EXPIRED", V) };
}, 180_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await ctx?.close();
});

/** Raises an alert as the system user (the job's way). */
async function raise(subjectId, staffId, threshold, validUntil, raisedOn = hospitalDate(new Date()), kind = "REGISTRATION") {
  return (
    await ownerExec(
      "INSERT INTO hr_renewal_alert (kind, subject_id, staff_id, threshold, valid_until, raised_on) VALUES ($4::hr_renewal_kind, $1::uuid, $2::uuid, $3::hr_renewal_threshold, $5::date, $6::date) RETURNING id::text AS id",
      [subjectId, staffId, threshold, kind, validUntil, raisedOn],
    )
  ).rows[0].id;
}
/** Runs fn in a transaction as `userId`; the SQLSTATE of the failure, or null. Always rolled back. */
async function as(userId, fn) {
  await app.query("BEGIN");
  try {
    if (userId) await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    return null;
  } catch (e) {
    return e.code ?? String(e);
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}
const insert = (subjectId, staffId, threshold, validUntil, raisedOn = hospitalDate(new Date()), kind = "REGISTRATION") => (c) =>
  c.query("INSERT INTO hr_renewal_alert (kind, subject_id, staff_id, threshold, valid_until, raised_on) VALUES ($4::hr_renewal_kind, $1::uuid, $2::uuid, $3::hr_renewal_threshold, $5::date, $6::date)", [
    subjectId,
    staffId,
    threshold,
    kind,
    validUntil,
    raisedOn,
  ]);
const acknowledge = (id, by, note = "Spoke to the doctor, papers filed") => (c) =>
  c.query("UPDATE hr_renewal_alert SET acknowledged_by_id = $2::uuid, acknowledged_at = now(), ack_note = $3 WHERE id = $1::uuid", [id, by, note]);

describe("privileges", () => {
  it("nothing is deleted, only the resolve and acknowledge columns change, and reports never read the note", async () => {
    expect(await as(SYSTEM, (c) => c.query("DELETE FROM hr_renewal_alert WHERE false"))).toBe("42501");
    expect(await as(SYSTEM, (c) => c.query("UPDATE hr_renewal_alert SET threshold = 'D30' WHERE id = $1::uuid", [alert]))).toBe("42501");
    expect(await as(SYSTEM, (c) => c.query("UPDATE hr_renewal_alert SET valid_until = valid_until WHERE false"))).toBe("42501");
    const priv = (
      await owner.query(
        `SELECT has_column_privilege('his_report', 'hr_renewal_alert', 'ack_note', 'SELECT') AS note, has_column_privilege('his_report', 'hr_renewal_alert', 'acknowledged_by_id', 'SELECT') AS who,
                has_column_privilege('his_report', 'hr_renewal_alert', 'threshold', 'SELECT') AS threshold`,
      )
    ).rows[0];
    expect(priv).toEqual({ note: false, who: false, threshold: true });
  });
});

describe("raising", () => {
  it("is the job's (the system user): a person with every permission still cannot raise an alert, and a second alert for the same subject and threshold is refused", async () => {
    const p = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER" });
    const r = (await addVerifiedRegistration(ctx.prisma, p.id, "MEDICAL", { validUntil: V })).registrationId;
    expect(await as(hr.user.id, insert(r, p.id, "EXPIRED", V))).toBe("HIS40");
    expect(await as(ms.user.id, insert(r, p.id, "EXPIRED", V))).toBe("HIS40");
    expect(await as(SYSTEM, insert(r, p.id, "EXPIRED", V))).toBeNull();
    expect(await as(SYSTEM, insert(reg, person.id, "EXPIRED", V))).toBe("23505");
  });

  it("is for a real registration or certificate of that person with its valid-until day, once the threshold is crossed", async () => {
    const other = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER" });
    expect(await as(SYSTEM, insert(reg, other.id, "EXPIRED", V))).toBe("HIS40"); // another person's registration
    expect(await as(SYSTEM, insert(reg, person.id, "D7", addDays(V, 5), addDays(V, 5)))).toBe("HIS40"); // another valid-until day
    expect(await as(SYSTEM, insert(randomUUID(), person.id, "D7", V, V))).toBe("HIS40"); // no such subject
    expect(await as(SYSTEM, insert(reg, person.id, "D60", V, addDays(V, -61)))).toBe("HIS40"); // not yet crossed
    expect(await as(SYSTEM, insert(reg, person.id, "D60", V, addDays(V, -60)))).toBeNull(); // exactly crossed
    expect(thresholdCrossingDate("D60", V)).toBe(addDays(V, -60));
    const unverified = (await ownerExec("INSERT INTO professional_registration (staff_id, profession, council, registration_no, valid_until) VALUES ($1::uuid, 'MEDICAL', 'Council', $2, $3::date) RETURNING id::text AS id", [other.id, `UV${randomUUID().slice(0, 6).toUpperCase()}`, V])).rows[0].id;
    expect(await as(SYSTEM, insert(unverified, other.id, "EXPIRED", V))).toBe("HIS40");
  });

  it("a certificate alerts at 30 days and Expired only", async () => {
    const course = (await ownerExec("INSERT INTO hr_training_course (code, name, validity_months) VALUES ($1, 'Alert course', 1) RETURNING id::text AS id", [`A${randomUUID().slice(0, 6).toUpperCase()}`])).rows[0].id;
    const k = (await ownerExec("INSERT INTO hr_training_completion (staff_id, course_id, completed_on, valid_until, source, issuer, certificate_no) VALUES ($1::uuid, $2::uuid, $3::date, $4::date, 'EXTERNAL', 'Body', 'N-1') RETURNING id::text AS id", [person.id, course, addDays(V, -29), V])).rows[0].id;
    expect(await as(SYSTEM, insert(k, person.id, "D60", V, addDays(V, -60), "CERTIFICATE"))).toBe("23514");
    expect(await as(SYSTEM, insert(k, person.id, "D7", V, addDays(V, -7), "CERTIFICATE"))).toBe("23514");
    expect(await as(SYSTEM, insert(k, person.id, "D30", V, addDays(V, -30), "CERTIFICATE"))).toBeNull();
    expect(await as(SYSTEM, insert(k, person.id, "EXPIRED", V, addDays(V, 1), "CERTIFICATE"))).toBeNull();
  });

  it("is raised open: never already resolved or acknowledged", async () => {
    const p = await newStaff(ctx, { designationCode: "MEDICAL_OFFICER" });
    const r = (await addVerifiedRegistration(ctx.prisma, p.id, "MEDICAL", { validUntil: V })).registrationId;
    expect(await as(SYSTEM, (c) => c.query("INSERT INTO hr_renewal_alert (kind, subject_id, staff_id, threshold, valid_until, raised_on, resolved_on) VALUES ('REGISTRATION', $1::uuid, $2::uuid, 'EXPIRED', $3::date, $3::date, $3::date)", [r, p.id, V]))).toBe("HIS40");
  });
});

describe("resolving", () => {
  it("is the job's, once, and never together with an acknowledgement", async () => {
    const resolve = (c) => c.query("UPDATE hr_renewal_alert SET resolved_on = hospital_today() WHERE id = $1::uuid", [alert]);
    expect(await as(ms.user.id, resolve)).toBe("HIS40");
    expect(await as(hr.user.id, resolve)).toBe("HIS40");
    expect(await as(SYSTEM, resolve)).toBeNull();
    expect(
      await as(SYSTEM, async (c) => {
        await resolve(c);
        await c.query("UPDATE hr_renewal_alert SET resolved_on = hospital_today() + 1 WHERE id = $1::uuid", [alert]);
      }),
    ).toBe("HIS40");
  });
});

describe("acknowledging", () => {
  it("is by a holder of hr.renewal.acknowledge, stamping who and when, with a note of 10 characters", async () => {
    expect(await as(ms.user.id, acknowledge(alert, ms.user.id))).toBeNull();
    expect(await as(hr.user.id, acknowledge(alert, hr.user.id))).toBe("HIS40"); // no permission
    expect(await as(ms.user.id, acknowledge(alert, hr.user.id))).toBe("HIS40"); // not stamped with the caller
    expect(await as(ms.user.id, acknowledge(alert, ms.user.id, "too short"))).toBe("23514");
    expect(await as(ms.user.id, (c) => c.query("UPDATE hr_renewal_alert SET acknowledged_by_id = $2::uuid, acknowledged_at = now() - interval '1 day', ack_note = 'A long enough note' WHERE id = $1::uuid", [alert, ms.user.id]))).toBe("HIS40");
    expect(await as(ms.user.id, (c) => c.query("UPDATE hr_renewal_alert SET acknowledged_by_id = $2::uuid WHERE id = $1::uuid", [alert, ms.user.id]))).toBe("HIS40"); // not whole (the guard asks for the stamp first, the CHECK repeats it)
  });

  it("is never by the person the report is about", async () => {
    expect(await as(ms.user.id, acknowledge(own.alert, ms.user.id))).toBe("HIS40");
    expect(msStaffId).toBeTruthy();
  });

  it("is once, and only for an expired registration report", async () => {
    await ownerExec("UPDATE hr_renewal_alert SET acknowledged_by_id = $2::uuid, acknowledged_at = now(), ack_note = 'Already acknowledged' WHERE id = $1::uuid", [alert, SYSTEM]);
    expect(await as(ms.user.id, acknowledge(alert, ms.user.id))).toBe("HIS40");
    const r = (await addVerifiedRegistration(ctx.prisma, person.id, "NURSING", { validUntil: addDays(V, 30) })).registrationId;
    const d30 = await raise(r, person.id, "D30", addDays(V, 30), addDays(V, 0));
    expect(await as(ms.user.id, acknowledge(d30, ms.user.id))).toBe("23514");
  });

  it("changes nothing else about the alert", async () => {
    const r = (await addVerifiedRegistration(ctx.prisma, person.id, "PHARMACY", { validUntil: V })).registrationId;
    const id = await raise(r, person.id, "EXPIRED", V);
    expect(await as(ms.user.id, (c) => c.query("UPDATE hr_renewal_alert SET raised_on = raised_on + 1 WHERE id = $1::uuid", [id]))).toBe("42501");
  });
});
