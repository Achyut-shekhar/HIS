// What the three masters demo seeds share (slice 13, M9): proposing a change as the person the workflow names, through the real
// propose flow, and deciding it as the approver through the engine's decide(), on a private approvals engine holding the one kind.
// Only demo-seed callers use this (his_dev, behind assertDemoDatabase); nothing here is a route.
//
// A case is { key, note, build(), decision: "approve" | "reject" | "wait", rejectNote? }. `note` is the request's own note, unique among
// the seed's cases: a case whose note is already stored (the same kind) is kept, so a second run adds nothing. `build()` returns the
// contract's parsed request body ({ note, change }) from the masters as they are when the case runs (a RANGE_SET carries the current
// version), and is not called for a kept case. A case that is refused (a rule, a version) throws: the seed's data must pass the real rules.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth, createApprovals } from "../approvals/index.js";
import { loadGrantsInEffect } from "../auth/auth.repo.js";
import { buildPermissions } from "../authz/permissions.js";
import { fingerprint } from "../idempotency/index.js";
import { proposeMasterChange } from "./master-change.js";

/** The engine's actor for a demo login: the codes it truly holds hospital-wide, and a login that has just confirmed itself. */
async function actorOf(prisma, username, codes, at) {
  const user = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
  if (!user) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
  const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: user.id, staffId: user.staffId }, at));
  const missing = codes.filter((c) => permissions.get(c)?.all !== true);
  if (missing.length > 0) throw new Error(`The demo login ${username} does not hold ${missing.join(", ")} hospital-wide: run the platform seed first`);
  return { userId: user.id, actor: actorFromAuth({ userId: user.id, sessionId: null, permissions, reauthAt: at, authenticatedAt: at }) };
}

/**
 * Runs the cases in order (each is decided before the next is proposed, so a later case sees the earlier one's effect).
 * `kindDef` is the kind's registration; `prepare` its propose check. Returns [{ key, outcome: "created" | "kept", status }].
 */
export async function seedMasterCases({ prisma, kindDef, scope, prepare, maker, approver, cases, now = () => new Date() }) {
  const at = now();
  const today = hospitalDate(at);
  const approvals = createApprovals();
  approvals.registerKind(kindDef);
  const makerLogin = await actorOf(prisma, maker.username, maker.codes, at);
  const out = [];
  for (const c of cases) {
    const [stored] = await prisma.$queryRaw`
      SELECT r.status::text AS status FROM master_change m JOIN approval_request r ON r.subject_id = m.id AND r.kind = m.kind
       WHERE m.kind = ${kindDef.kind} AND m.payload->>'note' = ${c.note} LIMIT 1`;
    if (stored) {
      out.push({ key: c.key, outcome: "kept", status: stored.status });
      continue;
    }
    const body = await c.build();
    if (body.note !== c.note) throw new Error(`The demo case ${c.key} must carry its own note`);
    const proposed = await proposeMasterChange({
      prisma,
      ctx: { userId: makerLogin.userId, sessionId: null, requestId: null },
      idem: { key: randomUUID(), scope, requestHash: fingerprint(scope, body) },
      approvals,
      kind: kindDef.kind,
      lockName: kindDef.lockName,
      body,
      today,
      prepare,
    });
    let status = "PENDING";
    if (c.decision !== "wait") {
      const approverLogin = await actorOf(prisma, approver.username, approver.codes, at);
      const [row] = await prisma.$queryRaw`SELECT payload_hash AS "payloadHash" FROM approval_request WHERE id = ${proposed.requestId}::uuid`;
      const decided = await approvals.decide({
        prisma,
        actor: approverLogin.actor,
        id: proposed.requestId,
        action: c.decision === "approve" ? "approve" : "reject",
        note: c.decision === "reject" ? c.rejectNote : null,
        expectedPayloadHash: row.payloadHash,
        now: at,
      });
      status = decided.request.status;
    }
    out.push({ key: c.key, outcome: "created", status });
  }
  return out;
}
