// The database's own guarantees for slice 15 (migrations patient_merge, patient_merge_console, patient_merge_console_session), tried directly in SQL as the
// app role (his_app): HIS22 refuses a change of status or merged_into_id, a repointed identifier or allergy, a merge row or a log row unless an approved
// merge (or reversal) request, decided by the current user in this very transaction, backs it; a MERGED record takes no new row and no edit; no chains, no
// self-merge, one unreversed merge per record; the log and the proposals are insert-only. An approval is simulated in SQL (a maker inserts the request,
// a checker approves it, all in one transaction) so each rule can be broken or kept on purpose; the route tests (patients/features/merge) do it for real.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPatient } from "#test/opd-fixtures.js";
import { createTestContext, ownerClient, ownerExec, testDb } from "#test/helpers.js";

let ctx;
let owner;
let app;
const maker = randomUUID();
const checker = randomUUID();
const ZERO_HASH = "0".repeat(64);

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
});
afterAll(async () => {
  await app.end();
  await owner.end();
  await ctx.close();
});

/** Runs `fn(q)` in one his_app transaction as `userId`; resolves to the SQLSTATE of the first failure (the commit's included) or null. q(sql, params, user) switches the acting user. */
async function attempt(fn, { commit = false } = {}) {
  let code = null;
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [maker]);
    const q = async (sql, params = [], user = null) => {
      if (user) await app.query("SELECT set_config('app.user_id', $1, true)", [user]);
      return (await app.query(sql, params)).rows;
    };
    await fn(q);
    await app.query(commit ? "COMMIT" : "ROLLBACK");
  } catch (e) {
    code = e.code ?? String(e);
    await app.query("ROLLBACK").catch(() => {});
  }
  return code;
}

const person = (over = {}) => createPatient(ctx.prisma, over);

/** In the transaction: a proposal and a request decided (APPROVED) by `checker` now. { proposal, request }. */
async function approvedMerge(q, { survivor, merged, reason = "Same person" }) {
  const [p] = await q(
    "INSERT INTO patient_merge_proposal (survivor_id, merged_id, survivor_version, merged_version, reason, acknowledged_warnings) VALUES ($1, $2, 0, 0, $3, '{}') RETURNING id::text AS id",
    [survivor, merged, reason],
    maker,
  );
  const [r] = await q("INSERT INTO approval_request (kind, subject_id, summary, payload_hash) VALUES ('patients.merge', $1, 'Merge', $2) RETURNING id::text AS id", [p.id, ZERO_HASH]);
  await q("UPDATE approval_request SET status = 'APPROVED' WHERE id = $1", [r.id], checker);
  return { proposal: p.id, request: r.id };
}

/** The whole merge as the apply does it (the merge row, the log, the pointer), as `checker`. Returns the merge id. */
async function applyMerge(q, { survivor, merged, request }) {
  const [m] = await q("INSERT INTO patient_merge (survivor_id, merged_id, reason, merge_request_id) VALUES ($1, $2, 'Same person', $3) RETURNING id::text AS id", [survivor, merged, request]);
  await q("INSERT INTO patient_merge_moved_row (merge_id, table_name, row_id, column_name, from_value, to_value) VALUES ($1, 'patient', $2, 'status', 'ACTIVE', 'MERGED')", [m.id, merged]);
  await q("INSERT INTO patient_merge_moved_row (merge_id, table_name, row_id, column_name, from_value, to_value) VALUES ($1, 'patient', $2, 'merged_into_id', NULL, $3)", [m.id, merged, survivor]);
  await q("UPDATE patient SET status = 'MERGED', merged_into_id = $1 WHERE id = $2", [survivor, merged]);
  return m.id;
}

/** A real, committed merge of `merged` into `survivor` (in one transaction as his_app). { mergeId, request }. */
async function committedMerge(survivor, merged) {
  let out;
  const code = await attempt(
    async (q) => {
      const { request } = await approvedMerge(q, { survivor, merged });
      out = { mergeId: await applyMerge(q, { survivor, merged, request }), request };
    },
    { commit: true },
  );
  expect(code).toBeNull();
  return out;
}

