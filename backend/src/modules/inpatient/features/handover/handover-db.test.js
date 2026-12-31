// The database's own guarantees for the nursing handover (slice 21, migration handover, HIS29), tried directly in SQL as the app role, every try
// rolled back: the draft and its notes by a nurse of the unit, for the patients in its beds; frozen notes; addenda that never change; the
// states that only move DRAFT -> SUBMITTED -> ACCEPTED | CLOSED; the accepter who neither handed over nor wrote a note; no DELETE anywhere.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, createUnit, loginAs, ownerClient, ownerExec, testDb } from "#test/helpers.js";
import { inWard } from "#test/inpatient-fixtures.js";
import { careWorld, wardPatient } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let app;
let nurse2;
let nurse3;
let nurse4;
let sup;
let p1;
let p2;
let p3;
let opdUnit;
let draft; // DRAFT, notes of p1 (nurseA) and p2 (nurse2), no facts
let sub; // SUBMITTED: notes by nurse2 (p1) and nurseA (p2), handed over by nurse3
let subNotes;
const staff = {};
const user = {};

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  nurse2 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
  nurse3 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
  nurse4 = await loginAs(ctx, { roles: ["ward_nurse"], unitId: w.wardA.id });
  sup = await loginAs(ctx, { roles: ["nursing_superintendent"] });
  p1 = (await wardPatient(ctx, w)).admission;
  p2 = (await wardPatient(ctx, w)).admission;
  p3 = (await inWard(ctx, w, w.bedsB.general[0], w.nurseB)).admission;
  opdUnit = await createUnit(ctx.prisma, { kind: "OPD" });
  const people = { a: w.nurseA, b: w.nurseB, n2: nurse2, n3: nurse3, n4: nurse4, sup, doctor: { user: { id: w.doctor.userId } } };
  for (const [k, p] of Object.entries(people)) {
    user[k] = p.user.id;
    staff[k] = (await ownerExec("SELECT staff_id::text AS s FROM app_user WHERE id = $1", [p.user.id])).rows[0].s;
  }
  draft = await setupHandover("2030-01-01", "MORNING", [[p1, "a"], [p2, "n2"]], null);
  sub = await setupHandover("2030-01-02", "MORNING", [[p1, "n2"], [p2, "a"]], "n3");
  subNotes = (await ownerExec("SELECT id::text AS id, admission_id::text AS admission_id FROM ip_handover_note WHERE handover_id = $1", [sub])).rows;
}, 300_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});

/** Runs fn as user `who` in a transaction: committed when `commit`, else always rolled back. Resolves to the SQLSTATE of the error, or null. */
async function inTx(who, fn, { commit = false } = {}) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [user[who]]);
    await fn(app);
    await app.query(commit ? "COMMIT" : "ROLLBACK");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}
const must = async (who, fn) => expect(await inTx(who, fn, { commit: true })).toBeNull();

const insertHandover = (c, unit, date, shift, extra = "", vals = "", status = "DRAFT") =>
  c.query(`INSERT INTO ip_handover (unit_id, shift_date, shift, status${extra}) VALUES ($1::uuid, $2::date, $3, '${status}'${vals}) RETURNING id::text AS id`, [unit, date, shift]);
const insertNote = (c, handoverId, adm, by, over = {}) => {
  const cols = { situation: "'Stable'", written_by_staff_id: `'${staff[by]}'`, ...over };
  return c.query(
    `INSERT INTO ip_handover_note (handover_id, admission_id, patient_id, ${Object.keys(cols).join(", ")})
     SELECT $1::uuid, a.id, a.patient_id, ${Object.values(cols).join(", ")} FROM admission a WHERE a.id = $2::uuid RETURNING id::text AS id`,
    [handoverId, adm.id],
  );
};
const freeze = (c, handoverId) =>
  c.query("UPDATE ip_handover_note SET ews_score = NULL, ews_band = NULL, missed_doses = 0, diet_summary = 'No diet order', in_ward_at_submit = true, version = version + 1 WHERE handover_id = $1::uuid", [handoverId]);
const move = (c, id, status, version, set = "") => c.query(`UPDATE ip_handover SET status = $2, version = $3 ${set} WHERE id = $1::uuid`, [id, status, version]);

/** A committed handover: notes [[admission, who]], frozen and handed over by `submitter` when given. */
async function setupHandover(date, shift, notes, submitter) {
  let id;
  const first = notes[0][1];
  await must(first, async (c) => (id = (await insertHandover(c, w.wardA.id, date, shift)).rows[0].id));
  for (const [adm, by] of notes) await must(by, (c) => insertNote(c, id, adm, by));
  if (submitter) {
    await must(submitter, async (c) => {
      await freeze(c, id);
      await move(c, id, "SUBMITTED", 1);
    });
  }
  return id;
}

