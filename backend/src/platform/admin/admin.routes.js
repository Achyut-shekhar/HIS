// The platform admin API, under /api/v1/admin (spec section 4, Admin): staff
// logins, their sessions and role grants, and the role and unit lists the
// grant screen needs. Every route needs a live session (and the CSRF token on
// writes) first, then its permissions, hospital-wide.
//
// - Reads: platform.users.read.
// - Login actions: platform.users.manage; grants and revokes:
//   platform.roles.manage. Each also needs platform.users.read (its answer
//   shows the login), and a re-authentication within the last 5 minutes
//   (requireRecentAuth, D6), checked after the body so a typo never asks for
//   the password.
// - Creating POSTs (a login, a grant) take an Idempotency-Key.
// - The one-time password (D4) is in exactly two answers, both no-store:
//   creating a login and resetting its password. It is never logged: the
//   lines below carry ids and action names only.
import express from "express";
import {
  createLoginRequest,
  disableLoginRequest,
  enableLoginRequest,
  endSessionRequest,
  endSessionsRequest,
  grantRoleRequest,
  loginGrantParams,
  loginIdParams,
  loginListQuery,
  loginSessionParams,
  resetMfaRequest,
  resetPasswordRequest,
  revokeGrantRequest,
  unlockLoginRequest,
} from "@his/shared/contracts/admin";
import { requireRecentAuth } from "../auth/index.js";
import { requirePermission } from "../authz/permissions.js";
import { requestContext } from "../http/context.js";
import { validate } from "../http/validate.js";
import { requireIdempotencyKey } from "../idempotency/index.js";
import { toRole, toUnit } from "./admin.view.js";
import { GRANT_SCOPE, grantIdempotency, grantRole, revokeRole } from "./grants.service.js";
import * as repo from "./logins.repo.js";
import {
  CREATE_LOGIN_SCOPE,
  createLogin,
  disableLogin,
  enableLogin,
  endSession,
  endSessions,
  getLogin,
  listLogins,
  loginAfter,
  resetMfa,
  resetPassword,
  unlockLogin,
} from "./logins.service.js";

/** Answers that carry a one-time password: never stored by a browser or a proxy (also set for the whole API). */
function noStore(res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
}