describe("HIS22: patient.status and merged_into_id", () => {
  it("cannot be changed with no request, a pending request, or another record's approved request", async () => {
    const [a, b, c] = [await person(), await person(), await person()];
    expect(await attempt((q) => q("UPDATE patient SET status = 'MERGED', merged_into_id = $1 WHERE id = $2", [a.id, b.id]))).toBe("HIS22");
    expect(
      await attempt(async (q) => {
        const [p] = await q("INSERT INTO patient_merge_proposal (survivor_id, merged_id, survivor_version, merged_version, reason, acknowledged_warnings) VALUES ($1, $2, 0, 0, 'Same person', '{}') RETURNING id::text AS id", [a.id, b.id]);
        await q("INSERT INTO approval_request (kind, subject_id, summary, payload_hash) VALUES ('patients.merge', $1, 'Merge', $2)", [p.id, ZERO_HASH]);
        await q("UPDATE patient SET status = 'MERGED', merged_into_id = $1 WHERE id = $2", [a.id, b.id], checker);
      }),
    ).toBe("HIS22");
    expect(
      await attempt(async (q) => {
        await approvedMerge(q, { survivor: a.id, merged: b.id });
        await q("UPDATE patient SET status = 'MERGED', merged_into_id = $1 WHERE id = $2", [a.id, c.id]); // the approval is about b, not c
      }),
    ).toBe("HIS22");
    expect(
      await attempt(async (q) => {
        await approvedMerge(q, { survivor: a.id, merged: b.id });
        await q("UPDATE patient SET status = 'MERGED', merged_into_id = $1 WHERE id = $2", [c.id, b.id]); // into another survivor than approved
      }),
    ).toBe("HIS22");
  });

  it("changes only inside the approved request's transaction, with its log rows, and nothing else of the record changes with it", async () => {
    const [a, b] = [await person(), await person()];
    const dirty = await attempt(async (q) => {
      await approvedMerge(q, { survivor: a.id, merged: b.id });
      await q("UPDATE patient SET status = 'MERGED', merged_into_id = $1, full_name = 'Changed Name' WHERE id = $2", [a.id, b.id]);
    });
    expect(dirty).toBe("HIS22");
    // The approval alone, with no merge row and no log row, fails at commit (the deferred log check).
    expect(
      await attempt(
        async (q) => {
          await approvedMerge(q, { survivor: a.id, merged: b.id });
          await q("UPDATE patient SET status = 'MERGED', merged_into_id = $1 WHERE id = $2", [a.id, b.id]);
        },
        { commit: true },
      ),
    ).toBe("HIS22");
    const { mergeId } = await committedMerge(a.id, b.id);
    const { rows } = await owner.query("SELECT status, merged_into_id FROM patient WHERE id = $1", [b.id]);
    expect(rows[0]).toEqual({ status: "MERGED", merged_into_id: a.id });
    expect(mergeId).toEqual(expect.any(String));
  });

  it("an approval of an earlier transaction backs nothing later (decided now, in this transaction)", async () => {
    const [a, b] = [await person(), await person()];
    const { mergeId } = await committedMerge(a.id, b.id);
    expect(await attempt((q) => q("UPDATE patient SET status = 'ACTIVE', merged_into_id = NULL WHERE id = $1", [b.id], checker))).toBe("HIS22");
    expect(await attempt((q) => q("UPDATE patient SET merged_into_id = $1 WHERE id = $2", [randomUUID(), b.id], checker))).not.toBeNull();
    expect(mergeId).toBeTruthy();
  });

  it("has no self-merge, no chain, no unknown survivor and no merge into a merged record", async () => {
    const [a, b, c, u] = [await person(), await person(), await person(), await person({ isUnknown: true, sex: "UNKNOWN", birthDateEstimated: true, fullName: "Unknown male, about 35" })];
    expect(await attempt((q) => q("UPDATE patient SET status = 'MERGED', merged_into_id = id WHERE id = $1", [a.id]))).toBe("HIS22"); // the guard runs before the CHECK
    await committedMerge(a.id, b.id);
    // c into b (b is MERGED): a chain.
    expect(
      await attempt(async (q) => {
        await approvedMerge(q, { survivor: b.id, merged: c.id });
        await q("UPDATE patient SET status = 'MERGED', merged_into_id = $1 WHERE id = $2", [b.id, c.id]);
      }),
    ).toBe("HIS22");
    // an unknown record cannot be the survivor
    expect(
      await attempt(async (q) => {
        await approvedMerge(q, { survivor: u.id, merged: c.id });
        await q("UPDATE patient SET status = 'MERGED', merged_into_id = $1 WHERE id = $2", [u.id, c.id]);
      }),
    ).toBe("HIS22");
    // a record that others were merged into cannot be merged until they point at the survivor first
    expect(
      await attempt(async (q) => {
        await approvedMerge(q, { survivor: c.id, merged: a.id });
        await q("UPDATE patient SET status = 'MERGED', merged_into_id = $1 WHERE id = $2", [c.id, a.id]);
      }),
    ).toBe("HIS22");
  });

  it("a MERGED record takes no edit (HIS22), and the app cannot reactivate it without an approved reversal", async () => {
    const [a, b] = [await person(), await person()];
    await committedMerge(a.id, b.id);
    expect(await attempt((q) => q("UPDATE patient SET full_name = 'Other Name' WHERE id = $1", [b.id]))).toBe("HIS22");
    expect(await attempt((q) => q("UPDATE patient SET mobile = '9876543210', version = version + 1 WHERE id = $1", [b.id]))).toBe("HIS22");
    expect(await attempt((q) => q("UPDATE patient SET status = 'ACTIVE', merged_into_id = NULL WHERE id = $1", [b.id]))).toBe("HIS22");
    // an ACTIVE record is edited as always
    expect(await attempt((q) => q("UPDATE patient SET mobile = '9876543210' WHERE id = $1", [a.id]), { commit: true })).toBeNull();
  });

  it("the owner at the console may still repair a record (no approval): the app role never can", async () => {
    const [a, b] = [await person(), await person()];
    await ownerExec("UPDATE patient SET status = 'MERGED', merged_into_id = $1 WHERE id = $2", [a.id, b.id]);
    const { rows } = await owner.query("SELECT status FROM patient WHERE id = $1", [b.id]);
    expect(rows[0].status).toBe("MERGED");
  });
});

