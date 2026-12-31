// The monthly MIS's database rules (slice 37, M12; SQLSTATE HIS44, HIS09 for separation of duties), tried in raw SQL: as the app role (no UPDATE or DELETE grant at all: 42501) and as the owner (every right: the
// guard trigger itself raises, the backstop for a role with more rights). Every try is rolled back. Synthetic data; no patient exists in these tables.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createStaffUser, createTestContext, ownerClient, testDb } from "#test/helpers.js";
import { staffIdOf } from "#test/roster-fixtures.js";

let ctx;
let app;
let owner;
let ms; // medical superintendent
let qt; // quality team, the proposer
let doc; // a doctor with a scorecard
let doc2;
let other;
const MONTH = "2020-03";

beforeAll(async () => {
  ctx = await createTestContext();
  const mk = async (opts) => {
    const u = await createStaffUser(ctx.prisma, opts);
    return { userId: u.id, staffId: await staffIdOf(u.id) };
  };
  ms = await mk({ roles: ["medical_superintendent"] });
  qt = await mk({ roles: ["quality_team"] });
  doc = await mk({ roles: [] });
  doc2 = await mk({ roles: [] });
  other = await mk({ roles: [] });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  owner = await ownerClient();
}, 120_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await ctx?.close();
});

/** Runs fn on `client` acting as `userId` in a transaction that is always rolled back; resolves to the SQLSTATE of the first failure, or null. */
async function tryOn(client, userId, fn) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn();
    return null;
  } catch (e) {
    return e.code;
  } finally {
    await client.query("ROLLBACK").catch(() => {});
  }
}
const asOwner = (userId, fn) => tryOn(owner, userId, fn);
const switchTo = (userId) => owner.query("SELECT set_config('app.user_id', $1, true)", [userId]);

const MEANING = "How many patients were seen in the outpatient department in the month";
// A proposal by `by`, its request, approved by the fixture approver; returns { proposalId, requestId }. Runs inside the caller's transaction on the owner client.
async function proposalAndApproval(by, { code = "opd_visits", target = null, status = "APPROVED", decider = ms } = {}) {
  await switchTo(by.userId);
  const p = await owner.query(
    "INSERT INTO mis_kpi_proposal (code, meaning, target, formula_version, reason, proposed_by_staff_id) VALUES ($1, $2, $3, 1, 'First definition', $4::uuid) RETURNING id::text AS id",
    [code, MEANING, target, by.staffId],
  );
  const proposalId = p.rows[0].id;
  const r = await owner.query("INSERT INTO approval_request (kind, subject_id, summary, payload_hash) VALUES ('mis.kpi_definition', $1::uuid, 'KPI definition', repeat('a', 64)) RETURNING id::text AS id", [proposalId]);
  if (status === "APPROVED") {
    await switchTo(decider.userId);
    await owner.query("UPDATE approval_request SET status = 'APPROVED' WHERE id = $1::uuid", [r.rows[0].id]);
  }
  return { proposalId, requestId: r.rows[0].id };
}
const versionSql = `INSERT INTO mis_kpi_definition_version (code, version, meaning, target, formula_version, reason, proposal_id, proposed_by_staff_id, signed_by_staff_id, signed_at, approval_request_id)
                    VALUES ($1, $2::int, $3, $4, $5::int, 'First definition', $6::uuid, $7::uuid, $8::uuid, now(), $9::uuid)`;