describe("starting a handover (HIS29)", () => {
  it("allows a nurse of the ward a draft (the baseline) and the superintendent a closed row for a shift with none", async () => {
    expect(await inTx("a", (c) => insertHandover(c, w.wardA.id, "2030-02-01", "NIGHT"))).toBeNull();
    expect(await inTx("sup", (c) => insertHandover(c, w.wardA.id, "2030-02-01", "NIGHT", ", close_reason", ", 'No nurse on duty'", "CLOSED"))).toBeNull();
  });

  it("refuses a nurse of another ward, a doctor, the superintendent as a writer, a handed-over state, a closed row by a nurse, a bad version and a non-ward unit", async () => {
    for (const who of ["b", "doctor", "sup"]) expect(await inTx(who, (c) => insertHandover(c, w.wardA.id, "2030-02-02", "NIGHT")), who).toBe("HIS29");
    expect(await inTx("a", (c) => insertHandover(c, w.wardA.id, "2030-02-02", "NIGHT", ", submitted_at, submitted_by_staff_id", `, now(), '${staff.a}'`, "SUBMITTED"))).toBe("HIS29");
    expect(await inTx("a", (c) => insertHandover(c, w.wardA.id, "2030-02-02", "NIGHT", ", close_reason", ", 'ward was shut'", "CLOSED"))).toBe("HIS29");
    expect(await inTx("sup", (c) => insertHandover(c, w.wardA.id, "2030-02-02", "NIGHT", ", close_reason, accepted_at, accepted_by_staff_id", `, 'closed', now(), '${staff.a}'`, "CLOSED"))).toBe("HIS29");
    expect(await inTx("a", (c) => insertHandover(c, w.wardA.id, "2030-02-02", "NIGHT", ", version", ", 3"))).toBe("HIS29");
    expect(await inTx("sup", (c) => insertHandover(c, opdUnit.id, "2030-02-02", "NIGHT", ", close_reason", ", 'closed'", "CLOSED"))).toBe("HIS29");
  });

  it("keeps the shape: one shift of the three, one handover per unit and shift, a draft with no state fields, a closed row with its reason", async () => {
    expect(await inTx("a", (c) => insertHandover(c, w.wardA.id, "2030-02-03", "DAYTIME"))).toBe("23514");
    expect(await inTx("a", (c) => insertHandover(c, w.wardA.id, "2030-01-01", "MORNING"))).toBe("23505");
    expect(await inTx("a", (c) => insertHandover(c, w.wardA.id, "2030-02-03", "NIGHT", ", close_reason", ", 'a draft cannot carry a reason'"))).toBe("23514");
    expect(await inTx("sup", (c) => insertHandover(c, w.wardA.id, "2030-02-03", "NIGHT", ", close_reason", ", NULL", "CLOSED"))).toBe("23514");
    expect(await inTx("sup", (c) => insertHandover(c, w.wardA.id, "2030-02-03", "NIGHT", ", close_reason", ", 'ab'", "CLOSED"))).toBe("23514");
  });
});

