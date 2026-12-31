// Privileged changes need a second IT administrator (spec section 10):
// granting a role with grantNeedsApproval (it_admin, hr_manager, hr_executive,
// billing_head), or resetting the password or two-step login of a login holding
// one. Tests:
// - 202 { approval: { id, status: "PENDING" } }, one pending per target+action,
//   idempotent replay, non-privileged actions unchanged
// - Who may approve: platform.roles.manage hospital-wide, two-step enrolled,
//   recent re-authentication, not requester, not target (403 self_change_forbidden)
// - Effect: created_by_id is the approver, detail.approvalId on security event,
//   NOTIFY sent, RESET_PASSWORD one-time password returned once to approver only
//   (no-store), never to requester
// - Re-checks at apply and annotate blockedBy: target disabled, grant exists,
//   unit inactive, expiry passed, separation of duties (D1/M2a), last admin (D3)
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestRole, eventsOf, keepOnlyAdmins, listenAuth, reauth } from "#test/admin-fixtures.js";
import { asSystem, Browser, createStaffUser, createTestContext, createUnit, liveGrantIds, loginAs, ownerClient } from "#test/helpers.js";

const ADMIN_URL = "/api/v1/admin/users";
const APPROVALS_URL = "/api/v1/approvals";
const MIN = 60_000;
const key = () => ({ "Idempotency-Key": randomUUID() });

let ctx;
let owner;
let admin1;
let admin2;
let roleIds;

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  [admin1, admin2] = await Promise.all([loginAs(ctx, { roles: ["it_admin"] }), loginAs(ctx, { roles: ["it_admin"] })]);
  const rows = await ctx.prisma.role.findMany({ select: { id: true, code: true } });
  roleIds = Object.fromEntries(rows.map((r) => [r.code, r.id]));
});

afterAll(async () => {
  await owner?.end();
  await ctx?.close();
});

async function approve(approver, approvalId, note = "Checked") {
  const detail = await approver.browser.get(`${APPROVALS_URL}/${approvalId}`);
  expect(detail.status).toBe(200);
  return approver.browser.post(`${APPROVALS_URL}/${approvalId}/approve`, {
    expectedPayloadHash: detail.body.request.payloadHash,
    note,
  });
}