describe("the KPI dictionary", () => {
  it("a proposal is made by the signed-in person, and is then signed by someone else, version 1", async () => {
    expect(
      await asOwner(qt.userId, async () => {
        const { proposalId, requestId } = await proposalAndApproval(qt);
        await switchTo(ms.userId);
        await owner.query(versionSql, ["opd_visits", 1, MEANING, null, 1, proposalId, qt.staffId, ms.staffId, requestId]);
      }),
    ).toBeNull();
  });

  it("a proposal in another person's name is refused", async () => {
    expect(
      await asOwner(qt.userId, async () => {
        await owner.query("INSERT INTO mis_kpi_proposal (code, meaning, formula_version, reason, proposed_by_staff_id) VALUES ('opd_visits', $1, 1, 'A reason', $2::uuid)", [MEANING, ms.staffId]);
      }),
    ).toBe("HIS44");
  });

  it("a proposal's formula version is above 0, its text is the right length and its target is not negative", async () => {
    const insert = (over) => async () => owner.query("INSERT INTO mis_kpi_proposal (code, meaning, target, formula_version, reason, proposed_by_staff_id) VALUES ('opd_visits', $1, $2, $3::int, 'A reason', $4::uuid)", [over.meaning ?? MEANING, over.target ?? null, over.fv ?? 1, qt.staffId]);
    expect(await asOwner(qt.userId, insert({ fv: 0 }))).toBe("23514");
    expect(await asOwner(qt.userId, insert({ meaning: "too short" }))).toBe("23514");
    expect(await asOwner(qt.userId, insert({ target: -1 }))).toBe("23514");
  });

  it("the signer is never the proposer (HIS09)", async () => {
    expect(
      await asOwner(ms.userId, async () => {
        const { proposalId, requestId } = await proposalAndApproval(ms, { decider: other }); // the request is decided by someone else, but the version is signed by its proposer
        await switchTo(ms.userId);
        await owner.query(versionSql, ["opd_visits", 1, MEANING, null, 1, proposalId, ms.staffId, ms.staffId, requestId]);
      }),
    ).toBe("HIS09");
  });

  it("a version is written only through an approved request that names its proposal", async () => {
    expect(
      await asOwner(qt.userId, async () => {
        const { proposalId, requestId } = await proposalAndApproval(qt, { status: "PENDING" });
        await switchTo(ms.userId);
        await owner.query(versionSql, ["opd_visits", 1, MEANING, null, 1, proposalId, qt.staffId, ms.staffId, requestId]);
      }),
    ).toBe("HIS44");
    expect(
      await asOwner(qt.userId, async () => {
        const a = await proposalAndApproval(qt);
        const b = await proposalAndApproval(qt, { code: "new_patients" });
        await switchTo(ms.userId);
        await owner.query(versionSql, ["opd_visits", 1, MEANING, null, 1, a.proposalId, qt.staffId, ms.staffId, b.requestId]); // another proposal's request
      }),
    ).toBe("HIS44");
  });

  it("a version is exactly what was proposed: its text, target and formula version", async () => {
    const run = (over) =>
      asOwner(qt.userId, async () => {
        const { proposalId, requestId } = await proposalAndApproval(qt);
        await switchTo(ms.userId);
        await owner.query(versionSql, ["opd_visits", 1, over.meaning ?? MEANING, over.target ?? null, over.fv ?? 1, proposalId, qt.staffId, ms.staffId, requestId]);
      });
    expect(await run({ meaning: `${MEANING}, changed on the way` })).toBe("HIS44");
    expect(await run({ target: 5 })).toBe("HIS44");
    expect(await run({ fv: 2 })).toBe("HIS44");
  });

  it("a version follows the one before it: no gap, no repeat", async () => {
    expect(
      await asOwner(qt.userId, async () => {
        const { proposalId, requestId } = await proposalAndApproval(qt);
        await switchTo(ms.userId);
        await owner.query(versionSql, ["opd_visits", 2, MEANING, null, 1, proposalId, qt.staffId, ms.staffId, requestId]);
      }),
    ).toBe("HIS44");
    expect(
      await asOwner(qt.userId, async () => {
        const a = await proposalAndApproval(qt);
        await switchTo(ms.userId);
        await owner.query(versionSql, ["opd_visits", 1, MEANING, null, 1, a.proposalId, qt.staffId, ms.staffId, a.requestId]);
        const b = await proposalAndApproval(qt);
        await switchTo(ms.userId);
        await owner.query(versionSql, ["opd_visits", 1, MEANING, null, 1, b.proposalId, qt.staffId, ms.staffId, b.requestId]); // version 1 again
      }),
    ).toBe("HIS44");
  });

  it("a version is signed by the signed-in person", async () => {
    expect(
      await asOwner(qt.userId, async () => {
        const { proposalId, requestId } = await proposalAndApproval(qt);
        await switchTo(other.userId);
        await owner.query(versionSql, ["opd_visits", 1, MEANING, null, 1, proposalId, qt.staffId, ms.staffId, requestId]); // signed in the name of the MS by someone else
      }),
    ).toBe("HIS44");
  });

  it("nothing is changed or deleted: not by the app (no grant), not by the owner (the guard)", async () => {
    const withVersion = async (fn) => {
      const { proposalId, requestId } = await proposalAndApproval(qt);
      await switchTo(ms.userId);
      await owner.query(versionSql, ["opd_visits", 1, MEANING, null, 1, proposalId, qt.staffId, ms.staffId, requestId]);
      await fn(proposalId);
    };
    expect(await asOwner(qt.userId, () => withVersion(() => owner.query("UPDATE mis_kpi_definition_version SET meaning = meaning || ' more'")))).toBe("HIS44");
    expect(await asOwner(qt.userId, () => withVersion(() => owner.query("DELETE FROM mis_kpi_definition_version")))).toBe("HIS44");
    expect(await asOwner(qt.userId, () => withVersion((id) => owner.query("UPDATE mis_kpi_proposal SET reason = 'Another reason' WHERE id = $1::uuid", [id])))).toBe("HIS44");
    expect(await tryOn(app, ms.userId, () => app.query("UPDATE mis_kpi_definition_version SET meaning = meaning"))).toBe("42501");
    expect(await tryOn(app, ms.userId, () => app.query("DELETE FROM mis_kpi_proposal"))).toBe("42501");
  });
});

