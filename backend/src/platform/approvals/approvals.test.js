// The approvals engine through HTTP, with the test-only probe kind
// (probe.department_retire: approve permission platform.users.manage, read
// permission platform.users.read, lock probe.approvals).
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  asSystem,
  Browser,
  createDepartment,
  createProbeApprovals,
  createTestContext,
  createUnit,
  defaultModules,
  loginAs,
  ownerClient,
  PROBE_APPROVAL_KIND,
  probeDecided,
  PROBE_APPROVAL_LOCK,
  PROBE_FAIL_HEADER,
  probeModule,
} from "#test/helpers.js";
import { withTx } from "../db/tx.js";
import { canonicalJson } from "../idempotency/index.js";
import { MINE_PAGE } from "./approvals.engine.js";

const URL = "/api/v1/approvals";
const PROPOSE = "/api/v1/probe-approvals";
const UNITS_ONLY = "You hold this permission only for some units; this needs it hospital-wide";

let ctx;
let owner;
let probe;
let maker; // it_admin: may both propose and approve (others' requests)
let approver; // it_admin
let approver2; // it_admin
let reader; // hr_manager: platform.users.read, not manage
let outsider; // front_office: neither
let unitAdmin; // it_admin granted for one unit only

beforeAll(async () => {
  probe = createProbeApprovals();
  ctx = await createTestContext({ modules: [probeModule, ...probe.modules] });
  owner = await ownerClient();
  const unit = await createUnit(ctx.prisma);
  [maker, approver, approver2, reader, outsider, unitAdmin] = await Promise.all([
    loginAs(ctx, { roles: ["it_admin"] }),
    loginAs(ctx, { roles: ["it_admin"] }),
    loginAs(ctx, { roles: ["it_admin"] }),
    loginAs(ctx, { roles: ["hr_manager"] }),
    loginAs(ctx, { roles: ["front_office"] }),
    loginAs(ctx, { roles: ["it_admin"], unitId: unit.id }),
  ]);
});

afterAll(async () => {
  await owner.end();
  await ctx.close();
});

/** A new department and a PENDING request (by `who`) to retire it. */
async function propose(who = maker) {
  const department = await createDepartment(ctx.prisma);
  const res = await who.browser.post(PROPOSE, { departmentId: department.id });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { department, id: res.body.id, payloadHash: res.body.payloadHash };
}

const approve = (who, id, body) => who.browser.post(`${URL}/${id}/approve`, body);
const requestRow = async (id) =>
  (
    await owner.query(
      `SELECT status::text AS status, created_by_id::text AS created_by, decided_by_id::text AS decided_by, decided_at, decision_note
         FROM approval_request WHERE id = $1`,
      [id],
    )
  ).rows[0];
const isActive = async (departmentId) => (await owner.query("SELECT active FROM department WHERE id = $1", [departmentId])).rows[0].active;

describe("asking for a decision", () => {
  it("stores a PENDING request with the requester stamped, hashing { kind, subjectId, payload }", async () => {
    const { department, id, payloadHash } = await propose();
    expect(await requestRow(id)).toEqual({ status: "PENDING", created_by: maker.user.id, decided_by: null, decided_at: null, decision_note: null });
    const payload = { code: department.code, name: `Retire ${department.code}`, active: true };
    const expected = createHash("sha256").update(canonicalJson({ kind: PROBE_APPROVAL_KIND, subjectId: department.id, payload }), "utf8").digest("hex");
    expect(payloadHash).toBe(expected);
    const { rows } = await owner.query("SELECT kind, subject_id::text AS subject, payload_hash, summary FROM approval_request WHERE id = $1", [id]);
    expect(rows[0]).toEqual({ kind: PROBE_APPROVAL_KIND, subject: department.id, payload_hash: expected, summary: "Retire a department" });
  });

  it("refuses a summary the rules forbid, before anything is written", async () => {
    const department = await createDepartment(ctx.prisma);
    for (const summary of ["x".repeat(201), "Call 9876543210", "Line\nbreak"]) {
      await expect(
        withTx(ctx.prisma, { userId: maker.user.id }, (tx) => probe.approvals.requestApproval(tx, { kind: PROBE_APPROVAL_KIND, subjectId: department.id, summary })),
      ).rejects.toThrow(TypeError);
    }
    const { rows } = await owner.query("SELECT count(*)::int AS n FROM approval_request WHERE subject_id = $1", [department.id]);
    expect(rows[0].n).toBe(0);
  });

  it("refuses a subject the kind cannot find", async () => {
    await expect(
      withTx(ctx.prisma, { userId: maker.user.id }, (tx) =>
        probe.approvals.requestApproval(tx, { kind: PROBE_APPROVAL_KIND, subjectId: randomUUID(), summary: "Retire a department" }),
      ),
    ).rejects.toThrow(/no such department/);
  });
});