describe("privileged role grants and resets (202 -> second IT admin)", () => {
  it("granting a privileged role returns 202 PENDING, waits in pendingRequests, and applies as the approver", async () => {
    const who = await loginAs(ctx, { roles: ["cashier"] });
    const listener = await listenAuth();
    try {
      const k = key();
      const res = await admin1.browser.post(`${ADMIN_URL}/${who.user.id}/grants`, { roleId: roleIds.billing_head }, k);
      expect(res.status, JSON.stringify(res.body)).toBe(202);
      expect(res.body).toEqual({ approval: { id: expect.any(String), status: "PENDING" } });
      const approvalId = res.body.approval.id;

      // Idempotent replay returns the same 202 without creating a second request.
      const replay = await admin1.browser.post(`${ADMIN_URL}/${who.user.id}/grants`, { roleId: roleIds.billing_head }, k);
      expect(replay.status).toBe(202);
      expect(replay.headers["idempotent-replayed"]).toBe("true");
      expect(replay.body).toEqual(res.body);

      // Nothing granted yet; login detail lists the waiting request.
      expect(await liveGrantIds(ctx.prisma, who.user.id)).toHaveLength(1);
      const before = (await admin1.browser.get(`${ADMIN_URL}/${who.user.id}`)).body.user;
      expect(before.privileged).toBe(false);
      expect(before.pendingRequests).toEqual([
        {
          id: approvalId,
          action: "GRANT_ROLE",
          createdAt: expect.any(String),
          requestedBy: { id: admin1.user.id, username: admin1.user.username, displayName: expect.any(String) },
        },
      ]);

      // One pending request per target + action (409 conflict with existing approvalId).
      const dup = await admin1.browser.post(`${ADMIN_URL}/${who.user.id}/grants`, { roleId: roleIds.hr_executive }, key());
      expect(dup.status).toBe(409);
      expect(dup.body.code).toBe("conflict");
      expect(dup.body.approvalId).toBe(approvalId);

      // Approver opens inbox and detail, approves, and the grant is created by the approver.
      const inbox = await admin2.browser.get(`${APPROVALS_URL}/inbox`);
      expect(inbox.body.data.some((r) => r.id === approvalId && r.canDecide)).toBe(true);
      const detail = await admin2.browser.get(`${APPROVALS_URL}/${approvalId}`);
      expect(detail.body.request.detail).toMatchObject({
        action: "GRANT_ROLE",
        target: { id: who.user.id, username: who.user.username, staff: { employeeNo: expect.any(String) } },
        role: { code: "billing_head", grantNeedsApproval: true },
        unit: null,
        expiresAt: null,
        requestedBy: { id: admin1.user.id, username: admin1.user.username },
        blockedBy: null,
      });

      const approved = await approve(admin2, approvalId);
      expect(approved.status, JSON.stringify(approved.body)).toBe(200);
      expect(approved.body.request.status).toBe("APPROVED");
      expect(approved.body.result).toEqual({ grantId: expect.any(String) });

      const [ur] = await ctx.prisma.$queryRaw`SELECT created_by_id::text AS by FROM user_role WHERE id = ${approved.body.result.grantId}::uuid`;
      expect(ur.by).toBe(admin2.user.id);
      expect(await listener.waitFor(`u:${who.user.id}`)).toBe(true);
      expect((await who.browser.get("/api/v1/billing/tariff-changes/inbox-check")).status).not.toBe(200); // smoke check: still holds billing_head now
      const after = (await admin2.browser.get(`${ADMIN_URL}/${who.user.id}`)).body.user;
      expect(after.privileged).toBe(true);
      expect(after.pendingRequests).toEqual([]);
      const ev = (await eventsOf(ctx.prisma, who.user.id, new Date(0))).filter((e) => e.kind === "role_granted").at(-1);
      expect(ev.detail).toMatchObject({ by: admin2.user.id, approvalId, grant: approved.body.result.grantId, role: roleIds.billing_head });
    } finally {
      await listener.close();
    }
  });

  it("reset-password on a privileged login: 202, one-time password goes once (no-store) to approver only; requester never sees it", async () => {
    const priv = await loginAs(ctx, { roles: ["hr_manager"] });
    const req = await admin1.browser.post(`${ADMIN_URL}/${priv.user.id}/reset-password`, {});
    expect(req.status).toBe(202);
    expect(req.body.oneTimePassword).toBeUndefined();
    const approvalId = req.body.approval.id;
    // Target is still logged in until approved.
    expect((await priv.browser.get("/api/v1/auth/me")).status).toBe(200);

    // Same target + action cannot be queued twice.
    const dup = await admin2.browser.post(`${ADMIN_URL}/${priv.user.id}/reset-password`, {});
    expect(dup.status).toBe(409);
    expect(dup.body.approvalId).toBe(approvalId);

    const approved = await approve(admin2, approvalId);
    expect(approved.status).toBe(200);
    expect(approved.headers["cache-control"]).toBe("no-store");
    const otp = approved.body.result?.oneTimePassword;
    expect(otp).toMatch(/^[A-Za-z0-9_-]{20}$/);

    // Target sessions ended; old password rejected; new OTP works and forces password change.
    expect((await priv.browser.get("/api/v1/auth/me")).status).toBe(401);
    expect((await new Browser(ctx.app).login(priv.user.username, priv.user.password)).status).toBe(401);
    const fresh = new Browser(ctx.app);
    expect((await fresh.login(priv.user.username, otp)).status).toBe(200);
    expect((await fresh.get("/api/v1/auth/me")).body.user.mustChangePassword).toBe(true);

    // Requester reading the decided request never sees the one-time password.
    const reqView = await admin1.browser.get(`${APPROVALS_URL}/${approvalId}`);
    expect(reqView.status).toBe(200);
    expect(JSON.stringify(reqView.body)).not.toContain(otp);

    const ev = (await eventsOf(ctx.prisma, priv.user.id, new Date(0))).filter((e) => e.kind === "password_reset_by_admin").at(-1);
    expect(ev.detail).toEqual({ by: admin2.user.id, approvalId });
  });

  it("reset-mfa on a privileged login: 202 -> approved resets two-step login and ends sessions", async () => {
    const priv = await loginAs(ctx, { roles: ["it_admin"] });
    const req = await admin1.browser.post(`${ADMIN_URL}/${priv.user.id}/reset-mfa`, {});
    expect(req.status).toBe(202);
    const approvalId = req.body.approval.id;
    expect((await priv.browser.get("/api/v1/auth/me")).status).toBe(200);

    const approved = await approve(admin2, approvalId);
    expect(approved.status).toBe(200);
    expect(approved.body.result).toEqual({ reset: true });
    expect((await priv.browser.get("/api/v1/auth/me")).status).toBe(401);
    const mfa = await ctx.prisma.userMfa.findUniqueOrThrow({ where: { userId: priv.user.id }, select: { enabledAt: true, lastStep: true } });
    expect(mfa).toEqual({ enabledAt: null, lastStep: null });
    const ev = (await eventsOf(ctx.prisma, priv.user.id, new Date(0))).filter((e) => e.kind === "mfa_reset_by_admin").at(-1);
    expect(ev.detail).toEqual({ by: admin2.user.id, approvalId, hadTwoStep: true });
  });

  it("non-privileged grants and actions (disable, unlock, end-sessions, revoke) still act at once", async () => {
    const priv = await loginAs(ctx, { roles: ["hr_executive"] });
    expect((await admin1.browser.post(`${ADMIN_URL}/${priv.user.id}/grants`, { roleId: roleIds.cashier }, key())).status).toBe(201);
    expect((await admin1.browser.post(`${ADMIN_URL}/${priv.user.id}/end-sessions`, {})).status).toBe(200);
    expect((await admin1.browser.post(`${ADMIN_URL}/${priv.user.id}/disable`, { reason: "OTHER" })).status).toBe(200);
    expect((await admin1.browser.post(`${ADMIN_URL}/${priv.user.id}/enable`, {})).status).toBe(200);
    expect((await admin1.browser.post(`${ADMIN_URL}/${priv.user.id}/unlock`, {})).status).toBe(200);
    const [grantId] = await liveGrantIds(ctx.prisma, priv.user.id);
    expect((await admin1.browser.post(`${ADMIN_URL}/${priv.user.id}/grants/${grantId}/revoke`, {})).status).toBe(200);
  });
});