// A pack with one hospital value, one scorecard with one value, as the system user: the builder's own shape. `mid` runs inside the same transaction.
async function writePack(mid, { audience = "LIVE", month = MONTH } = {}) {
  await switchTo(SYSTEM_USER_ID);
  const p = await owner.query("INSERT INTO mis_monthly_pack (month, built_at, audience, late, release_at) VALUES ($1, now(), $2, false, now() + interval '3 days') RETURNING id::text AS id", [month, audience]);
  const packId = p.rows[0].id;
  await owner.query("INSERT INTO mis_monthly_value (pack_id, kpi_code, status) VALUES ($1::uuid, 'opd_visits', 'UNSIGNED')", [packId]);
  const c = await owner.query("INSERT INTO mis_scorecard (pack_id, staff_id) VALUES ($1::uuid, $2::uuid) RETURNING id::text AS id", [packId, doc.staffId]);
  const scorecardId = c.rows[0].id;
  await owner.query("INSERT INTO mis_scorecard_value (scorecard_id, kpi_code, status) VALUES ($1::uuid, 'doc_opd_consultations', 'UNSIGNED')", [scorecardId]);
  if (mid) await mid({ packId, scorecardId });
  return { packId, scorecardId };
}

describe("the pack", () => {
  it("the builder (the system user) writes a pack, its values, a scorecard and its values", async () => {
    expect(await asOwner(SYSTEM_USER_ID, () => writePack())).toBeNull();
  });

  it("nobody but the system user writes a pack or a number in one (HIS44)", async () => {
    expect(await asOwner(ms.userId, async () => owner.query("INSERT INTO mis_monthly_pack (month, built_at, audience, late, release_at) VALUES ($1, now(), 'LIVE', false, now() + interval '3 days')", [MONTH]))).toBe("HIS44");
    expect(
      await asOwner(SYSTEM_USER_ID, async () => {
        const { packId, scorecardId } = await writePack();
        await switchTo(ms.userId);
        const bad = [
          ["INSERT INTO mis_monthly_value (pack_id, kpi_code, status) VALUES ($1::uuid, 'new_patients', 'UNSIGNED')", [packId]],
          ["INSERT INTO mis_scorecard (pack_id, staff_id) VALUES ($1::uuid, $2::uuid)", [packId, doc2.staffId]],
          ["INSERT INTO mis_scorecard_value (scorecard_id, kpi_code, status) VALUES ($1::uuid, 'doc_deaths', 'UNSIGNED')", [scorecardId]],
        ];
        for (const [sql, params] of bad) {
          let code = null;
          await owner.query("SAVEPOINT s");
          try {
            await owner.query(sql, params);
          } catch (e) {
            code = e.code;
          }
          await owner.query("ROLLBACK TO s");
          expect(code, sql).toBe("HIS44");
        }
      }),
    ).toBeNull();
  });

  it("a pack is of a month that is over", async () => {
    const thisMonth = new Date().toISOString().slice(0, 7);
    expect(await asOwner(SYSTEM_USER_ID, () => writePack(null, { month: thisMonth }))).toBe("HIS44");
    expect(await asOwner(SYSTEM_USER_ID, () => writePack(null, { month: "2999-01" }))).toBe("HIS44");
  });

  it("a month has one pack", async () => {
    expect(await asOwner(SYSTEM_USER_ID, async () => { await writePack(); await writePack(); })).toBe("23505");
  });

  it("a number only when the status is SIGNED, and a SIGNED figure needs its definition version to exist", async () => {
    const value = (status, extra) => async () => {
      const { packId } = await writePack();
      await owner.query(`INSERT INTO mis_monthly_value (pack_id, kpi_code, status, value, definition_version, numerator) VALUES ($1::uuid, 'new_patients', $2, ${extra})`, [packId, status]);
    };
    expect(await asOwner(SYSTEM_USER_ID, value("UNSIGNED", "5, NULL, NULL"))).toBe("23514");
    expect(await asOwner(SYSTEM_USER_ID, value("NO_DATA", "NULL, NULL, 3"))).toBe("23514"); // not even a numerator without a number
    expect(await asOwner(SYSTEM_USER_ID, value("SIGNED", "5, 1, 5"))).toBe("HIS44"); // version 1 of new_patients does not exist
    expect(await asOwner(SYSTEM_USER_ID, value("SIGNED", "NULL, NULL, NULL"))).toBe("23514"); // SIGNED with no number and no version
    expect(await asOwner(SYSTEM_USER_ID, value("UNSIGNED", "NULL, 1, NULL"))).toBe("HIS44"); // a version that does not exist (and an UNSIGNED figure has none)
    expect(await asOwner(SYSTEM_USER_ID, value("MADE_UP", "NULL, NULL, NULL"))).toBe("23514");
  });

  it("a part is written with its pack, never added to a pack built earlier", async () => {
    // A pack that is committed in an earlier transaction: the pack of 2020-04, removed afterwards by the test database's own reset (it is the only one).
    await owner.query("BEGIN");
    await switchTo(SYSTEM_USER_ID);
    await owner.query("INSERT INTO mis_monthly_pack (month, built_at, audience, late, release_at) VALUES ('2020-04', now(), 'LIVE', false, now() + interval '3 days')");
    await owner.query("COMMIT");
    const code = await asOwner(SYSTEM_USER_ID, async () => {
      const p = await owner.query("SELECT id::text AS id FROM mis_monthly_pack WHERE month = '2020-04'");
      await owner.query("INSERT INTO mis_monthly_value (pack_id, kpi_code, status) VALUES ($1::uuid, 'opd_visits', 'UNSIGNED')", [p.rows[0].id]);
    });
    expect(code).toBe("HIS44");
  });

  it("a department figure needs a signed definition and exactly the department's scorecards, at least 3", async () => {
    expect(
      await asOwner(SYSTEM_USER_ID, async () => {
        const { packId } = await writePack();
        const dept = (await owner.query("SELECT id::text AS id FROM department LIMIT 1")).rows[0].id;
        await owner.query("INSERT INTO mis_scorecard_department_value (pack_id, department_id, kpi_code, value, doctor_count) VALUES ($1::uuid, $2::uuid, 'doc_opd_consultations', 4, 3)", [packId, dept]);
      }),
    ).toBe("HIS44"); // no signed definition, and no 3 scorecards
    expect(
      await asOwner(SYSTEM_USER_ID, async () => {
        const { packId } = await writePack();
        const dept = (await owner.query("SELECT id::text AS id FROM department LIMIT 1")).rows[0].id;
        await owner.query("INSERT INTO mis_scorecard_department_value (pack_id, department_id, kpi_code, value, doctor_count) VALUES ($1::uuid, $2::uuid, 'doc_opd_consultations', 4, 2)", [packId, dept]);
      }),
    ).toBe("HIS44"); // fewer than 3 (the CHECK says the same)
  });

  it("a pack, its values, scorecards and department figures are never changed or deleted", async () => {
    expect(await asOwner(SYSTEM_USER_ID, async () => { await writePack(); await owner.query("UPDATE mis_monthly_pack SET late = true"); })).toBe("HIS44");
    expect(await asOwner(SYSTEM_USER_ID, async () => { await writePack(); await owner.query("DELETE FROM mis_monthly_value"); })).toBe("HIS44");
    expect(await asOwner(SYSTEM_USER_ID, async () => { await writePack(); await owner.query("UPDATE mis_scorecard SET department_id = NULL"); })).toBe("HIS44");
    expect(await asOwner(SYSTEM_USER_ID, async () => { await writePack(); await owner.query("UPDATE mis_scorecard_value SET status = 'NO_DATA'"); })).toBe("HIS44");
    expect(await tryOn(app, SYSTEM_USER_ID, () => app.query("UPDATE mis_monthly_pack SET late = true"))).toBe("42501");
    expect(await tryOn(app, SYSTEM_USER_ID, () => app.query("DELETE FROM mis_scorecard"))).toBe("42501");
  });
});