describe("the inbox", () => {
  it("lists pending requests for an approver, oldest first; never the requester's own; never without the permission hospital-wide", async () => {
    const first = await propose();
    const second = await propose();

    const res = await approver.browser.get(`${URL}/inbox`);
    expect(res.status).toBe(200);
    const ids = res.body.data.map((r) => r.id);
    expect(ids).toContain(first.id);
    expect(ids.indexOf(first.id)).toBeLessThan(ids.indexOf(second.id));
    const times = res.body.data.map((r) => new Date(r.requestedAt).getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(res.body.total).toBeGreaterThanOrEqual(2);
    expect(res.body.data.find((r) => r.id === first.id)).toEqual({
      id: first.id,
      kind: PROBE_APPROVAL_KIND,
      title: "Retire a department",
      summary: "Retire a department",
      status: "PENDING",
      requestedAt: expect.any(String),
      requestedBy: { id: maker.user.id, displayName: `Test ${maker.user.username}` },
      decidedAt: null,
      decidedBy: null,
      decisionNote: null,
      mine: false,
      canDecide: true,
      blockedBy: null,
    });

    // The maker holds both permissions: their own requests are not in their inbox.
    const own = await maker.browser.get(`${URL}/inbox`);
    expect(own.status).toBe(200);
    expect(own.body.data.map((r) => r.id)).not.toContain(first.id);
    expect(own.body.data.every((r) => r.requestedBy.id !== maker.user.id)).toBe(true);

    for (const who of [reader, outsider, unitAdmin]) {
      const r = await who.browser.get(`${URL}/inbox`);
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ data: [], total: 0 });
    }
  });

  it("shows what the kind's annotate says (a department already retired)", async () => {
    const { department, id } = await propose();
    await asSystem(ctx.prisma, (tx) => tx.department.update({ where: { id: department.id }, data: { active: false } }));
    const inbox = await approver.browser.get(`${URL}/inbox`);
    expect(inbox.body.data.find((r) => r.id === id).blockedBy).toBe("already_retired");
    const detail = await approver.browser.get(`${URL}/${id}`);
    expect(detail.body.request.blockedBy).toBe("already_retired");
  });

  it("needs a session", async () => {
    const res = await new Browser(ctx.app).get(`${URL}/inbox`);
    expect(res.status).toBe(401);
  });
});