describe("patient_merge and its log", () => {
  it("a merge row needs its approved request, for the same two records and reason, decided by the writer now", async () => {
    const [a, b, c] = [await person(), await person(), await person()];
    expect(await attempt((q) => q("INSERT INTO patient_merge (survivor_id, merged_id, reason, merge_request_id) VALUES ($1, $2, 'Same person', $3)", [a.id, b.id, randomUUID()]))).toBe("HIS22");
    expect(
      await attempt(async (q) => {
        const { request } = await approvedMerge(q, { survivor: a.id, merged: b.id });
        await q("INSERT INTO patient_merge (survivor_id, merged_id, reason, merge_request_id) VALUES ($1, $2, 'Same person', $3)", [a.id, c.id, request]);
      }),
    ).toBe("HIS22");
    expect(
      await attempt(async (q) => {
        const { request } = await approvedMerge(q, { survivor: a.id, merged: b.id });
        await q("INSERT INTO patient_merge (survivor_id, merged_id, reason, merge_request_id) VALUES ($1, $2, 'A different reason', $3)", [a.id, b.id, request]);
      }),
    ).toBe("HIS22");
    expect(
      await attempt(async (q) => {
        const { request } = await approvedMerge(q, { survivor: a.id, merged: b.id });
        await q("INSERT INTO patient_merge (survivor_id, merged_id, reason, merge_request_id) VALUES ($1, $2, 'Same person', $3)", [b.id, a.id, request]);
      }),
    ).toBe("HIS22");
    expect(await attempt((q) => q("INSERT INTO patient_merge (survivor_id, merged_id, reason, merge_request_id) VALUES ($1, $1, 'Same person', $2)", [a.id, randomUUID()]))).toBe("HIS22");
  });

  it("a log row is written only by the apply of its own merge", async () => {
    const [a, b] = [await person(), await person()];
    const { mergeId } = await committedMerge(a.id, b.id);
    expect(await attempt((q) => q("INSERT INTO patient_merge_moved_row (merge_id, table_name, row_id, column_name, from_value, to_value) VALUES ($1, 'patient', $2, 'status', 'ACTIVE', 'MERGED')", [mergeId, b.id]))).toBe("HIS22");
  });

  it("at most one unreversed merge per merged record", async () => {
    const [a, b, c] = [await person(), await person(), await person()];
    await committedMerge(a.id, b.id);
    // b is MERGED now, so merge it again (as the survivors differ) through a second approved request: the unique index refuses the second merge row.
    expect(
      await attempt(async (q) => {
        const { request } = await approvedMerge(q, { survivor: c.id, merged: b.id });
        await q("INSERT INTO patient_merge (survivor_id, merged_id, reason, merge_request_id) VALUES ($1, $2, 'Same person', $3)", [c.id, b.id, request]);
      }),
    ).toBe("23505");
  });

  it("the log and the proposals are insert-only; a merge's reversal columns only are updatable, once", async () => {
    const [a, b] = [await person(), await person()];
    const { mergeId } = await committedMerge(a.id, b.id);
    expect(await attempt((q) => q("UPDATE patient_merge_moved_row SET to_value = 'X' WHERE merge_id = $1", [mergeId]))).toBe("42501");
    expect(await attempt((q) => q("DELETE FROM patient_merge_moved_row WHERE merge_id = $1", [mergeId]))).toBe("42501");
    expect(await attempt((q) => q("UPDATE patient_merge_proposal SET reason = 'x' WHERE true"))).toBe("42501");
    expect(await attempt((q) => q("UPDATE patient_unmerge_proposal SET reason = 'x' WHERE true"))).toBe("42501");
    expect(await attempt((q) => q("UPDATE patient_merge SET reason = 'Another reason' WHERE id = $1", [mergeId]))).toBe("42501");
    expect(await attempt((q) => q("DELETE FROM patient_merge WHERE id = $1", [mergeId]))).toBe("42501");
    // Reversal columns without an approved reversal.
    expect(await attempt((q) => q("UPDATE patient_merge SET reversal_request_id = $2, reversal_reason = 'Wrong person', reversed_at = now(), version = version + 1 WHERE id = $1", [mergeId, randomUUID()]))).toBe("HIS22");
    // With the approved reversal: set once.
    const reverse = (q, request) => q("UPDATE patient_merge SET reversal_request_id = $2, reversal_reason = 'Wrong person', reversed_at = now(), version = version + 1 WHERE id = $1", [mergeId, request]);
    const approvedReversal = async (q) => {
      const [u] = await q("INSERT INTO patient_unmerge_proposal (merge_id, reason) VALUES ($1, 'Wrong person') RETURNING id::text AS id", [mergeId], maker);
      const [r] = await q("INSERT INTO approval_request (kind, subject_id, summary, payload_hash) VALUES ('patients.unmerge', $1, 'Reverse', $2) RETURNING id::text AS id", [u.id, ZERO_HASH]);
      await q("UPDATE approval_request SET status = 'APPROVED' WHERE id = $1", [r.id], checker);
      return r.id;
    };
    expect(await attempt(async (q) => reverse(q, await approvedReversal(q)), { commit: true })).toBeNull();
    expect(await attempt(async (q) => reverse(q, await approvedReversal(q)))).toBe("HIS22"); // reversed once
  });
});