describe("the release", () => {
  const releaseSql = "INSERT INTO mis_monthly_release (pack_id, released_at, early, reason, released_by_staff_id) VALUES ($1::uuid, now(), $2, $3, $4::uuid)";

  it("the job releases a LIVE pack once its time has come; the medical superintendent releases early with a reason", async () => {
    expect(
      await asOwner(SYSTEM_USER_ID, async () => {
        const { packId } = await writePack();
        await owner.query("INSERT INTO mis_monthly_release (pack_id, released_at, early) VALUES ($1::uuid, now() + interval '4 days', false)", [packId]);
      }),
    ).toBeNull();
    expect(
      await asOwner(SYSTEM_USER_ID, async () => {
        const { packId } = await writePack();
        await switchTo(ms.userId);
        await owner.query(releaseSql, [packId, true, "The window is not needed", ms.staffId]);
      }),
    ).toBeNull();
  });

  it("a SHADOW pack is never released", async () => {
    expect(
      await asOwner(SYSTEM_USER_ID, async () => {
        const { packId } = await writePack(null, { audience: "SHADOW" });
        await switchTo(ms.userId);
        await owner.query(releaseSql, [packId, true, "A good enough reason", ms.staffId]);
      }),
    ).toBe("HIS44");
  });

  it("one release per pack", async () => {
    expect(
      await asOwner(SYSTEM_USER_ID, async () => {
        const { packId } = await writePack();
        await switchTo(ms.userId);
        await owner.query(releaseSql, [packId, true, "A good enough reason", ms.staffId]);
        await owner.query(releaseSql, [packId, true, "A good enough reason", ms.staffId]);
      }),
    ).toBe("23505");
  });

  it("a person's release has a reason, and is by the signed-in person; only the job releases without a person", async () => {
    const run = (userId, args) =>
      asOwner(SYSTEM_USER_ID, async () => {
        const { packId } = await writePack();
        await switchTo(userId);
        await owner.query(releaseSql, [packId, ...args]);
      });
    expect(await run(ms.userId, [true, null, ms.staffId])).toBe("23514"); // no reason
    expect(await run(ms.userId, [true, "no", ms.staffId])).toBe("23514");
    expect(await run(other.userId, [true, "A good enough reason", ms.staffId])).toBe("HIS44"); // in the MS's name
    expect(await run(ms.userId, [true, null, null])).toBe("HIS44"); // no person, but not the job
    expect(await run(ms.userId, [false, null, null])).toBe("HIS44");
    expect(await run(SYSTEM_USER_ID, [true, null, null])).toBe("23514"); // the job never releases early: early is a person's act
  });

  it("early means before the release time, not early means after it", async () => {
    expect(
      await asOwner(SYSTEM_USER_ID, async () => {
        const { packId } = await writePack();
        await owner.query("INSERT INTO mis_monthly_release (pack_id, released_at, early) VALUES ($1::uuid, now(), false)", [packId]); // before the window ends, not marked early
      }),
    ).toBe("HIS44");
    expect(
      await asOwner(SYSTEM_USER_ID, async () => {
        const { packId } = await writePack();
        await switchTo(ms.userId);
        await owner.query("INSERT INTO mis_monthly_release (pack_id, released_at, early, reason, released_by_staff_id) VALUES ($1::uuid, now() + interval '4 days', true, 'A good enough reason', $2::uuid)", [packId, ms.staffId]);
      }),
    ).toBe("HIS44");
  });

  it("a release is never changed or deleted", async () => {
    expect(await asOwner(SYSTEM_USER_ID, async () => { const { packId } = await writePack(); await owner.query("INSERT INTO mis_monthly_release (pack_id, released_at, early) VALUES ($1::uuid, now() + interval '4 days', false)", [packId]); await owner.query("DELETE FROM mis_monthly_release"); })).toBe("HIS44");
    expect(await tryOn(app, ms.userId, () => app.query("UPDATE mis_monthly_release SET early = early"))).toBe("42501");
  });
});

