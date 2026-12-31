// The database's own guarantees for licences, statutory duties and alerts (migrations facilities_compliance and facilities_licence_kinds, SQLSTATE HIS41), tried directly in SQL as the app role
// (his_app): the shapes (CHECKs), the exclusion constraint that keeps the terms of one licence from overlapping (closed ranges: a term starting on the day another ends overlaps it, no valid-until is
// open-ended), one open renewal per licence, a SURRENDERED licence taking no term, renewal, change or alert, a term and a renewal written and closed by the signed-in person only, a renewal closed
// with a term of its own licence recorded in the same transaction, an owner who has left, a duty's next due date after its last done date, a done record for the due date the duty has now and not before the
// previous record or in the future, an inactive duty never changing, an alert only for an active subject, no DELETE anywhere. Each statement runs in a transaction that is rolled back; the licences and
// duties are made through the API first.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { createTestContext, ownerExec, testDb } from "#test/helpers.js";
import { complianceWorld, F, key, newDuty, newLicence, rnd, termBody, today } from "#test/facilities-compliance-fixtures.js";

let ctx;
let w;
let app;
beforeAll(async () => {
  ctx = await createTestContext();
  w = await complianceWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 120_000);
afterAll(async () => {
  await app?.end();
  await ctx?.close();
});

/** Runs fn in a transaction as `userId`; the SQLSTATE of the failure, or null when it worked. Always rolled back. */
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
const admin = () => w.admin.user.id;
const insertTerm = (db, licenceId, from, until, over = {}) =>
  db.query(
    `INSERT INTO fac_licence_term (licence_id, licence_number, valid_from, valid_until, no_expiry_reason, filed_at, recorded_by_id)
     VALUES ($1::uuid, $2, $3::date, $4::date, $5, 'Admin office, cabinet 2', $6::uuid)`,
    [licenceId, `L-${rnd()}`, from, until, over.reason ?? null, over.by ?? w.admin.staffId],
  );
const insertRenewal = (db, licenceId, over = {}) =>
  db.query(
    `INSERT INTO fac_licence_renewal (licence_id, applied_on, application_ref, started_by_id) VALUES ($1::uuid, $2::date, $3, $4::uuid)`,
    [licenceId, over.appliedOn ?? addDays(today(), -2), `APP-${rnd()}`, over.by ?? w.admin.staffId],
  );
const licenceWithTerm = (from, until, over = {}) => newLicence(w, { name: `Db ${rnd()}`, firstTerm: termBody({ validFrom: from, validUntil: until }), ...over });
const surrendered = async () => {
  const lic = await licenceWithTerm("2024-01-01", "2024-12-31");
  expect((await w.admin.browser.post(`${F}/licences/${lic.id}/surrender`, { reason: "The service closed" })).status).toBe(200);
  return lic;
};

describe("terms", () => {
  it("never overlap: a term over another's days, one starting on the day another ends, one inside it, and any term after a no-expiry one are refused (23P01); the day after is allowed", async () => {
    const lic = await licenceWithTerm("2024-01-01", "2024-12-31");
    expect(await as(admin(), (db) => insertTerm(db, lic.id, "2024-06-01", "2025-06-01"))).toBe("23P01");
    expect(await as(admin(), (db) => insertTerm(db, lic.id, "2024-12-31", "2025-12-31"))).toBe("23P01");
    expect(await as(admin(), (db) => insertTerm(db, lic.id, "2023-01-01", "2024-01-01"))).toBe("23P01");
    expect(await as(admin(), (db) => insertTerm(db, lic.id, "2024-03-01", "2024-04-01"))).toBe("23P01");
    expect(await as(admin(), (db) => insertTerm(db, lic.id, "2025-01-01", "2025-12-31"))).toBeNull();
    expect(await as(admin(), (db) => insertTerm(db, lic.id, "2023-01-01", "2023-12-31"))).toBeNull();
    expect(await as(admin(), async (db) => {
      await insertTerm(db, lic.id, "2026-01-01", null, { reason: "Registered for life" });
      await insertTerm(db, lic.id, "2040-01-01", "2040-12-31");
    })).toBe("23P01");
    const other = await newLicence(w, { name: `Db ${rnd()}` }); // another licence has its own days
    expect(await as(admin(), (db) => insertTerm(db, other.id, "2024-01-01", "2024-12-31"))).toBeNull();
  });

  it("have a shape: valid-until not before valid-from; no expiry needs a reason and an expiry refuses one; a licence number and where it is filed", async () => {
    const lic = await newLicence(w, { name: `Db ${rnd()}` });
    expect(await as(admin(), (db) => insertTerm(db, lic.id, "2024-05-01", "2024-04-30"))).toBe("23514");
    expect(await as(admin(), (db) => insertTerm(db, lic.id, "2024-05-01", null))).toBe("23514");
    expect(await as(admin(), (db) => insertTerm(db, lic.id, "2024-05-01", "2024-05-31", { reason: "Registered for life" }))).toBe("23514");
    expect(await as(admin(), (db) => insertTerm(db, lic.id, "2024-05-01", null, { reason: "abc" }))).toBe("23514");
    expect(await as(admin(), (db) => db.query("INSERT INTO fac_licence_term (licence_id, licence_number, valid_from, valid_until, filed_at, recorded_by_id) VALUES ($1::uuid, '', '2024-05-01', '2024-05-31', 'Admin office', $2::uuid)", [lic.id, w.admin.staffId]))).toBe("23514");
    expect(await as(admin(), (db) => db.query("INSERT INTO fac_licence_term (licence_id, licence_number, valid_from, valid_until, filed_at, recorded_by_id) VALUES ($1::uuid, 'L-1', '2024-05-01', '2024-05-31', 'ab', $2::uuid)", [lic.id, w.admin.staffId]))).toBe("23514");
    expect(await as(admin(), (db) => insertTerm(db, lic.id, "2024-02-29", "2024-02-29"))).toBeNull(); // a one-day term on 29 February
  });

  it("are recorded by the signed-in person and never change or go; a surrendered licence takes none", async () => {
    const lic = await licenceWithTerm("2024-01-01", "2024-12-31");
    expect(await as(admin(), (db) => insertTerm(db, lic.id, "2025-01-01", "2025-12-31", { by: w.owner.staffId }))).toBe("HIS41");
    expect(await as(null, (db) => insertTerm(db, lic.id, "2025-01-01", "2025-12-31"))).not.toBeNull();
    const termId = lic.terms[0].id;
    expect(await as(admin(), (db) => db.query("UPDATE fac_licence_term SET filed_at = 'Somewhere else' WHERE id = $1::uuid", [termId]))).toBe("42501");
    expect(await as(admin(), (db) => db.query("DELETE FROM fac_licence_term WHERE id = $1::uuid", [termId]))).toBe("42501");
    const gone = await surrendered();
    expect(await as(admin(), (db) => insertTerm(db, gone.id, "2025-01-01", "2025-12-31"))).toBe("HIS41");
  });
});

describe("licences", () => {
  it("are added active and new, with a name and authority of a length and a lead time from 15 to 365 days; never deleted", async () => {
    const insert = (db, over = {}) =>
      db.query("INSERT INTO fac_licence (kind, name, authority, lead_days, state, version) VALUES ('OTHER', $1, $2, $3, $4::fac_licence_state, $5)", [over.name ?? `Db ${rnd()}`, over.authority ?? "Some authority", over.lead ?? 90, over.state ?? "ACTIVE", over.version ?? 0]);
    expect(await as(admin(), (db) => insert(db))).toBeNull();
    expect(await as(admin(), (db) => insert(db, { name: "ab" }))).toBe("23514");
    expect(await as(admin(), (db) => insert(db, { lead: 14 }))).toBe("23514");
    expect(await as(admin(), (db) => insert(db, { lead: 366 }))).toBe("23514");
    expect(await as(admin(), (db) => insert(db, { version: 1 }))).toBe("HIS41");
    expect(await as(admin(), (db) => insert(db, { state: "SURRENDERED" }))).toBe("HIS41");
    const lic = await newLicence(w, { name: `Db ${rnd()}` });
    expect(await as(admin(), (db) => db.query("DELETE FROM fac_licence WHERE id = $1::uuid", [lic.id]))).toBe("42501");
  });

  it("a surrendered licence never changes again (HIS41), surrender is by the signed-in person with a reason and with no renewal open", async () => {
    const gone = await surrendered();
    expect(await as(admin(), (db) => db.query("UPDATE fac_licence SET name = 'Another name', version = version + 1 WHERE id = $1::uuid", [gone.id]))).toBe("HIS41");
    expect(await as(admin(), (db) => db.query("UPDATE fac_licence SET owner_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [gone.id, w.owner.staffId]))).toBe("HIS41");
    const lic = await licenceWithTerm("2024-01-01", "2024-12-31");
    const surrender = (db, by, reason = "The service closed") =>
      db.query("UPDATE fac_licence SET state = 'SURRENDERED', surrendered_at = now(), surrendered_by_id = $2::uuid, surrender_reason = $3, version = version + 1 WHERE id = $1::uuid", [lic.id, by, reason]);
    expect(await as(admin(), (db) => surrender(db, w.owner.staffId))).toBe("HIS41");
    expect(await as(admin(), (db) => surrender(db, w.admin.staffId, "no"))).toBe("23514");
    expect(await as(admin(), (db) => surrender(db, w.admin.staffId))).toBeNull();
    expect(await as(admin(), async (db) => {
      await insertRenewal(db, lic.id);
      await surrender(db, w.admin.staffId);
    })).toBe("HIS41");
    expect(await as(admin(), (db) => db.query("UPDATE fac_licence SET version = version + 2 WHERE id = $1::uuid", [lic.id]))).toBe("HIS41");
  });

  it("an owner must be on the staff and not EXITED when named", async () => {
    const left = await complianceWorld(ctx);
    await ownerExec("UPDATE staff SET status = 'EXITED' WHERE id = $1::uuid", [left.owner.staffId]);
    const lic = await newLicence(w, { name: `Db ${rnd()}`, ownerId: w.owner.staffId });
    expect(await as(admin(), (db) => db.query("UPDATE fac_licence SET owner_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [lic.id, left.owner.staffId]))).toBe("HIS41");
    expect(await as(admin(), (db) => db.query("INSERT INTO fac_licence (kind, name, authority, owner_id) VALUES ('OTHER', $1, 'Some authority', $2::uuid)", [`Db ${rnd()}`, left.owner.staffId]))).toBe("HIS41");
    expect(await as(admin(), (db) => db.query("INSERT INTO fac_statutory_duty (name, kind, owner_id, first_due_on, due_on, frequency_months) VALUES ($1, 'TEST', $2::uuid, '2030-01-01', '2030-01-01', 3)", [`Db ${rnd()}`, left.owner.staffId]))).toBe("HIS41");
    expect(await as(admin(), (db) => db.query("UPDATE fac_licence SET owner_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [lic.id, w.other.staffId]))).toBeNull();
    // someone who leaves later does not block edits of other fields of what they own
    await ownerExec("UPDATE staff SET status = 'EXITED' WHERE id = $1::uuid", [w.other.staffId]);
    const theirs = await newLicence(w, { name: `Db ${rnd()}`, ownerId: w.owner.staffId });
    await ownerExec("UPDATE staff SET status = 'EXITED' WHERE id = $1::uuid", [w.owner.staffId]);
    expect(await as(admin(), (db) => db.query("UPDATE fac_licence SET authority = 'Changed authority', version = version + 1 WHERE id = $1::uuid", [theirs.id]))).toBeNull();
    await ownerExec("UPDATE staff SET status = 'ACTIVE' WHERE id = ANY($1::uuid[])", [[w.owner.staffId, w.other.staffId]]);
  });
});

describe("renewals", () => {
  it("at most one is open per licence (23505); a closed one allows a new one", async () => {
    const lic = await licenceWithTerm("2024-01-01", "2024-12-31");
    expect(await as(admin(), async (db) => {
      await insertRenewal(db, lic.id);
      await insertRenewal(db, lic.id);
    })).toBe("23505");
    expect(await as(admin(), async (db) => {
      await insertRenewal(db, lic.id);
      await db.query("UPDATE fac_licence_renewal SET status = 'ABANDONED', closed_at = now(), closed_by_id = $2::uuid, abandon_reason = 'Not going ahead' WHERE licence_id = $1::uuid", [lic.id, w.admin.staffId]);
      await insertRenewal(db, lic.id);
    })).toBeNull();
  });

  it("start by the signed-in person, not on a surrendered licence and not applied in the future; close once, by the signed-in person, with a term of the same licence recorded in the same transaction", async () => {
    const lic = await licenceWithTerm("2024-01-01", "2024-12-31");
    expect(await as(admin(), (db) => insertRenewal(db, lic.id, { by: w.owner.staffId }))).toBe("HIS41");
    expect(await as(admin(), (db) => insertRenewal(db, lic.id, { appliedOn: addDays(today(), 3) }))).toBe("HIS41");
    const gone = await surrendered();
    expect(await as(admin(), (db) => insertRenewal(db, gone.id))).toBe("HIS41");
    const renewed = (db, termId, by = w.admin.staffId) =>
      db.query("UPDATE fac_licence_renewal SET status = 'RENEWED', closed_at = now(), closed_by_id = $2::uuid, term_id = $3::uuid WHERE licence_id = $1::uuid", [lic.id, by, termId]);
    const termOf = async (db, id, from, until) => (await db.query(
      `INSERT INTO fac_licence_term (licence_id, licence_number, valid_from, valid_until, filed_at, recorded_by_id) VALUES ($1::uuid, $2, $3::date, $4::date, 'Admin office, cabinet 2', $5::uuid) RETURNING id::text AS id`,
      [id, `L-${rnd()}`, from, until, w.admin.staffId],
    )).rows[0].id;
    expect(await as(admin(), async (db) => {
      await insertRenewal(db, lic.id);
      await renewed(db, await termOf(db, lic.id, "2025-01-01", "2025-12-31"));
    })).toBeNull();
    expect(await as(admin(), async (db) => {
      await insertRenewal(db, lic.id);
      await renewed(db, await termOf(db, lic.id, "2025-01-01", "2025-12-31"), w.owner.staffId);
    })).toBe("HIS41");
    expect(await as(admin(), async (db) => {
      await insertRenewal(db, lic.id);
      await renewed(db, lic.terms[0].id); // an old term, not recorded now
    })).toBe("HIS41");
    expect(await as(admin(), async (db) => {
      await insertRenewal(db, lic.id);
      await renewed(db, await termOf(db, gone.id, "2025-01-01", "2025-12-31"));
    })).toBe("HIS41");
    expect(await as(admin(), async (db) => {
      await insertRenewal(db, lic.id);
      await db.query("UPDATE fac_licence_renewal SET status = 'ABANDONED', closed_at = now(), closed_by_id = $2::uuid, abandon_reason = 'Not going ahead' WHERE licence_id = $1::uuid", [lic.id, w.admin.staffId]);
      await db.query("UPDATE fac_licence_renewal SET status = 'ABANDONED', closed_at = now(), closed_by_id = $2::uuid, abandon_reason = 'Abandoned again' WHERE licence_id = $1::uuid", [lic.id, w.admin.staffId]);
    })).toBe("HIS41");
    expect(await as(admin(), async (db) => {
      await insertRenewal(db, lic.id);
      await db.query("UPDATE fac_licence_renewal SET application_ref = 'APP-CHANGED' WHERE licence_id = $1::uuid", [lic.id]);
    })).toBe("42501");
    expect(await as(admin(), (db) => db.query("DELETE FROM fac_licence_renewal WHERE licence_id = $1::uuid", [lic.id]))).toBe("42501");
  });
});

describe("duties", () => {
  const insertDuty = (db, over = {}) =>
    db.query(
      "INSERT INTO fac_statutory_duty (name, kind, lead_days, frequency_months, mode, first_due_on, due_on) VALUES ($1, 'TEST', $2, $3, $4::fac_duty_mode, $5::date, $6::date)",
      [over.name ?? `Db ${rnd()}`, over.lead ?? 30, over.months === undefined ? 3 : over.months, over.mode ?? "FROM_DONE", over.first ?? "2030-01-31", over.due ?? over.first ?? "2030-01-31"],
    );
  const done = (db, dutyId, over = {}) =>
    db.query(
      "INSERT INTO fac_statutory_done (duty_id, done_on, reference, recorded_by_id, due_on_before, due_on_after) VALUES ($1::uuid, $2::date, 'CERT-0001', $3::uuid, $4::date, $5::date)",
      [dutyId, over.doneOn, over.by ?? w.admin.staffId, over.before, over.after ?? null],
    );

  it("have a shape: a lead time of 7 to 180 days, a frequency of 1 to 60 months or Once, fixed dates only with a frequency, a due date unless done once; added active on the first due date", async () => {
    expect(await as(admin(), (db) => insertDuty(db))).toBeNull();
    expect(await as(admin(), (db) => insertDuty(db, { lead: 6 }))).toBe("23514");
    expect(await as(admin(), (db) => insertDuty(db, { lead: 181 }))).toBe("23514");
    expect(await as(admin(), (db) => insertDuty(db, { months: 0 }))).toBe("23514");
    expect(await as(admin(), (db) => insertDuty(db, { months: 61 }))).toBe("23514");
    expect(await as(admin(), (db) => insertDuty(db, { months: null, mode: "FIXED" }))).toBe("23514");
    expect(await as(admin(), (db) => insertDuty(db, { months: null }))).toBeNull();
    expect(await as(admin(), (db) => insertDuty(db, { first: "2030-01-31", due: "2030-02-28" }))).toBe("HIS41");
    expect(await as(admin(), (db) => insertDuty(db, { name: "ab" }))).toBe("23514");
    const d = await newDuty(w, { name: `Db ${rnd()}` });
    expect(await as(admin(), (db) => db.query("DELETE FROM fac_statutory_duty WHERE id = $1::uuid", [d.id]))).toBe("42501");
  });

  it("the next due date moves only to a date after the last date done (HIS41), and the guard stamps due_set_at when it moves", async () => {
    const d = await newDuty(w, { frequencyMonths: 1, firstDueOn: addDays(today(), -40) });
    const r = await w.owner.browser.post(`${F}/duties/${d.id}/done`, { doneOn: addDays(today(), -20), reference: `CERT-${rnd()}` }, key());
    expect(r.status).toBe(201);
    const move = (db, to) => db.query("UPDATE fac_statutory_duty SET due_on = $2::date, version = version + 1 WHERE id = $1::uuid", [d.id, to]);
    expect(await as(admin(), (db) => move(db, addDays(today(), -20)))).toBe("HIS41");
    expect(await as(admin(), (db) => move(db, addDays(today(), -25)))).toBe("HIS41");
    expect(await as(admin(), (db) => move(db, addDays(today(), -19)))).toBeNull();
    expect(await as(admin(), async (db) => {
      const before = (await db.query("SELECT due_set_at FROM fac_statutory_duty WHERE id = $1::uuid", [d.id])).rows[0].due_set_at;
      await move(db, addDays(today(), 30));
      const after = (await db.query("SELECT due_set_at FROM fac_statutory_duty WHERE id = $1::uuid", [d.id])).rows[0].due_set_at;
      if (!(after > before)) throw new Error("due_set_at did not move");
    })).toBeNull();
    expect(await as(admin(), (db) => db.query("UPDATE fac_statutory_duty SET due_set_at = now() WHERE id = $1::uuid", [d.id]))).toBe("42501");
  });

  it("a record done is by the signed-in person, for the due date the duty has now, not in the future, not before the previous record, on an active duty with a next due date; its next date is after its date done", async () => {
    const d = await newDuty(w, { frequencyMonths: 1, firstDueOn: addDays(today(), -40) });
    const ok = { doneOn: addDays(today(), -10), before: d.dueOn, after: addDays(today(), 20) };
    expect(await as(admin(), (db) => done(db, d.id, ok))).toBeNull();
    expect(await as(admin(), (db) => done(db, d.id, { ...ok, by: w.owner.staffId }))).toBe("HIS41");
    expect(await as(admin(), (db) => done(db, d.id, { ...ok, doneOn: addDays(today(), 2) }))).toBe("HIS41");
    expect(await as(admin(), (db) => done(db, d.id, { ...ok, before: addDays(d.dueOn, 1) }))).toBe("HIS41");
    expect(await as(admin(), (db) => done(db, d.id, { ...ok, after: addDays(ok.doneOn, -1) }))).toBe("23514");
    expect(await as(admin(), (db) => done(db, d.id, { ...ok, after: ok.doneOn }))).toBe("23514");
    expect(await as(admin(), async (db) => {
      await done(db, d.id, ok);
      await db.query("UPDATE fac_statutory_duty SET due_on = $2::date, version = version + 1 WHERE id = $1::uuid", [d.id, ok.after]);
      await done(db, d.id, { doneOn: addDays(ok.doneOn, -3), before: ok.after, after: addDays(today(), 50) });
    })).toBe("HIS41"); // before the previous record
    expect(await as(admin(), (db) => db.query("UPDATE fac_statutory_done SET reference = 'CHANGED-1' WHERE duty_id = $1::uuid", [d.id]))).toBe("42501");
    expect(await as(admin(), (db) => db.query("DELETE FROM fac_statutory_done WHERE duty_id = $1::uuid", [d.id]))).toBe("42501");
    // a Once duty already done has no next date: it takes no record
    const once = await newDuty(w, { frequencyMonths: null, firstDueOn: addDays(today(), -10) });
    expect((await w.owner.browser.post(`${F}/duties/${once.id}/done`, { doneOn: addDays(today(), -5), reference: `CERT-${rnd()}` }, key())).status).toBe(201);
    expect(await as(admin(), (db) => done(db, once.id, { doneOn: addDays(today(), -4), before: addDays(today(), -10) }))).toBe("HIS41");
  });

  it("an inactive duty never changes again and takes no record; making it inactive is by the signed-in person, now, with a reason", async () => {
    const d = await newDuty(w, { name: `Db ${rnd()}` });
    const off = (db, by, reason = "The lift was removed") =>
      db.query("UPDATE fac_statutory_duty SET active = false, deactivated_at = now(), deactivated_by_id = $2::uuid, deactivated_reason = $3, version = version + 1 WHERE id = $1::uuid", [d.id, by, reason]);
    expect(await as(admin(), (db) => off(db, w.owner.staffId))).toBe("HIS41");
    expect(await as(admin(), (db) => off(db, w.admin.staffId, "no"))).toBe("23514");
    expect(await as(admin(), async (db) => {
      await off(db, w.admin.staffId);
      await db.query("UPDATE fac_statutory_duty SET lead_days = 40, version = version + 1 WHERE id = $1::uuid", [d.id]);
    })).toBe("HIS41");
    expect(await as(admin(), async (db) => {
      await off(db, w.admin.staffId);
      await done(db, d.id, { doneOn: addDays(today(), -3), before: d.dueOn, after: addDays(today(), 60) });
    })).toBe("HIS41");
    expect(await as(admin(), (db) => db.query("UPDATE fac_statutory_duty SET lead_days = 40 WHERE id = $1::uuid", [d.id]))).toBe("HIS41"); // the version must move by one
  });
});

describe("alerts", () => {
  const alert = (db, kind, id, dueOn, threshold) =>
    db.query("INSERT INTO fac_compliance_alert (subject_kind, licence_id, duty_id, due_on, threshold, raised_on) VALUES ($1::fac_alert_subject, $2::uuid, $3::uuid, $4::date, $5::fac_alert_threshold, '2031-01-01')", [
      kind,
      kind === "LICENCE" ? id : null,
      kind === "DUTY" ? id : null,
      dueOn,
      threshold,
    ]);

  it("take the right threshold for the subject, once per subject, due date and threshold, and only for an active licence or duty", async () => {
    const lic = await licenceWithTerm("2024-01-01", "2024-12-31");
    const duty = await newDuty(w, { name: `Db ${rnd()}` });
    expect(await as(admin(), (db) => alert(db, "LICENCE", lic.id, "2024-12-31", "DAYS_7"))).toBeNull();
    expect(await as(admin(), (db) => alert(db, "LICENCE", lic.id, "2024-12-31", "OVERDUE"))).toBe("23514");
    expect(await as(admin(), (db) => alert(db, "DUTY", duty.id, duty.dueOn, "DAYS_30"))).toBe("23514");
    expect(await as(admin(), (db) => alert(db, "DUTY", duty.id, duty.dueOn, "OVERDUE"))).toBeNull();
    expect(await as(admin(), async (db) => {
      await alert(db, "LICENCE", lic.id, "2024-12-31", "LEAD");
      await alert(db, "LICENCE", lic.id, "2024-12-31", "LEAD");
    })).toBe("23505");
    expect(await as(admin(), async (db) => {
      await alert(db, "DUTY", duty.id, duty.dueOn, "LEAD");
      await alert(db, "DUTY", duty.id, duty.dueOn, "LEAD");
    })).toBe("23505");
    expect(await as(admin(), (db) => db.query("INSERT INTO fac_compliance_alert (subject_kind, licence_id, duty_id, due_on, threshold, raised_on) VALUES ('LICENCE', $1::uuid, $1::uuid, '2024-12-31', 'LEAD', '2031-01-01')", [lic.id]))).toBe("23514");
    const gone = await surrendered();
    expect(await as(admin(), (db) => alert(db, "LICENCE", gone.id, "2024-12-31", "EXPIRED"))).toBe("HIS41");
    expect((await w.admin.browser.post(`${F}/duties/${duty.id}/deactivate`, { reason: "The lift was removed" })).status).toBe(200);
    expect(await as(admin(), (db) => alert(db, "DUTY", duty.id, duty.dueOn, "OVERDUE"))).toBe("HIS41");
  });

  it("never change or go", async () => {
    const lic = await licenceWithTerm("2024-01-01", "2024-12-31");
    await ownerExec(
      "INSERT INTO fac_compliance_alert (subject_kind, licence_id, due_on, threshold, raised_on) VALUES ('LICENCE', $1::uuid, '2024-12-31', 'EXPIRED', '2025-01-01')",
      [lic.id],
    );
    expect(await as(admin(), (db) => db.query("UPDATE fac_compliance_alert SET raised_on = '2025-02-02' WHERE licence_id = $1::uuid", [lic.id]))).toBe("42501");
    expect(await as(admin(), (db) => db.query("DELETE FROM fac_compliance_alert WHERE licence_id = $1::uuid", [lic.id]))).toBe("42501");
  });
});