describe("rows that follow the merge", () => {
  it("an identifier or an allergy changes record only inside an approved merge, with its log row", async () => {
    const [a, b] = [await person(), await person()];
    const mrn = `MRN/${randomUUID().slice(0, 6).toUpperCase()}`;
    await ownerExec("INSERT INTO patient_identifier (patient_id, kind, value) VALUES ($1, 'LEGACY_MRN', $2)", [b.id, mrn]);
    await ownerExec("INSERT INTO patient_allergy_state (patient_id, state) VALUES ($1, 'HAS_ALLERGIES')", [b.id]);
    await ownerExec("INSERT INTO patient_allergy (patient_id, substance, severity) VALUES ($1, 'Penicillin', 'MODERATE')", [b.id]);
    expect(await attempt((q) => q("UPDATE patient_identifier SET patient_id = $1 WHERE patient_id = $2", [a.id, b.id]))).toBe("HIS22");
    expect(await attempt((q) => q("UPDATE patient_allergy SET patient_id = $1 WHERE patient_id = $2", [a.id, b.id]))).toBe("HIS22");
    // Inside the approved merge but with no log row: refused when the transaction commits.
    expect(
      await attempt(
        async (q) => {
          await approvedMerge(q, { survivor: a.id, merged: b.id });
          await q("UPDATE patient_identifier SET patient_id = $1 WHERE patient_id = $2", [a.id, b.id]);
        },
        { commit: true },
      ),
    ).toBe("HIS22");
    // With the log row: the allergy and the state together (the survivor must say HAS_ALLERGIES at commit).
    expect(
      await attempt(
        async (q) => {
          const { request } = await approvedMerge(q, { survivor: a.id, merged: b.id });
          const [m] = await q("INSERT INTO patient_merge (survivor_id, merged_id, reason, merge_request_id) VALUES ($1, $2, 'Same person', $3) RETURNING id::text AS id", [a.id, b.id, request], checker);
          await q("INSERT INTO patient_merge_moved_row (merge_id, table_name, row_id, column_name, from_value, to_value) SELECT $1, 'patient_identifier', i.id, 'patient_id', i.patient_id::text, $2 FROM patient_identifier i WHERE i.patient_id = $3", [m.id, a.id, b.id]);
          await q("UPDATE patient_identifier SET patient_id = $1 WHERE patient_id = $2", [a.id, b.id]);
          await q("INSERT INTO patient_merge_moved_row (merge_id, table_name, row_id, column_name, from_value, to_value) SELECT $1, 'patient_allergy', i.id, 'patient_id', i.patient_id::text, $2 FROM patient_allergy i WHERE i.patient_id = $3", [m.id, a.id, b.id]);
          await q("UPDATE patient_allergy SET patient_id = $1 WHERE patient_id = $2", [a.id, b.id]);
          // no state row for the survivor: HAS_ALLERGIES is missing, so the deferred state check refuses the commit
        },
        { commit: true },
      ),
    ).toBe("HIS14");
  });

  it("a MERGED record takes no new identifier, allergy, allergy state or visit (HIS22)", async () => {
    const [a, b] = [await person(), await person()];
    await committedMerge(a.id, b.id);
    expect(await attempt((q) => q("INSERT INTO patient_identifier (patient_id, kind, value) VALUES ($1, 'LEGACY_MRN', $2)", [b.id, `NEW/${randomUUID().slice(0, 6).toUpperCase()}`]))).toBe("HIS22");
    expect(await attempt((q) => q("INSERT INTO patient_allergy (patient_id, substance, severity) VALUES ($1, 'Sulfa', 'MILD')", [b.id]))).toBe("HIS22");
    expect(await attempt((q) => q("INSERT INTO patient_allergy_state (patient_id, state) VALUES ($1, 'NONE_KNOWN')", [b.id]))).toBe("HIS22");
    // A new visit: the guard runs before the row's other checks.
    expect(await attempt((q) => q("INSERT INTO encounter (patient_id, status, type) VALUES ($1, 'WAITING', 'OPD')", [b.id]))).toBe("HIS22");
    // The ACTIVE survivor takes an identifier as before.
    expect(await attempt((q) => q("INSERT INTO patient_identifier (patient_id, kind, value) VALUES ($1, 'LEGACY_MRN', $2)", [a.id, `NEW/${randomUUID().slice(0, 6).toUpperCase()}`]))).toBeNull();
  });
});