describe("queries and answers", () => {
  const querySql = "INSERT INTO mis_scorecard_query (scorecard_id, text, raised_at, raised_by_staff_id) VALUES ($1::uuid, $2, now(), $3::uuid) RETURNING id::text AS id";

  it("the scorecard's own doctor raises a query before the release", async () => {
    expect(
      await asOwner(SYSTEM_USER_ID, async () => {
        const { scorecardId } = await writePack();
        await switchTo(doc.userId);
        await owner.query(querySql, [scorecardId, "Please check my OPD count", doc.staffId]);
      }),
    ).toBeNull();
  });

  it("only the scorecard's own doctor, and as themselves", async () => {
    expect(await asOwner(SYSTEM_USER_ID, async () => { const { scorecardId } = await writePack(); await switchTo(doc2.userId); await owner.query(querySql, [scorecardId, "Please check this", doc2.staffId]); })).toBe("HIS44");
    expect(await asOwner(SYSTEM_USER_ID, async () => { const { scorecardId } = await writePack(); await switchTo(doc2.userId); await owner.query(querySql, [scorecardId, "Please check this", doc.staffId]); })).toBe("HIS44"); // in the doctor's name
  });

  it("not on a SHADOW pack and not after the release", async () => {
    expect(await asOwner(SYSTEM_USER_ID, async () => { const { scorecardId } = await writePack(null, { audience: "SHADOW" }); await switchTo(doc.userId); await owner.query(querySql, [scorecardId, "Please check this", doc.staffId]); })).toBe("HIS44");
    expect(
      await asOwner(SYSTEM_USER_ID, async () => {
        const { packId, scorecardId } = await writePack();
        await owner.query("INSERT INTO mis_monthly_release (pack_id, released_at, early) VALUES ($1::uuid, now() + interval '4 days', false)", [packId]);
        await switchTo(doc.userId);
        await owner.query(querySql, [scorecardId, "Please check this", doc.staffId]);
      }),
    ).toBe("HIS44");
  });

  it("at most 3 queries per scorecard", async () => {
    expect(
      await asOwner(SYSTEM_USER_ID, async () => {
        const { scorecardId } = await writePack();
        await switchTo(doc.userId);
        for (let i = 1; i <= 3; i += 1) await owner.query(querySql, [scorecardId, `Query number ${i}`, doc.staffId]);
        await owner.query(querySql, [scorecardId, "Query number four", doc.staffId]);
      }),
    ).toBe("HIS44");
  });

  it("a query has 5 to 500 characters", async () => {
    expect(await asOwner(SYSTEM_USER_ID, async () => { const { scorecardId } = await writePack(); await switchTo(doc.userId); await owner.query(querySql, [scorecardId, "no", doc.staffId]); })).toBe("23514");
    expect(await asOwner(SYSTEM_USER_ID, async () => { const { scorecardId } = await writePack(); await switchTo(doc.userId); await owner.query(querySql, [scorecardId, "x".repeat(501), doc.staffId]); })).toBe("22001");
  });

  const answerSql = "INSERT INTO mis_scorecard_query_answer (query_id, text, answered_at, answered_by_staff_id) VALUES ($1::uuid, $2, now(), $3::uuid)";
  async function withQuery(fn) {
    const { scorecardId } = await writePack();
    await switchTo(doc.userId);
    const q = await owner.query(querySql, [scorecardId, "Please check my OPD count", doc.staffId]);
    await fn(q.rows[0].id);
  }

  it("the medical superintendent answers once; the doctor never answers their own query (HIS09)", async () => {
    expect(await asOwner(SYSTEM_USER_ID, () => withQuery(async (id) => { await switchTo(ms.userId); await owner.query(answerSql, [id, "The count is right", ms.staffId]); }))).toBeNull();
    expect(await asOwner(SYSTEM_USER_ID, () => withQuery(async (id) => { await owner.query(answerSql, [id, "I think I am right", doc.staffId]); }))).toBe("HIS09");
  });

  it("one answer per query, by the signed-in person", async () => {
    expect(await asOwner(SYSTEM_USER_ID, () => withQuery(async (id) => { await switchTo(ms.userId); await owner.query(answerSql, [id, "The count is right", ms.staffId]); await owner.query(answerSql, [id, "Another answer", ms.staffId]); }))).toBe("23505");
    expect(await asOwner(SYSTEM_USER_ID, () => withQuery(async (id) => { await switchTo(other.userId); await owner.query(answerSql, [id, "The count is right", ms.staffId]); }))).toBe("HIS44");
  });

  it("queries and answers are never changed or deleted", async () => {
    expect(await asOwner(SYSTEM_USER_ID, () => withQuery(async () => { await owner.query("UPDATE mis_scorecard_query SET text = 'Changed text here'"); }))).toBe("HIS44");
    expect(await asOwner(SYSTEM_USER_ID, () => withQuery(async () => { await owner.query("DELETE FROM mis_scorecard_query"); }))).toBe("HIS44");
    expect(await tryOn(app, doc.userId, () => app.query("UPDATE mis_scorecard_query_answer SET text = text"))).toBe("42501");
    expect(await tryOn(app, doc.userId, () => app.query("DELETE FROM mis_scorecard_query_answer"))).toBe("42501");
  });
});

