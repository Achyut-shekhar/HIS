// /api/v1/auth
import express from "express";
import {
  changePasswordRequest,
  loginRequest,
  loginVerifyRequest,
  mfaEnrolConfirmRequest,
  mfaEnrolStartRequest,
  reauthRequest,
  recoveryCodesRequest,
} from "@his/shared/contracts/auth";
import { PROBLEM } from "@his/shared/problems";
import { readCookies } from "../http/cookies.js";
import { validate } from "../http/validate.js";
import { permissionsForClient } from "../authz/permissions.js";
import { LOGIN_CHALLENGE_TTL_SEC } from "./auth.service.js";
import {
  COOKIE,
  clearAuthCookies,
  clearChallengeCookie,
  clearSessionCookies,
  setChallengeCookie,
  setCsrfCookie,
  setSessionCookies,
} from "./cookies.js";
import { requireRecentAuth } from "./recent-auth.js";

// The answers after which this browser's login challenge is of no further use.
const CHALLENGE_OVER = new Set([PROBLEM.LOGIN_CHALLENGE_EXPIRED, PROBLEM.ACCOUNT_UNAVAILABLE]);

export function authRoutes({ service, mfa, csrf, authenticate }) {
  // Routes that are part of finishing a forced password change or the
  // two-step enrolment take those as pending (authenticate.js).
  const anyPending = authenticate({ allowPendingPasswordChange: true, allowPendingMfaEnrolment: true });
  const enrolling = authenticate({ allowPendingMfaEnrolment: true });
  // Setting up two-step login of your own free will needs a recent
  // re-authentication (D6; the password: there is no code yet), so whoever
  // sits at an unlocked session cannot add their own phone to the login.
  // Except at the enrol gate (a role needs two-step login and it is not set
  // up): such a session can do nothing else until it is set up, and cannot
  // re-authenticate. Fails towards asking: only a principal that says it is
  // required and not enrolled skips the check.
  const recent = requireRecentAuth();
  const freshUnlessGated = (req, res, next) => {
    if (req.auth?.mfaRequired === true && req.auth.mfaEnrolled === false) return next();
    return recent(req, res, next);
  };
  const router = express.Router();
  const meta = (req, res) => ({ ip: req.ip, userAgent: req.get("user-agent"), requestId: res.locals.requestId });

  function sendSession(res, out) {
    setSessionCookies(res, {
      accessToken: out.accessToken,
      refreshToken: out.refreshToken,
      csrfToken: out.csrfToken,
    });
    res.json({ user: out.user, csrfToken: out.csrfToken, accessExpiresAt: out.accessExpiresAt.toISOString() });
  }

  // The CSRF token for this browser, bound to the session its cookies name (or
  // a pre-login one). The current token is kept only if it has that binding, so
  // a stale token left by another tab or an old login heals itself here.
  router.get("/csrf", async (req, res) => {
    const jar = readCookies(req);
    const { sessionId } = await service.identifySession({
      refreshCookies: jar.get(COOKIE.refresh) ?? [],
      accessCookies: jar.get(COOKIE.access) ?? [],
    });
    const current = jar.get(COOKIE.csrf) ?? [];
    if (current.length === 1 && csrf.verifyToken(current[0]) === csrf.bindingFor(sessionId)) {
      return res.json({ csrfToken: current[0] });
    }
    const token = csrf.issue(sessionId);
    setCsrfCookie(res, token);
    res.json({ csrfToken: token });
  });

  // With two-step login (D10): 200 { status: "second_step" }, the challenge
  // cookie, and no session cookies until POST /login/verify accepts a code.
  router.post("/login", validate({ body: loginRequest }), async (req, res) => {
    const out = await service.login({ ...req.body, ...meta(req, res) });
    if (out.secondStep) {
      setChallengeCookie(res, out.challengeToken, LOGIN_CHALLENGE_TTL_SEC);
      return res.json({ status: "second_step" });
    }
    sendSession(res, out);
  });

  router.post("/login/verify", validate({ body: loginVerifyRequest }), async (req, res) => {
    let out;
    try {
      out = await service.loginVerify({ challengeCookies: readCookies(req).get(COOKIE.challenge) ?? [], ...req.body, ...meta(req, res) });
    } catch (err) {
      if (CHALLENGE_OVER.has(err?.code)) clearChallengeCookie(res);
      throw err;
    }
    clearChallengeCookie(res);
    sendSession(res, out);
  });

  router.post("/refresh", async (req, res) => {
    try {
      const out = await service.refresh({
        refreshCookies: readCookies(req).get(COOKIE.refresh) ?? [],
        csrfBinding: res.locals.csrfBinding,
        ...meta(req, res),
      });
      sendSession(res, out);
    } catch (err) {
      if (err?.status === 401) clearAuthCookies(res);
      throw err;
    }
  });

  router.post("/logout", async (req, res) => {
    const jar = readCookies(req);
    try {
      await service.logout({
        refreshCookies: jar.get(COOKIE.refresh) ?? [],
        accessCookies: jar.get(COOKIE.access) ?? [],
        csrfBinding: res.locals.csrfBinding,
        ...meta(req, res),
      });
    } finally {
      // Even if ending the session on the server failed (CSRF mismatch, database
      // down), this browser is logged out: on a shared PC that matters most.
      clearSessionCookies(res);
      res.setHeader("Clear-Site-Data", '"cache", "storage"');
    }
    res.status(204).end();
  });

  router.post("/logout-all", anyPending, async (req, res) => {
    await service.logoutAll(req.auth, meta(req, res));
    clearSessionCookies(res);
    res.setHeader("Clear-Site-Data", '"cache", "storage"');
    res.status(204).end();
  });

  router.post(
    "/password",
    anyPending,
    validate({ body: changePasswordRequest }),
    async (req, res) => {
      sendSession(res, await service.changePassword(req.auth, { ...req.body, ...meta(req, res) }));
    },
  );

  router.get("/me", anyPending, async (req, res) => {
    const { userId, username, displayName, mustChangePassword, staffId, permissions, mfaEnrolled, mfaRequired } = req.auth;
    res.json({
      user: { id: userId, username, displayName, mustChangePassword, staffId: staffId ?? null },
      permissions: permissionsForClient(permissions),
      roles: await mfa.rolesOf({ userId, staffId }),
      mfa: { enrolled: mfaEnrolled, required: mfaRequired },
    });
  });

  // D6: confirm the password (and the code, with two-step login) again.
  router.post("/reauth", authenticate(), validate({ body: reauthRequest }), async (req, res) => {
    await service.reauth(req.auth, { ...req.body, ...meta(req, res) });
    res.status(204).end();
  });

  // ---- Two-step login of the signed-in user. Every answer is no-store (the API's default).
  router.get("/mfa", enrolling, async (req, res) => {
    res.json(await mfa.status(req.auth));
  });

  router.post("/mfa/enrol/start", enrolling, validate({ body: mfaEnrolStartRequest }), freshUnlessGated, async (req, res) => {
    res.json(await mfa.enrolStart(req.auth, meta(req, res)));
  });

  router.post("/mfa/enrol/confirm", enrolling, validate({ body: mfaEnrolConfirmRequest }), freshUnlessGated, async (req, res) => {
    res.json(await mfa.enrolConfirm(req.auth, req.body, meta(req, res)));
  });

  router.post("/mfa/recovery-codes", enrolling, requireRecentAuth(), validate({ body: recoveryCodesRequest }), async (req, res) => {
    res.json(await mfa.regenerateRecoveryCodes(req.auth, meta(req, res)));
  });

  return router;
}