describe("the notes (HIS29)", () => {
  it("are one per patient per handover", async () => {
    expect(await inTx("n3", (c) => insertNote(c, draft, p1, "n3", { situation: "'Another note'" }))).toBe("23505");
  });

  it("refuses a nurse of another ward, a doctor, a patient of another ward, another patient's id, another author, facts, a version, and a changed handover", async () => {
    let fresh;
    await must("a", async (c) => (fresh = (await insertHandover(c, w.wardA.id, "2030-03-01", "MORNING")).rows[0].id));
    expect(await inTx("a", (c) => insertNote(c, fresh, p1, "a"))).toBeNull();
    for (const who of ["b", "doctor", "sup"]) expect(await inTx(who, (c) => insertNote(c, fresh, p1, who === "doctor" ? "a" : who)), who).toBe("HIS29");
    expect(await inTx("a", (c) => insertNote(c, fresh, p3, "a"))).toBe("HIS29"); // in ward B's bed
    expect(await inTx("a", (c) => insertNote(c, fresh, p1, "n2"))).toBe("HIS29"); // written by someone else
    expect(await inTx("a", (c) => insertNote(c, fresh, p1, "a", { in_ward_at_submit: "true" }))).toBe("HIS29");
    expect(await inTx("a", (c) => insertNote(c, fresh, p1, "a", { version: "2" }))).toBe("HIS29");
    expect(await inTx("a", (c) => c.query("INSERT INTO ip_handover_note (handover_id, admission_id, patient_id, situation, written_by_staff_id) SELECT $1::uuid, a.id, p.id, 'x', $3::uuid FROM admission a, patient p WHERE a.id = $2::uuid AND p.id <> a.patient_id LIMIT 1", [fresh, p1.id, staff.a]))).toBe("HIS29");
    expect(await inTx("a", (c) => insertNote(c, fresh, p1, "a", { situation: "''" }))).toBe("23514");
    expect(await inTx("a", (c) => insertNote(c, fresh, p1, "a", { situation: `'${"x".repeat(501)}'` }))).toBe("22001"); // varchar(500)
  });

  it("change while the handover is a draft (the last author moves, the writers add up) and are frozen the moment it is not", async () => {
    expect(await inTx("n3", (c) => c.query("UPDATE ip_handover_note SET situation = 'Rewritten', written_by_staff_id = $2::uuid, version = version + 1 WHERE handover_id = $1::uuid AND admission_id = $3::uuid", [draft, staff.n3, p1.id]))).toBeNull();
    expect(await inTx("n3", async (c) => {
      await c.query("UPDATE ip_handover_note SET situation = 'Rewritten', written_by_staff_id = $2::uuid, version = version + 1 WHERE handover_id = $1::uuid AND admission_id = $3::uuid", [draft, staff.n3, p1.id]);
      const { rows } = await c.query("SELECT author_staff_ids::text[] AS ids FROM ip_handover_note WHERE handover_id = $1::uuid AND admission_id = $2::uuid", [draft, p1.id]);
      if (rows[0].ids.length !== 2 || !rows[0].ids.includes(staff.a) || !rows[0].ids.includes(staff.n3)) throw Object.assign(new Error("authors"), { code: "XXTST" });
    })).toBeNull();
    const edit = (who, sql = "situation = 'Changed'", v = 1) => inTx(who, (c) => c.query(`UPDATE ip_handover_note SET ${sql}, written_by_staff_id = $2::uuid, version = version + ${v} WHERE id = $1::uuid`, [subNotes[0].id, staff[who]]));
    expect(await edit("n4")).toBe("HIS29"); // handed over: frozen
    expect(await edit("a")).toBe("HIS29");
    expect(await edit("b")).toBe("HIS29");
    expect(await inTx("n3", (c) => insertNote(c, sub, p3, "n3"))).toBe("HIS29"); // no new note either
    expect(await inTx("n4", (c) => c.query("UPDATE ip_handover_note SET ews_score = 4, ews_band = 'MEDIUM' WHERE id = $1::uuid", [subNotes[0].id]))).toBe("HIS29");
    // a draft's note: another nurse's rewrite must name herself, move the version by one and change only the text
    const only = (sql) => inTx("n3", (c) => c.query(`UPDATE ip_handover_note SET ${sql} WHERE handover_id = $1::uuid AND admission_id = $2::uuid`, [draft, p1.id]));
    expect(await only(`situation = 'x', written_by_staff_id = '${staff.a}', version = version + 1`)).toBe("HIS29");
    expect(await only(`situation = 'x', written_by_staff_id = '${staff.n3}', version = version + 2`)).toBe("HIS29");
    expect(await only(`situation = 'x', written_by_staff_id = '${staff.n3}', version = version + 1, admission_id = '${p2.id}'`)).toBe("42501"); // no column grant
    expect(await only(`author_staff_ids = ARRAY['${staff.n3}'::uuid], situation = 'x', written_by_staff_id = '${staff.n3}', version = version + 1`)).toBeNull(); // the guard fixes the writers itself
  });

  it("fill their frozen facts once, without changing the note, and only while the handover is a draft", async () => {
    const facts = "ews_score = 3, ews_band = 'LOW_MEDIUM', missed_doses = 1, diet_summary = 'Soft', in_ward_at_submit = true, version = version + 1";
    const doFacts = (who, id, sql = facts) => inTx(who, (c) => c.query(`UPDATE ip_handover_note SET ${sql} WHERE handover_id = $1::uuid AND admission_id = $2::uuid`, [id, p1.id]));
    expect(await doFacts("n3", draft)).toBeNull();
    expect(await doFacts("n3", draft, `${facts}, situation = 'sneaky'`)).toBe("HIS29");
    expect(await doFacts("b", draft)).toBe("HIS29");
    expect(await doFacts("n3", sub, "missed_doses = 9, version = version + 1")).toBe("HIS29");
    expect(await doFacts("n3", draft, "ews_score = 3, ews_band = NULL, in_ward_at_submit = true, version = version + 1")).toBe("23514");
    expect(await doFacts("n3", draft, "ews_score = 300, ews_band = 'LOW', in_ward_at_submit = true, version = version + 1")).toBe("23514");
    expect(await doFacts("n3", draft, "missed_doses = 2, version = version + 1")).toBe("HIS29"); // facts come together with in_ward_at_submit
  });
});