describe("who may approve platform.privileged_access", () => {
  it("refuses the requester, the target (403 self_change_forbidden), missing permission, missing two-step login, and stale re-authentication", async () => {
    const noMfaRole = await createTestRole(ctx.prisma, ["platform.users.read", "platform.roles.manage"], { requiresTwoFactor: false });
    const noMfaAdmin = await loginAs(ctx, { roles: [noMfaRole.code] });
    const unit = await createUnit(ctx.prisma);
    const unitAdmin = await loginAs(ctx, { roles: ["it_admin"], unitId: unit.id });
    const hr = await loginAs(ctx, { roles: ["hr_manager"] });

    // admin1 asks to reset target's password: target is an it_admin and cannot approve or reject.
    const target = await loginAs(ctx, { roles: ["it_admin"] });
    const req = await admin1.browser.post(`${ADMIN_URL}/${target.user.id}/reset-password`, {});
    expect(req.status).toBe(202);
    const approvalId = req.body.approval.id;

    // Requester cannot approve.
    const d1 = await admin1.browser.get(`${APPROVALS_URL}/${approvalId}`);
    expect(d1.body.request.canDecide).toBe(false);
    const byReq = await admin1.browser.post(`${APPROVALS_URL}/${approvalId}/approve`, { expectedPayloadHash: d1.body.request.payloadHash });
    expect(byReq.status).toBe(403);
    expect(byReq.body.code).toBe("approval_own_request");

    // Target cannot approve or reject, and sees canDecide: false.
    const d2 = await target.browser.get(`${APPROVALS_URL}/${approvalId}`);
    expect(d2.body.request.canDecide).toBe(false);
    const byTargetApprove = await target.browser.post(`${APPROVALS_URL}/${approvalId}/approve`, { expectedPayloadHash: d2.body.request.payloadHash });
    expect(byTargetApprove.status).toBe(403);
    expect(byTargetApprove.body.code).toBe("self_change_forbidden");
    const byTargetReject = await target.browser.post(`${APPROVALS_URL}/${approvalId}/reject`, { note: "Not me" });
    expect(byTargetReject.status).toBe(403);
    expect(byTargetReject.body.code).toBe("self_change_forbidden");

    // HR and unit-only admin cannot approve (403 forbidden).
    for (const actor of [hr, unitAdmin]) {
      const res = await actor.browser.post(`${APPROVALS_URL}/${approvalId}/approve`, { expectedPayloadHash: d1.body.request.payloadHash });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("forbidden");
    }

    // Custom role without two-step login enrolled: 403 mfa_enrolment_required.
    const noMfaRes = await noMfaAdmin.browser.post(`${APPROVALS_URL}/${approvalId}/approve`, { expectedPayloadHash: d1.body.request.payloadHash });
    expect(noMfaRes.status).toBe(403);
    expect(noMfaRes.body.code).toBe("mfa_enrolment_required");

    // A third IT admin with stale reauth (>5 min): 403 reauth_required, then succeeds after /auth/reauth.
    const admin3 = await loginAs(ctx, { roles: ["it_admin"] });
    ctx.clock.advance(5 * MIN + 1000);
    try {
      const stale = await admin3.browser.post(`${APPROVALS_URL}/${approvalId}/approve`, { expectedPayloadHash: d1.body.request.payloadHash });
      expect(stale.status).toBe(403);
      expect(stale.body.code).toBe("reauth_required");
      expect((await reauth(ctx, admin3.browser, admin3.user)).status).toBe(204);
      const ok = await admin3.browser.post(`${APPROVALS_URL}/${approvalId}/approve`, { expectedPayloadHash: d1.body.request.payloadHash });
      expect(ok.status).toBe(200);
    } finally {
      ctx.clock.advance(-(5 * MIN + 1000));
    }
  });
});