describe("patient_family_ids", () => {
  it("is the survivor and every record merged into it, for either record's id; empty for an unknown id", async () => {
    const [a, b, c] = [await person(), await person(), await person()];
    await committedMerge(a.id, b.id);
    await committedMerge(a.id, c.id);
    const family = async (id) => {
      const { rows } = await owner.query("SELECT patient_family_ids($1)::text[] AS ids", [id]);
      return rows[0].ids.sort();
    };
    const want = [a.id, b.id, c.id].sort();
    expect(await family(a.id)).toEqual(want);
    expect(await family(b.id)).toEqual(want);
    expect(await family(c.id)).toEqual(want);
    expect(await family(randomUUID())).toEqual([]);
    const lone = await person();
    expect(await family(lone.id)).toEqual([lone.id]);
  });

  it("the app can call it; it is not public", async () => {
    const { rows } = await owner.query("SELECT has_function_privilege('his_app', 'patient_family_ids(uuid)', 'EXECUTE') AS app, has_function_privilege('public', 'patient_family_ids(uuid)', 'EXECUTE') AS pub");
    expect(rows[0]).toEqual({ app: true, pub: false });
  });
});

describe("review fixes: the log is tied to its own merge, and merges cannot chain", () => {
  it("one approved merge cannot log or move rows of other records", async () => {
    const [a, b, c, d] = [await person(), await person(), await person(), await person()];
    await ownerExec("INSERT INTO patient_identifier (patient_id, kind, value) VALUES ($1, 'LEGACY_MRN', $2), ($3, 'LEGACY_MRN', $4)", [b.id, `X/${randomUUID().slice(0, 6).toUpperCase()}`, c.id, `Y/${randomUUID().slice(0, 6).toUpperCase()}`]);
    const [mine] = (await owner.query("SELECT id::text AS id FROM patient_identifier WHERE patient_id = $1", [b.id])).rows;
    const [theirs] = (await owner.query("SELECT id::text AS id FROM patient_identifier WHERE patient_id = $1", [c.id])).rows;
    const log = (q, mergeId, row, from, to) =>
      q("INSERT INTO patient_merge_moved_row (merge_id, table_name, row_id, column_name, from_value, to_value) VALUES ($1, 'patient_identifier', $2, 'patient_id', $3, $4)", [mergeId, row, from, to]);
    const inMerge = (fn) =>
      attempt(async (q) => {
        const { request } = await approvedMerge(q, { survivor: a.id, merged: b.id });
        const [m] = await q("INSERT INTO patient_merge (survivor_id, merged_id, reason, merge_request_id) VALUES ($1, $2, 'Same person', $3) RETURNING id::text AS id", [a.id, b.id, request]);
        await fn(q, m.id);
      });
    // another record's identifier, sent to another record
    expect(await inMerge(async (q, id) => { await log(q, id, theirs.id, c.id, d.id); })).toBe("HIS22");
    // another record's identifier, logged with this merge's own records
    expect(await inMerge(async (q, id) => { await log(q, id, theirs.id, b.id, a.id); })).toBe("HIS22");
    // this merge's own identifier, sent to a third record
    expect(await inMerge(async (q, id) => { await log(q, id, mine.id, b.id, d.id); })).toBe("HIS22");
    // a patient row that is neither the merged record nor merged into it
    expect(await inMerge(async (q, id) => { await q("INSERT INTO patient_merge_moved_row (merge_id, table_name, row_id, column_name, from_value, to_value) VALUES ($1, 'patient', $2, 'merged_into_id', $3, $4)", [id, c.id, b.id, a.id]); })).toBe("HIS22");
    // its own identifier, to its survivor, is fine
    expect(await inMerge(async (q, id) => { await log(q, id, mine.id, b.id, a.id); })).toBeNull();
  });

  it("two concurrent approved merges (B into A, A into D) cannot both commit: the second waits and is refused", async () => {
    const [a, b, d] = [await person(), await person(), await person()];
    const second = new pg.Client({ connectionString: testDb().appUrl });
    await second.connect();
    const two = (user) => async (sql, params = []) => {
      if (user) await second.query("SELECT set_config('app.user_id', $1, true)", [user]);
      return (await second.query(sql, params)).rows;
    };
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.user_id', $1, true)", [maker]);
      const q1 = async (sql, params = [], user = null) => {
        if (user) await app.query("SELECT set_config('app.user_id', $1, true)", [user]);
        return (await app.query(sql, params)).rows;
      };
      const first = await approvedMerge(q1, { survivor: a.id, merged: b.id });
      await applyMerge(q1, { survivor: a.id, merged: b.id, request: first.request }); // B -> A, not committed

      await second.query("BEGIN");
      const q2 = async (sql, params = [], user = null) => two(user)(sql, params);
      await two(maker)("SELECT 1");
      const next = await approvedMerge(q2, { survivor: d.id, merged: a.id });
      const racing = applyMerge(q2, { survivor: d.id, merged: a.id, request: next.request }).then(
        () => null,
        (e) => e.code ?? String(e),
      );
      await new Promise((r) => setTimeout(r, 300)); // it is waiting on the row the first transaction holds
      await app.query("COMMIT");
      expect(await racing).toBe("HIS22");
    } finally {
      await app.query("ROLLBACK").catch(() => {});
      await second.query("ROLLBACK").catch(() => {});
      await second.end();
    }
    expect((await owner.query("SELECT status::text FROM patient WHERE id = $1", [a.id])).rows[0].status).toBe("ACTIVE");
  });
});