describe("the states (HIS29)", () => {
  it("move only DRAFT -> SUBMITTED -> ACCEPTED or CLOSED, and DRAFT -> CLOSED, one version at a time, with the times and people stamped by the database", async () => {
    // handing over needs every note's facts filled
    expect(await inTx("n3", (c) => move(c, draft, "SUBMITTED", 1))).toBe("HIS29");
    expect(await inTx("n3", async (c) => {
      await freeze(c, draft);
      await move(c, draft, "SUBMITTED", 1, ", submitted_by_staff_id = '" + staff.a + "', submitted_at = '2001-01-01'");
      const { rows } = await c.query("SELECT submitted_by_staff_id::text AS by, submitted_at > now() - interval '1 minute' AS fresh FROM ip_handover WHERE id = $1::uuid", [draft]);
      if (rows[0].by !== staff.n3 || rows[0].fresh !== true) throw Object.assign(new Error("not stamped"), { code: "XXTST" });
    })).toBeNull();
    expect(await inTx("b", async (c) => { await freeze(c, draft); await move(c, draft, "SUBMITTED", 1); })).toBe("HIS29");
    expect(await inTx("sup", async (c) => { await freeze(c, draft); await move(c, draft, "SUBMITTED", 1); })).toBe("HIS29");
    expect(await inTx("n3", async (c) => { await freeze(c, draft); await move(c, draft, "SUBMITTED", 2); })).toBe("HIS29"); // the version moves by one
    expect(await inTx("n3", async (c) => { await freeze(c, draft); await move(c, draft, "ACCEPTED", 1); })).toBe("HIS29"); // not DRAFT -> ACCEPTED
    for (const to of ["DRAFT", "SUBMITTED"]) expect(await inTx("n4", (c) => move(c, sub, to, 2)), to).toBe("HIS29"); // not backwards or to itself
    expect(await inTx("n4", (c) => c.query("UPDATE ip_handover SET shift = 'EVENING', version = 2 WHERE id = $1::uuid", [sub]))).toBe("42501"); // no column grant
    expect(await inTx("n4", (c) => c.query("UPDATE ip_handover SET unit_id = $2::uuid, version = 2 WHERE id = $1::uuid", [sub, w.wardB.id]))).toBe("42501");
    // closing: the superintendent, with a reason, from a draft or a submitted handover; never a nurse
    const close = (who, id, v, reason = "'Same nurse continued on a double shift'") => inTx(who, (c) => move(c, id, "CLOSED", v, `, close_reason = ${reason}`));
    expect(await close("sup", sub, 2)).toBeNull();
    expect(await close("sup", draft, 1)).toBeNull();
    expect(await close("a", sub, 2)).toBe("HIS29");
    expect(await close("n4", draft, 1)).toBe("HIS29");
    expect(await close("sup", sub, 2, "NULL")).toBe("23514");
    expect(await close("sup", sub, 2, "'ab'")).toBe("23514");
  });

  it("an accepter is neither the one who handed over nor anyone who wrote a note of it", async () => {
    const acceptBy = (who, v = 2, comment = "'Understood'") => inTx(who, (c) => move(c, sub, "ACCEPTED", v, `, accept_comment = ${comment}`));
    expect(await acceptBy("n3")).toBe("HIS29"); // the submitter
    expect(await acceptBy("n2")).toBe("HIS29"); // wrote the note of p1
    expect(await acceptBy("a")).toBe("HIS29"); // wrote the note of p2
    expect(await acceptBy("b")).toBe("HIS29"); // another ward
    expect(await acceptBy("sup")).toBe("HIS29"); // oversees, does not accept
    expect(await acceptBy("doctor")).toBe("HIS29");
    expect(await acceptBy("n4", 3)).toBe("HIS29"); // the version moves by one
    expect(await acceptBy("n4", 2, "''")).toBe("23514");
    expect(await inTx("n4", async (c) => {
      await move(c, sub, "ACCEPTED", 2, ", accept_comment = 'Understood', accepted_by_staff_id = '" + staff.a + "'");
      const { rows } = await c.query("SELECT accepted_by_staff_id::text AS by FROM ip_handover WHERE id = $1::uuid", [sub]);
      if (rows[0].by !== staff.n4) throw Object.assign(new Error("forged accepter"), { code: "XXTST" });
    })).toBeNull();
  });

  it("a writer of a note who was overwritten by another nurse still cannot accept (the writers are kept, not just the last one)", async () => {
    let id;
    await must("a", async (c) => (id = (await insertHandover(c, w.wardA.id, "2030-04-01", "EVENING")).rows[0].id));
    await must("a", (c) => insertNote(c, id, p1, "a"));
    await must("a", (c) => insertNote(c, id, p2, "a"));
    await must("n2", (c) => c.query("UPDATE ip_handover_note SET situation = 'Overwritten', written_by_staff_id = $2::uuid, version = version + 1 WHERE handover_id = $1::uuid", [id, staff.n2]));
    await must("n3", async (c) => { await freeze(c, id); await move(c, id, "SUBMITTED", 1); });
    expect(await inTx("a", (c) => move(c, id, "ACCEPTED", 2))).toBe("HIS29");
    expect(await inTx("n4", (c) => move(c, id, "ACCEPTED", 2))).toBeNull();
  });
});