export function adminRoutes({ auth, prisma, config, now, approvals }) {
  const router = express.Router();
  router.use(auth.authenticate());

  const read = requirePermission("platform.users.read", { hospitalWide: true });
  const manage = requirePermission("platform.users.manage", { hospitalWide: true });
  const roles = requirePermission("platform.roles.manage", { hospitalWide: true });
  const fresh = requireRecentAuth();
  const at = () => ({ now: now(), config });

  /** The shared arguments of a login action. */
  const action = (req, res) => ({ prisma, auth, ctx: requestContext(req, res), ip: req.ip, targetId: req.params.id, now, approvals });
  const logged = (req, name) => req.log.info({ action: name, userId: req.params.id }, "login changed by an administrator");

  /** A login action route: POST /users/:id/<path>, answering { user: LoginDetail }. */
  function loginAction(path, body, run, { params = loginIdParams } = {}) {
    router.post(`/users/:id/${path}`, manage, read, validate({ params, body }), fresh, async (req, res) => {
      await run(action(req, res), req);
      logged(req, path);
      res.json({ user: await loginAfter(prisma, req.params.id, { now, config }) });
    });
  }

  router.get("/users", read, validate({ query: loginListQuery }), async (req, res) => {
    const { q, status, cursor } = res.locals.query;
    res.json(await listLogins(prisma, { q, status, cursor, ...at() }));
  });

  router.get("/users/:id", read, validate({ params: loginIdParams }), async (req, res) => {
    res.json({ user: await getLogin(prisma, req.params.id, at()) });
  });

  router.post(
    "/users",
    manage,
    read,
    validate({ body: createLoginRequest }),
    fresh,
    requireIdempotencyKey(CREATE_LOGIN_SCOPE),
    async (req, res) => {
      const out = await createLogin({ prisma, ctx: requestContext(req, res), ip: req.ip, idem: res.locals.idempotency, body: req.body, now, config });
      req.log.info({ action: "create", userId: out.user.id, replayed: out.replayed }, "login created by an administrator");
      noStore(res);
      res.setHeader("Location", `/api/v1/admin/users/${out.user.id}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ user: out.user, oneTimePassword: out.oneTimePassword });
    },
  );

  router.post("/users/:id/reset-password", manage, read, validate({ params: loginIdParams, body: resetPasswordRequest }), fresh, async (req, res) => {
    const out = await resetPassword(action(req, res));
    if (out.approval) {
      req.log.info({ action: "reset-password-requested", userId: req.params.id, approvalId: out.approval.id }, "privileged password reset sent for approval");
      res.status(202).json({ approval: out.approval });
      return;
    }
    logged(req, "reset-password");
    noStore(res);
    res.json({ oneTimePassword: out.oneTimePassword });
  });

  loginAction("disable", disableLoginRequest, (args, req) => disableLogin(args, { reason: req.body.reason }));
  loginAction("enable", enableLoginRequest, (args) => enableLogin(args));
  loginAction("unlock", unlockLoginRequest, (args) => unlockLogin(args));
  loginAction("end-sessions", endSessionsRequest, (args) => endSessions(args));
  router.post("/users/:id/reset-mfa", manage, read, validate({ params: loginIdParams, body: resetMfaRequest }), fresh, async (req, res) => {
    const out = await resetMfa(action(req, res));
    if (out.approval) {
      req.log.info({ action: "reset-mfa-requested", userId: req.params.id, approvalId: out.approval.id }, "privileged two-step login reset sent for approval");
      res.status(202).json({ approval: out.approval });
      return;
    }
    logged(req, "reset-mfa");
    res.json({ user: await loginAfter(prisma, req.params.id, { now, config }) });
  });
  loginAction("sessions/:sessionId/end", endSessionRequest, (args, req) => endSession(args, { sessionId: req.params.sessionId }), {
    params: loginSessionParams,
  });

  router.post(
    "/users/:id/grants",
    roles,
    read,
    validate({ params: loginIdParams, body: grantRoleRequest }),
    fresh,
    requireIdempotencyKey(GRANT_SCOPE),
    async (req, res) => {
      const out = await grantRole({
        prisma,
        auth,
        ctx: requestContext(req, res),
        ip: req.ip,
        idem: grantIdempotency(res.locals.idempotency, req.params.id, req.body),
        userId: req.params.id,
        body: req.body,
        now,
        approvals,
      });
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      if (out.status === 202) {
        req.log.info({ action: "grant-requested", userId: req.params.id, approvalId: out.approval.id, replayed: out.replayed }, "privileged role grant sent for approval");
        res.status(202).json({ approval: out.approval });
        return;
      }
      req.log.info({ action: "grant", userId: req.params.id, grantId: out.grant.id, replayed: out.replayed }, "role granted by an administrator");
      res.status(out.status).json({ grant: out.grant });
    },
  );

  router.post(
    "/users/:id/grants/:grantId/revoke",
    roles,
    read,
    validate({ params: loginGrantParams, body: revokeGrantRequest }),
    fresh,
    async (req, res) => {
      const out = await revokeRole(action(req, res), { grantId: req.params.grantId });
      req.log.info({ action: "revoke", userId: req.params.id, grantId: req.params.grantId }, "role revoked by an administrator");
      res.json(out);
    },
  );

  router.get("/roles", read, async (req, res) => {
    res.json({ data: (await repo.rolesWithPermissions(prisma)).map(toRole) });
  });

  router.get("/units", read, async (req, res) => {
    res.json({ data: (await repo.activeUnits(prisma)).map(toUnit) });
  });

  return router;
}