describe("approving", () => {
  it("runs the kind's apply in the same step and records the decision (who, when, the note), audited", async () => {
    const { department, id, payloadHash } = await propose();
    const detail = await approver.browser.get(`${URL}/${id}`);
    expect(detail.body.request.payloadHash).toBe(payloadHash);

    const res = await approve(approver, id, { expectedPayloadHash: detail.body.request.payloadHash, note: "Checked with HR" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.result).toEqual({ retired: 1 });
    expect(res.body.request).toMatchObject({
      id,
      status: "APPROVED",
      decidedBy: { id: approver.user.id, displayName: `Test ${approver.user.username}` },
      decisionNote: "Checked with HR",
      mine: false,
      canDecide: false,
    });
    expect(Date.now() - new Date(res.body.request.decidedAt).getTime()).toBeLessThan(60_000);
    expect(await isActive(department.id)).toBe(false);
    const row = await requestRow(id);
    expect(row).toMatchObject({ status: "APPROVED", decided_by: approver.user.id, decision_note: "Checked with HR" });

    const audit = await owner.query(
      `SELECT action, user_id::text AS user_id, changed_fields FROM audit_event
        WHERE table_name = 'approval_request' AND row_id = $1 ORDER BY occurred_at`,
      [id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(["INSERT", "UPDATE"]);
    expect(audit.rows[1]).toEqual({ action: "UPDATE", user_id: approver.user.id, changed_fields: ["decided_at", "decided_by_id", "decision_note", "status"] });
  });

  it("an apply that fails after its write rolls the approval back with it (X-Probe-Fail)", async () => {
    const { department, id, payloadHash } = await propose();
    const res = await approver.browser.post(`${URL}/${id}/approve`, { expectedPayloadHash: payloadHash }, { [PROBE_FAIL_HEADER]: "1" });
    expect(res.status).toBe(500);
    expect(res.body.code).toBe("internal");
    expect(await requestRow(id)).toMatchObject({ status: "PENDING", decided_by: null, decided_at: null });
    expect(await isActive(department.id)).toBe(true);
    // Without the failure, the same approval goes through.
    expect((await approve(approver, id, { expectedPayloadHash: payloadHash })).status).toBe(200);
    expect(await isActive(department.id)).toBe(false);
  });

  it("is refused to the requester (403 approval_own_request), and so is rejecting", async () => {
    const { id, payloadHash } = await propose();
    const own = await approve(maker, id, { expectedPayloadHash: payloadHash });
    expect(own.status).toBe(403);
    expect(own.body.code).toBe("approval_own_request");
    const ownReject = await maker.browser.post(`${URL}/${id}/reject`, { note: "My own mistake" });
    expect(ownReject.status).toBe(403);
    expect(ownReject.body.code).toBe("approval_own_request");
    expect((await requestRow(id)).status).toBe("PENDING");
  });

  it("needs the kind's approve permission, hospital-wide", async () => {
    const { department, id, payloadHash } = await propose();
    for (const who of [reader, outsider]) {
      const res = await approve(who, id, { expectedPayloadHash: payloadHash });
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ code: "forbidden", title: "You do not have permission for this" });
      const rej = await who.browser.post(`${URL}/${id}/reject`, { note: "Not needed" });
      expect(rej.status).toBe(403);
    }
    const unitOnly = await approve(unitAdmin, id, { expectedPayloadHash: payloadHash });
    expect(unitOnly.status).toBe(403);
    expect(unitOnly.body).toMatchObject({ code: "forbidden", title: UNITS_ONLY });
    expect((await requestRow(id)).status).toBe("PENDING");
    expect(await isActive(department.id)).toBe(true);
  });

  it("refuses a payload hash other than the stored one (409 approval_payload_changed)", async () => {
    const { department, id } = await propose();
    const res = await approve(approver, id, { expectedPayloadHash: "0".repeat(64) });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("approval_payload_changed");
    expect((await requestRow(id)).status).toBe("PENDING");
    expect(await isActive(department.id)).toBe(true);
  });

  it("a subject changed after submission is an integrity failure (500), and nothing is decided", async () => {
    const { department, id, payloadHash } = await propose();
    await asSystem(ctx.prisma, (tx) => tx.department.update({ where: { id: department.id }, data: { name: "Renamed meanwhile" } }));
    const res = await approve(approver, id, { expectedPayloadHash: payloadHash });
    expect(res.status).toBe(500);
    expect(res.body.code).toBe("internal");
    expect((await requestRow(id)).status).toBe("PENDING");
    expect(await isActive(department.id)).toBe(true);
  });

  it("waits for the kind's lock at most lock_timeout, then 503 try_again", async () => {
    const { id, payloadHash } = await propose();
    await owner.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [PROBE_APPROVAL_LOCK]);
    try {
      const res = await approve(approver, id, { expectedPayloadHash: payloadHash });
      expect(res.status).toBe(503);
      expect(res.body.code).toBe("try_again");
    } finally {
      await owner.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [PROBE_APPROVAL_LOCK]);
    }
    expect((await requestRow(id)).status).toBe("PENDING");
    expect((await approve(approver, id, { expectedPayloadHash: payloadHash })).status).toBe(200);
  });

  it("validates the body", async () => {
    const { id } = await propose();
    for (const body of [{}, { expectedPayloadHash: "ABC" }, { expectedPayloadHash: "a".repeat(64), note: "no" }, { expectedPayloadHash: "a".repeat(64), extra: 1 }]) {
      const res = await approve(approver, id, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(res.body.code).toBe("validation_failed");
    }
  });
});