describe("the addenda (HIS29)", () => {
  const add = (c, noteId, by, text = "'BP rechecked'") => c.query(`INSERT INTO ip_handover_addendum (note_id, text, written_by_staff_id) VALUES ($1::uuid, ${text}, $2::uuid)`, [noteId, staff[by]]);
  it("are added to a note of a handed-over handover by a nurse of the unit or the superintendent, who is the writer", async () => {
    expect(await inTx("n4", (c) => add(c, subNotes[0].id, "n4"))).toBeNull();
    expect(await inTx("sup", (c) => add(c, subNotes[0].id, "sup"))).toBeNull();
    expect(await inTx("b", (c) => add(c, subNotes[0].id, "b"))).toBe("HIS29");
    expect(await inTx("doctor", (c) => add(c, subNotes[0].id, "a"))).toBe("HIS29");
    expect(await inTx("n4", (c) => add(c, subNotes[0].id, "a"))).toBe("HIS29"); // not the signed-in writer
    expect(await inTx("n4", (c) => add(c, subNotes[0].id, "n4", "''"))).toBe("23514");
    expect(await inTx("n4", (c) => add(c, subNotes[0].id, "n4", `'${"x".repeat(501)}'`))).toBe("22001");
    const draftNote = (await ownerExec("SELECT id::text AS id FROM ip_handover_note WHERE handover_id = $1 LIMIT 1", [draft])).rows[0];
    // `draft` was submitted and closed inside rolled-back tries only: it is still a draft here
    expect(await inTx("n4", (c) => add(c, draftNote.id, "n4"))).toBe("HIS29");
  });

  it("never change: no UPDATE and no DELETE for the app, and the trigger stops the owner", async () => {
    await must("n4", (c) => add(c, subNotes[1].id, "n4"));
    const ids = (await ownerExec("SELECT id::text AS id FROM ip_handover_addendum WHERE note_id = $1", [subNotes[1].id])).rows;
    expect(await inTx("n4", (c) => c.query("UPDATE ip_handover_addendum SET text = 'edited' WHERE id = $1::uuid", [ids[0].id]))).toBe("42501");
    expect(await inTx("n4", (c) => c.query("DELETE FROM ip_handover_addendum"))).toBe("42501");
    const owner = await ownerClient();
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [user.n4]);
      await expect(owner.query("UPDATE ip_handover_addendum SET text = 'edited' WHERE id = $1::uuid", [ids[0].id])).rejects.toMatchObject({ code: "HIS29" });
    } finally {
      await owner.query("ROLLBACK").catch(() => {});
      await owner.end();
    }
  });
});

describe("nothing is deleted", () => {
  it("the app role cannot DELETE a handover, a note or an addendum, and his_report reads none of them", async () => {
    for (const table of ["ip_handover", "ip_handover_note", "ip_handover_addendum"]) {
      expect(await inTx("n4", (c) => c.query(`DELETE FROM ${table}`)), table).toBe("42501");
      const { rows } = await ownerExec("SELECT has_table_privilege('his_report', $1, 'SELECT') AS r, has_table_privilege('his_app', $1, 'DELETE') AS d, has_table_privilege('his_app', $1, 'TRUNCATE') AS t", [table]);
      expect(rows[0]).toEqual({ r: false, d: false, t: false });
    }
  });

  it("a note of an admission is audited without its text", async () => {
    const { rows } = await ownerExec("SELECT changed_fields FROM audit_event WHERE table_name = 'ip_handover_note' AND action = 'INSERT' LIMIT 1");
    expect(rows.length).toBe(1);
    expect(JSON.stringify(rows[0])).not.toContain("Stable");
  });
});