describe("the monthly audience setting", () => {
  const settingSql = "INSERT INTO mis_monthly_setting (live_from_month, reason, set_at, set_by_staff_id) VALUES ($1, $2, $3::timestamptz, $4::uuid)";
  const thisMonth = () => new Date().toISOString().slice(0, 7);

  it("the medical superintendent sets this month or a later one, now, as themselves", async () => {
    expect(await asOwner(ms.userId, async () => owner.query(settingSql, [thisMonth(), "Start with the live pack", new Date(), ms.staffId]))).toBeNull();
    expect(await asOwner(ms.userId, async () => owner.query(settingSql, ["2999-01", "Start with the live pack", new Date(), ms.staffId]))).toBeNull();
  });

  it("not a month in the past unless the system user writes it (the demo seed)", async () => {
    expect(await asOwner(ms.userId, async () => owner.query(settingSql, ["2020-01", "Start with the live pack", new Date(), ms.staffId]))).toBe("HIS44");
    expect(await asOwner(SYSTEM_USER_ID, async () => owner.query(settingSql, ["2020-01", "Start with the live pack", new Date(), ms.staffId]))).toBeNull();
  });

  it("by the signed-in person, now, with a reason and a real month", async () => {
    expect(await asOwner(other.userId, async () => owner.query(settingSql, [thisMonth(), "Start with the live pack", new Date(), ms.staffId]))).toBe("HIS44");
    expect(await asOwner(ms.userId, async () => owner.query(settingSql, [thisMonth(), "Start with the live pack", new Date(Date.now() - 3_600_000), ms.staffId]))).toBe("HIS44");
    expect(await asOwner(ms.userId, async () => owner.query(settingSql, [thisMonth(), "no", new Date(), ms.staffId]))).toBe("23514");
    expect(await asOwner(ms.userId, async () => owner.query(settingSql, ["2026-13", "Start with the live pack", new Date(), ms.staffId]))).toBe("23514");
  });

  it("a setting is never changed or deleted", async () => {
    expect(await asOwner(SYSTEM_USER_ID, async () => { await owner.query(settingSql, [thisMonth(), "Start with the live pack", new Date(), ms.staffId]); await owner.query("UPDATE mis_monthly_setting SET reason = 'Another reason'"); })).toBe("HIS44");
    expect(await tryOn(app, ms.userId, () => app.query("DELETE FROM mis_monthly_setting"))).toBe("42501");
  });
});