describe("rejecting and withdrawing", () => {
  it("a rejection needs a note, records it, and never applies", async () => {
    const { department, id } = await propose();
    const bare = await approver.browser.post(`${URL}/${id}/reject`, {});
    expect(bare.status).toBe(422);
    expect(bare.body.errors).toEqual([{ field: "note", message: "Say why, so the requester can correct it" }]);
    const res = await approver.browser.post(`${URL}/${id}/reject`, { note: "Wrong department" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ request: expect.objectContaining({ id, status: "REJECTED", decisionNote: "Wrong department", decidedBy: expect.objectContaining({ id: approver.user.id }) }) });
    expect(await isActive(department.id)).toBe(true);
  });

  it("the kind's onDecided runs for a rejection and a withdrawal (in the deciding transaction), never for an approval", async () => {
    probeDecided.length = 0;
    const a = await propose();
    expect((await approver.browser.post(`${URL}/${a.id}/reject`, { note: "Wrong department" })).status).toBe(200);
    const b = await propose();
    expect((await maker.browser.post(`${URL}/${b.id}/withdraw`, {})).status).toBe(200);
    const c = await propose();
    expect((await approve(approver, c.id, { expectedPayloadHash: c.payloadHash })).status).toBe(200);
    expect(probeDecided).toEqual([
      { subjectId: a.department.id, action: "reject", actorId: approver.user.id },
      { subjectId: b.department.id, action: "withdraw", actorId: maker.user.id },
    ]);
  });

  it("only the requester withdraws", async () => {
    const { department, id } = await propose();
    for (const who of [approver, reader, outsider]) {
      const res = await who.browser.post(`${URL}/${id}/withdraw`, {});
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("forbidden");
    }
    const res = await maker.browser.post(`${URL}/${id}/withdraw`, { note: "Raised by mistake" });
    expect(res.status).toBe(200);
    expect(res.body.request).toMatchObject({ id, status: "WITHDRAWN", decidedBy: { id: maker.user.id }, decisionNote: "Raised by mistake", mine: true });
    expect(await isActive(department.id)).toBe(true);
  });

  it("a second decision is 409 approval_already_decided, saying who decided", async () => {
    const { id, payloadHash } = await propose();
    expect((await approve(approver, id, { expectedPayloadHash: payloadHash })).status).toBe(200);

    const again = await approve(approver, id, { expectedPayloadHash: payloadHash });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "approval_already_decided", status: "APPROVED", decidedByYou: true });
    expect(new Date(again.body.decidedAt).getTime()).toBeGreaterThan(0);

    const other = await approver2.browser.post(`${URL}/${id}/reject`, { note: "Too late" });
    expect(other.status).toBe(409);
    expect(other.body).toMatchObject({ code: "approval_already_decided", status: "APPROVED", decidedByYou: false });

    const withdraw = await maker.browser.post(`${URL}/${id}/withdraw`, {});
    expect(withdraw.status).toBe(409);
    expect(withdraw.body).toMatchObject({ code: "approval_already_decided", status: "APPROVED", decidedByYou: false });
  });
});

describe("GET /approvals/:id", () => {
  it("the requester, a reader and an approver may open it; others may not; an unknown id is 404", async () => {
    const { department, id, payloadHash } = await propose();
    const mine = await maker.browser.get(`${URL}/${id}`);
    expect(mine.status).toBe(200);
    expect(mine.body.request).toMatchObject({
      id,
      status: "PENDING",
      mine: true,
      canDecide: false,
      payloadHash,
      detail: { department: { code: department.code, name: `Retire ${department.code}`, active: true } },
    });
    const read = await reader.browser.get(`${URL}/${id}`);
    expect(read.status).toBe(200);
    expect(read.body.request).toMatchObject({ mine: false, canDecide: false });
    const appr = await approver.browser.get(`${URL}/${id}`);
    expect(appr.status).toBe(200);
    expect(appr.body.request.canDecide).toBe(true);

    for (const who of [outsider, unitAdmin]) expect((await who.browser.get(`${URL}/${id}`)).status).toBe(403);
    const unknown = await approver.browser.get(`${URL}/${randomUUID()}`);
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe("not_found");
    expect((await approver.browser.get(`${URL}/not-a-uuid`)).status).toBe(422);
    expect((await approve(approver, randomUUID(), { expectedPayloadHash: payloadHash })).status).toBe(404);
  });

  it("a request of a kind this app does not register is 404, and in no list", async () => {
    const id = randomUUID();
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [maker.user.id]);
    await owner.query("INSERT INTO approval_request (id, kind, subject_id, summary, payload_hash) VALUES ($1, 'other.unregistered', $2, 'Other', $3)", [
      id,
      randomUUID(),
      "e".repeat(64),
    ]);
    await owner.query("COMMIT");
    expect((await approver.browser.get(`${URL}/${id}`)).status).toBe(404);
    expect((await maker.browser.get(`${URL}/${id}`)).status).toBe(404);
    expect((await approve(approver, id, { expectedPayloadHash: "e".repeat(64) })).status).toBe(404);
    expect((await maker.browser.post(`${URL}/${id}/withdraw`, {})).status).toBe(404);
    expect((await approver.browser.get(`${URL}/inbox`)).body.data.map((r) => r.id)).not.toContain(id);
    expect((await maker.browser.get(`${URL}/mine`)).body.data.map((r) => r.id)).not.toContain(id);
  });
});