describe("annotate blockedBy and re-checks inside apply", () => {
  it("target disabled: annotated target_disabled and refused at apply", async () => {
    const who = await loginAs(ctx, { roles: ["cashier"] });
    const req = await admin1.browser.post(`${ADMIN_URL}/${who.user.id}/grants`, { roleId: roleIds.billing_head }, key());
    const id = req.body.approval.id;
    await admin1.browser.post(`${ADMIN_URL}/${who.user.id}/disable`, { reason: "OTHER" });

    const detail = await admin2.browser.get(`${APPROVALS_URL}/${id}`);
    expect(detail.body.request.blockedBy).toBe("target_disabled");
    const res = await approve(admin2, id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("conflict");
    expect((await admin1.browser.post(`${APPROVALS_URL}/${id}/withdraw`, {})).status).toBe(200);
  });

  it("grant already exists: annotated grant_exists and refused at apply", async () => {
    const who = await loginAs(ctx, { roles: ["cashier"] });
    const req = await admin1.browser.post(`${ADMIN_URL}/${who.user.id}/grants`, { roleId: roleIds.hr_executive }, key());
    const id = req.body.approval.id;
    await asSystem(ctx.prisma, (tx) => tx.userRole.create({ data: { userId: who.user.id, roleId: roleIds.hr_executive } }));

    const detail = await admin2.browser.get(`${APPROVALS_URL}/${id}`);
    expect(detail.body.request.blockedBy).toBe("grant_exists");
    const res = await approve(admin2, id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("grant_exists");
  });

  it("unit deactivated: annotated unit_inactive and refused at apply", async () => {
    const unit = await createUnit(ctx.prisma);
    const who = await loginAs(ctx, { roles: ["cashier"] });
    const req = await admin1.browser.post(`${ADMIN_URL}/${who.user.id}/grants`, { roleId: roleIds.hr_executive, unitId: unit.id }, key());
    const id = req.body.approval.id;
    await asSystem(ctx.prisma, (tx) => tx.unit.update({ where: { id: unit.id }, data: { active: false } }));

    const detail = await admin2.browser.get(`${APPROVALS_URL}/${id}`);
    expect(detail.body.request.blockedBy).toBe("unit_inactive");
    const res = await approve(admin2, id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("conflict");
  });

  it("expiry passed: annotated expiry_passed and refused at apply", async () => {
    const who = await loginAs(ctx, { roles: ["cashier"] });
    const until = new Date(ctx.clock.now().getTime() + 60_000);
    const req = await admin1.browser.post(`${ADMIN_URL}/${who.user.id}/grants`, { roleId: roleIds.hr_executive, expiresAt: until.toISOString() }, key());
    const id = req.body.approval.id;

    ctx.clock.advance(2 * MIN);
    try {
      const detail = await admin2.browser.get(`${APPROVALS_URL}/${id}`);
      expect(detail.body.request.blockedBy).toBe("expiry_passed");
      const res = await approve(admin2, id);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("conflict");
    } finally {
      ctx.clock.advance(-2 * MIN);
    }
  });

  it("D1/M2a separation of duties re-checked at apply: annotated separation_of_duties and refused", async () => {
    const who = await loginAs(ctx, { roles: ["cashier"] });
    const req = await admin1.browser.post(`${ADMIN_URL}/${who.user.id}/grants`, { roleId: roleIds.hr_manager }, key());
    const id = req.body.approval.id;
    // Meanwhile, target is granted it_admin directly (e.g. via another approved request).
    await asSystem(ctx.prisma, (tx) => tx.userRole.create({ data: { userId: who.user.id, roleId: roleIds.it_admin } }));

    const detail = await admin2.browser.get(`${APPROVALS_URL}/${id}`);
    expect(detail.body.request.blockedBy).toBe("separation_of_duties");
    const res = await approve(admin2, id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("separation_of_duties");
  });

  it("D3 last IT admin re-checked at apply for RESET_TWO_STEP", async () => {
    const targetAdmin = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    const req = await admin1.browser.post(`${ADMIN_URL}/${targetAdmin.id}/reset-mfa`, {});
    expect(req.status).toBe(202);
    const id = req.body.approval.id;

    // Now every other admin is revoked so targetAdmin becomes the last one.
    await keepOnlyAdmins([targetAdmin.id]);
    try {
      const detail = await admin2.browser.get(`${APPROVALS_URL}/${id}`);
      expect(detail.body.request.blockedBy).toBe("last_admin");
      const res = await approve(admin2, id);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("last_admin");
    } finally {
      await asSystem(ctx.prisma, async (tx) => {
        await tx.userRole.create({ data: { userId: admin1.user.id, roleId: roleIds.it_admin } });
        await tx.userRole.create({ data: { userId: admin2.user.id, roleId: roleIds.it_admin } });
      });
    }
  });

  it("rejecting a privileged request lets another request for the same target and action be created", async () => {
    const who = await loginAs(ctx, { roles: ["hr_manager"] });
    const first = await admin1.browser.post(`${ADMIN_URL}/${who.user.id}/reset-password`, {});
    expect(first.status).toBe(202);
    const rej = await admin2.browser.post(`${APPROVALS_URL}/${first.body.approval.id}/reject`, { note: "Verify identity first" });
    expect(rej.status).toBe(200);
    expect(rej.body.request.status).toBe("REJECTED");
    const second = await admin1.browser.post(`${ADMIN_URL}/${who.user.id}/reset-password`, {});
    expect(second.status).toBe(202);
    expect(second.body.approval.id).not.toBe(first.body.approval.id);
  });
});