describe("the digest's derived column and the report role", () => {
  it("a digest's derived figures are frozen with it", async () => {
    expect(await asOwner(SYSTEM_USER_ID, async () => { await owner.query("INSERT INTO mis_digest (date, built_at, audience, late, numbers, restatements, derived) VALUES ('2020-05-05', now(), 'SHADOW', false, '[]', '[]', '[]')"); await owner.query("UPDATE mis_digest SET derived = NULL"); })).toBe("HIS44");
  });

  it("the report role reads packs, hospital values and signed definitions, and nothing of the scorecards", async () => {
    // The report role's connection is not part of the test helpers: ask the catalogue what it may read.
    const { rows } = await owner.query(
      `SELECT table_name, has_table_privilege('his_report', 'public.' || table_name, 'SELECT') AS can_read FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name IN ('mis_monthly_pack', 'mis_monthly_value', 'mis_kpi_definition_version', 'mis_kpi_proposal', 'mis_monthly_setting', 'mis_monthly_release', 'mis_scorecard', 'mis_scorecard_value', 'mis_scorecard_department_value', 'mis_scorecard_query', 'mis_scorecard_query_answer')`,
    );
    const can = Object.fromEntries(rows.map((r) => [r.table_name, r.can_read]));
    expect(can).toMatchObject({ mis_monthly_pack: true, mis_monthly_value: true, mis_kpi_definition_version: true });
    for (const t of ["mis_kpi_proposal", "mis_monthly_setting", "mis_monthly_release", "mis_scorecard", "mis_scorecard_value", "mis_scorecard_department_value", "mis_scorecard_query", "mis_scorecard_query_answer"]) expect(can[t], t).toBe(false);
  });
});