describe("my requests", () => {
  it("lists one's own requests, pending or decided, newest first, by pages", async () => {
    const me = await loginAs(ctx, { roles: ["front_office"] }); // anyone signed in may ask
    const departments = await Promise.all(Array.from({ length: MINE_PAGE + 1 }, () => createDepartment(ctx.prisma)));
    const ids = [];
    for (const d of departments) {
      const { id } = await withTx(ctx.prisma, { userId: me.user.id }, (tx) =>
        probe.approvals.requestApproval(tx, { kind: PROBE_APPROVAL_KIND, subjectId: d.id, summary: "Retire a department" }),
      );
      ids.push(id);
    }
    try {
      const first = await me.browser.get(`${URL}/mine`);
      expect(first.status).toBe(200);
      expect(first.body.data).toHaveLength(MINE_PAGE);
      expect(first.body.data.every((r) => r.mine && r.status === "PENDING" && !r.canDecide)).toBe(true);
      expect(first.body.data[0].id).toBe(ids.at(-1)); // newest first
      expect(first.body.nextCursor).toEqual(expect.any(String));
      const second = await me.browser.get(`${URL}/mine?cursor=${encodeURIComponent(first.body.nextCursor)}`);
      expect(second.status).toBe(200);
      expect(second.body.nextCursor).toBeNull();
      const seen = [...first.body.data, ...second.body.data].map((r) => r.id);
      expect(seen).toHaveLength(MINE_PAGE + 1);
      expect([...seen].sort()).toEqual([...ids].sort());

      expect((await me.browser.get(`${URL}/mine?status=DECIDED`)).body).toEqual({ data: [], nextCursor: null });
      expect((await me.browser.post(`${URL}/${ids[0]}/withdraw`, {})).status).toBe(200);
      const decided = await me.browser.get(`${URL}/mine?status=DECIDED`);
      expect(decided.body.data.map((r) => [r.id, r.status])).toEqual([[ids[0], "WITHDRAWN"]]);

      for (const bad of ["status=ALL", "cursor=garbage", `cursor=${"x".repeat(101)}`]) {
        const res = await me.browser.get(`${URL}/mine?${bad}`);
        expect(res.status, bad).toBe(422);
      }
    } finally {
      // Out of everyone's inbox again: the requester withdraws the rest.
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [me.user.id]);
      await owner.query("UPDATE approval_request SET status = 'WITHDRAWN' WHERE created_by_id = $1 AND status = 'PENDING'", [me.user.id]);
      await owner.query("COMMIT");
    }
  });
});

describe("the default modules", () => {
  it("mount /approvals last, with a fresh registry each time", async () => {
    const mods = defaultModules(); // createModules(), as the server mounts them
    expect(mods.at(-1).path).toBe("/approvals");
    expect(defaultModules().at(-1)).not.toBe(mods.at(-1));
  });

  it("a default app's inbox does not show the probe kind, which is unknown there", async () => {
    const { id } = await propose();
    const plain = await createTestContext();
    try {
      const who = await loginAs(plain, { roles: ["it_admin"] });
      // Only this test's request is asserted: other files on this worker leave their own rows.
      const inbox = await who.browser.get(`${URL}/inbox`);
      expect(inbox.status).toBe(200);
      expect(inbox.body.data.map((r) => r.id)).not.toContain(id);
      expect((await who.browser.get(`${URL}/${id}`)).status).toBe(404);
    } finally {
      await plain.close();
    }
  });
});
