// Login, refresh, logout and the per-request session check. Read the "Login
// and access control" section of the implementation plan alongside this file.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem, problems } from "../http/problem.js";
import { withTx, withTxRetry } from "../db/tx.js";
import { buildPermissions } from "../authz/permissions.js";
import * as repo from "./auth.repo.js";
import { sessionProblem, userAccessProblem } from "./auth.policy.js";
import { csrfMismatch } from "./csrf.js";
import * as mfaRepo from "./mfa.repo.js";
import { codeInvalid } from "./mfa.service.js";
import { hashPassword, verifyPassword } from "./passwords.js";
import { AUTH_CHANNEL, notifyPayload } from "./session-cache.js";
import { hashToken, newRefreshToken } from "./tokens.js";

const TOUCH_EVERY_MS = 60_000; // idle tracking: at most one session write a minute

/** How long the login second step waits for a code (D10). */
export const LOGIN_CHALLENGE_TTL_SEC = 300;
/** Code attempts per login challenge (D10; the database CHECK allows 0 to 5). */
export const LOGIN_CHALLENGE_MAX_ATTEMPTS = 5;

const lockedOut = () =>
  new HttpProblem(429, PROBLEM.LOGIN_LOCKED, "Too many failed attempts; try again in 15 minutes or ask IT");

const challengeExpired = () =>
  new HttpProblem(401, PROBLEM.LOGIN_CHALLENGE_EXPIRED, "The second step timed out or was already used; log in again");

const accountUnavailable = () => new HttpProblem(403, PROBLEM.ACCOUNT_UNAVAILABLE, "This login is not active; contact IT");

const wrongPassword = () => new HttpProblem(401, PROBLEM.INVALID_CREDENTIALS, "The password is incorrect");

/** A second factor that matched but was used by another request first (a replay race). */
class FactorAlreadyUsed extends Error {}

const ended = (reason) =>
  new HttpProblem(401, PROBLEM.SESSION_ENDED, "Your session has ended; please log in again", { reason });

/** Why this cached or loaded principal may not use the access token, or null. */
function principalProblem(p, claims, t) {
  if (!p || p.userId !== claims.userId) return "no_session";
  if (p.session.tokenVersion !== claims.tokenVersion) return "token_version";
  return sessionProblem(p.session, t);
}

const publicUser = (u) => ({
  id: u.id,
  username: u.username,
  displayName: u.displayName,
  mustChangePassword: u.mustChangePassword,
});

/** The pg_notify that tells every API process to drop cached sessions (s:<id>) or a user's (u:<id>). */
export const notifyAuth = (tx, payload) => tx.$executeRaw`SELECT pg_notify(${AUTH_CHANNEL}, ${payload})`;

export function createAuthService({ prisma, config, tokens, csrf, cache, limiter, logger, mfa, now = () => new Date() }) {
  const notify = notifyAuth;

  /**
   * Creates a session and its first refresh token. `before(tx)` runs first in
   * the same transaction (the login second step consumes its challenge
   * there), and `detail` goes on the security event. The session counts as
   * just re-authenticated (D6) unless `reauthAt` says when it last was (a
   * Date, or null for never).
   */
  async function issueSession(user, { ip, userAgent, requestId }, kind, { before, detail, reauthAt } = {}) {
    const t = now();
    const refreshToken = newRefreshToken();
    const session = await withTx(prisma, { userId: user.id, requestId }, async (tx) => {
      if (before) await before(tx);
      const s = await repo.createSession(tx, {
        userId: user.id,
        tokenVersion: user.tokenVersion,
        lastSeenAt: t,
        idleTimeoutSec: config.SESSION_IDLE_SEC,
        absoluteExpiresAt: new Date(t.getTime() + config.SESSION_MAX_SEC * 1000),
        // Completing a login proves who this is: sensitive actions may
        // follow at once. A password change says when instead (changePassword).
        reauthAt: reauthAt === undefined ? t : reauthAt,
        ip: ip ?? null,
        userAgent: userAgent ? userAgent.slice(0, 400) : null,
      });
      await repo.insertRefreshToken(tx, s.id, hashToken(refreshToken));
      await repo.recordSecurityEvent(tx, { kind, userId: user.id, sessionId: s.id, ip, detail });
      return s;
    });
    return finishIssue(user, session, refreshToken);
  }

  /**
   * The password was right and the user has two-step login: a challenge
   * (random token, stored as its SHA-256) instead of a session.
   */
  async function startSecondStep(user, { ip, requestId }) {
    const t = now();
    const token = newRefreshToken(); // 32 random bytes, base64url
    const expiresAt = new Date(t.getTime() + LOGIN_CHALLENGE_TTL_SEC * 1000);
    await withTx(prisma, { userId: user.id, requestId }, async (tx) => {
      await mfaRepo.createChallenge(tx, { tokenHash: hashToken(token), userId: user.id, ip, expiresAt });
      await repo.recordSecurityEvent(tx, { kind: "login_second_step", userId: user.id, ip });
    });
    return { secondStep: true, challengeToken: token, challengeExpiresAt: expiresAt };
  }

  /** Why a live challenge may no longer be completed, or null. */
  function challengeProblem(user, challenge, t) {
    const access = userAccessProblem(user, t);
    if (access) return { access };
    if (!user.mfa?.enabledAt) return { expired: "mfa_reset" };
    // A password changed (or reset by IT) after the challenge began ends it.
    const startedAt = challenge.expiresAt.getTime() - LOGIN_CHALLENGE_TTL_SEC * 1000;
    if (user.passwordChangedAt && user.passwordChangedAt.getTime() > startedAt) return { expired: "password_changed" };
    return null;
  }

  async function finishIssue(user, session, refreshToken) {
    const access = await tokens.signAccess({ userId: user.id, sessionId: session.id, tokenVersion: session.tokenVersion });
    return {
      user: publicUser(user),
      sessionId: session.id,
      accessToken: access.token,
      accessExpiresAt: access.expiresAt,
      refreshToken,
      csrfToken: csrf.issue(session.id),
    };
  }

  /**
   * Which session this browser's cookies name, without checking it is still
   * live: the refresh cookie (looked up) or else the access token (signature
   * only, expired allowed). Used to end a session and to bind CSRF tokens.
   */
  async function identifySession({ refreshCookies = [], accessCookies = [] }) {
    if (refreshCookies.length === 1) {
      const found = await repo.findRefreshToken(prisma, hashToken(refreshCookies[0]));
      if (found) return { sessionId: found.sessionId, userId: found.session.userId };
    }
    if (accessCookies.length === 1) {
      const claims = await tokens.identifyAccess(accessCookies[0]);
      if (claims) return { sessionId: claims.sessionId, userId: claims.userId };
    }
    return { sessionId: null, userId: null };
  }

  async function loadPrincipal(sessionId) {
    const session = await repo.loadSessionWithUser(prisma, sessionId);
    if (!session) return null;
    const t = now();
    const grants = await repo.loadGrants(prisma, session.userId, t);
    // R10: a clinical role's grant gives permissions only while a current
    // professional registration backs it (an expiry at midnight shows within
    // the cache's time; a revocation NOTIFYs, so at once).
    const counting = await repo.grantsCountingNow(prisma, session.user.staffId ?? null, grants, t);
    return {
      userId: session.userId,
      session,
      permissions: buildPermissions(counting),
      // D7: a live grant of a role that requires two-step login, counting or
      // not: the requirement does not lapse with a registration (login's
      // check, mfa.repo twoFactorRequired, counts every live grant too).
      mfaRequired: grants.some((g) => g.role.requiresTwoFactor === true),
    };
  }

  return {
    async login({ username, password, ip, userAgent, requestId }) {
      const user = await repo.findUserByUsername(prisma, username);
      // Every attempt takes a slot before the password is checked, so parallel
      // guesses cannot all slip in under the limit. Success gives it back.
      if (!(await limiter.reserve(username, ip))) {
        await repo.recordSecurityEvent(prisma, { kind: "login_blocked", userId: user?.id, ip });
        throw lockedOut();
      }
      // Always one argon2 verify, so unknown usernames take as long as known ones.
      const ok = await verifyPassword(user?.passwordHash ?? null, password);
      if (!ok) {
        await repo.recordSecurityEvent(prisma, { kind: "login_failed", userId: user?.id, ip });
        throw new HttpProblem(401, PROBLEM.INVALID_CREDENTIALS, "Username or password is incorrect");
      }
      const reason = userAccessProblem(user, now());
      if (reason) {
        // The slot stays taken: a correct password on a closed account is not a success.
        await repo.recordSecurityEvent(prisma, { kind: "login_refused", userId: user.id, ip, detail: { reason } });
        throw accountUnavailable();
      }
      if (user.mfa?.enabledAt) {
        // D10: no session until the code. This attempt's point goes back, but
        // earlier failures stand until the second step succeeds.
        await limiter.refund(username, ip);
        return startSecondStep(user, { ip, requestId });
      }
      await limiter.succeeded(username, ip);
      return issueSession(user, { ip, userAgent, requestId }, "login_success");
    },

    /**
     * POST /auth/login/verify: the challenge in the cookie, then a TOTP code
     * or a recovery code. Each code attempt takes a login-lockout point and a
     * challenge attempt before it is checked; the fifth failure ends the
     * challenge. Success consumes the challenge and creates the session in one
     * transaction, as login does.
     */
    async loginVerify({ challengeCookies, code, recoveryCode, ip, userAgent, requestId }) {
      if (challengeCookies.length !== 1) throw challengeExpired(); // none, or a planted second one
      const t = now();
      const challenge = await mfaRepo.findChallenge(prisma, hashToken(challengeCookies[0]));
      if (!challenge || challenge.consumedAt || challenge.expiresAt.getTime() <= t.getTime() || challenge.attempts >= LOGIN_CHALLENGE_MAX_ATTEMPTS) {
        throw challengeExpired();
      }
      const user = await repo.findUserById(prisma, challenge.userId);
      const ctx = { userId: user.id, requestId };
      const stop = challengeProblem(user, challenge, t);
      if (stop) {
        await withTx(prisma, ctx, async (tx) => {
          await mfaRepo.endChallenge(tx, { id: challenge.id, at: t });
          if (stop.access) await repo.recordSecurityEvent(tx, { kind: "login_refused", userId: user.id, ip, detail: { reason: stop.access } });
        });
        throw stop.access ? accountUnavailable() : challengeExpired();
      }
      if (!(await limiter.reserve(user.username, ip))) {
        await repo.recordSecurityEvent(prisma, { kind: "login_blocked", userId: user.id, ip, detail: { during: "second_step" } });
        throw lockedOut();
      }
      const attempt = await withTx(prisma, ctx, (tx) =>
        mfaRepo.claimChallengeAttempt(tx, { id: challenge.id, at: t, maxAttempts: LOGIN_CHALLENGE_MAX_ATTEMPTS }),
      );
      if (attempt === null) throw challengeExpired();
      const method = code !== undefined ? "totp" : "recovery_code";

      const fail = async () => {
        const last = attempt >= LOGIN_CHALLENGE_MAX_ATTEMPTS;
        await withTx(prisma, ctx, async (tx) => {
          if (last) await mfaRepo.endChallenge(tx, { id: challenge.id, at: t });
          await repo.recordSecurityEvent(tx, { kind: "mfa_failed", userId: user.id, ip, detail: { during: "login", method, attempt } });
        });
        throw last ? challengeExpired() : codeInvalid();
      };

      const factor = await mfaRepo.findMfa(prisma, user.id);
      const proof = await mfa.checkSecondFactor(user.id, factor, { code, recoveryCode }, t);
      if (!proof) return fail();
      let out;
      try {
        out = await issueSession(user, { ip, userAgent, requestId }, "login_success", {
          detail: { secondStep: proof.method },
          before: async (tx) => {
            if ((await mfaRepo.endChallenge(tx, { id: challenge.id, at: t })) !== 1) throw challengeExpired();
            if (!(await proof.commit(tx))) throw new FactorAlreadyUsed();
            if (proof.method === "recovery_code") {
              await repo.recordSecurityEvent(tx, { kind: "recovery_code_used", userId: user.id, ip, detail: { remaining: proof.remaining } });
            }
          },
        });
      } catch (err) {
        if (err instanceof FactorAlreadyUsed) return fail();
        throw err;
      }
      await limiter.succeeded(user.username, ip);
      return out;
    },

    /**
     * POST /auth/reauth (D6): the password, and the code or a recovery code
     * when the user has two-step login. Failures count toward the login
     * lockout. Success sets this session's reauthAt.
     */
    async reauth(principal, { password, code, recoveryCode, ip, requestId }) {
      const { userId, sessionId } = principal;
      const user = await repo.findUserById(prisma, userId);
      const enrolled = Boolean(user.mfa?.enabledAt);
      if (enrolled && code === undefined && recoveryCode === undefined) {
        throw problems.validation([{ field: "code", message: "Enter the 6-digit code from your authenticator app, or a recovery code" }]);
      }
      const failed = (factor) => repo.recordSecurityEvent(prisma, { kind: "reauth_failed", userId, sessionId, ip, detail: { factor } });
      if (!(await limiter.reserve(user.username, ip))) {
        await failed("locked");
        throw lockedOut();
      }
      if (!(await verifyPassword(user.passwordHash, password))) {
        await failed("password");
        throw wrongPassword();
      }
      const t = now();
      const method = code !== undefined ? "totp" : "recovery_code";
      let proof = null;
      if (enrolled) {
        proof = await mfa.checkSecondFactor(userId, await mfaRepo.findMfa(prisma, userId), { code, recoveryCode }, t);
        if (!proof) {
          await failed(method);
          throw codeInvalid();
        }
      }
      const ok = await withTx(prisma, { userId, requestId }, async (tx) => {
        if (proof && !(await proof.commit(tx))) return false;
        if ((await mfaRepo.setReauthAt(tx, sessionId, t)) !== 1) throw ended("revoked");
        if (proof?.method === "recovery_code") {
          await repo.recordSecurityEvent(tx, { kind: "recovery_code_used", userId, sessionId, ip, detail: { remaining: proof.remaining } });
        }
        await repo.recordSecurityEvent(tx, { kind: "reauth_ok", userId, sessionId, ip, detail: proof ? { secondStep: proof.method } : undefined });
        await notify(tx, notifyPayload.session(sessionId));
        return true;
      });
      if (!ok) {
        await failed(method);
        throw codeInvalid();
      }
      cache.invalidateSession(sessionId);
      await limiter.succeeded(user.username, ip);
    },

    async refresh({ refreshCookies, csrfBinding, ip, requestId }) {
      if (refreshCookies.length > 1) {
        // A second cookie of the same name can only come from a sibling subdomain.
        await repo.recordSecurityEvent(prisma, { kind: "refresh_duplicate_cookie", ip });
        throw ended("duplicate_cookie");
      }
      if (refreshCookies.length === 0) throw ended("no_refresh_cookie");
      const tokenHash = hashToken(refreshCookies[0]);
      const found = await repo.findRefreshToken(prisma, tokenHash);
      if (!found) throw ended("unknown_token");
      if (csrfBinding !== csrf.bindingFor(found.sessionId)) throw csrfMismatch();
      const { sessionId } = found;
      const userId = found.session.userId;
      const t = now();

      const result = await withTxRetry(prisma, { userId, requestId }, async (tx) => {
        await repo.lockSession(tx, sessionId);
        const session = await repo.loadSessionWithUser(tx, sessionId);
        const problem = sessionProblem(session, t);
        if (problem) {
          await repo.revokeSession(tx, sessionId, t, problem);
          await notify(tx, notifyPayload.session(sessionId));
          return { ended: problem };
        }
        const token = await repo.findRefreshToken(tx, tokenHash);
        if (!token.usedAt && !token.revokedAt) {
          await repo.markTokenUsed(tx, token.id, t);
        } else {
          // An old token came back. Within the grace window, and if nothing newer
          // has been used, the response was lost (ward Wi-Fi) or two tabs raced:
          // retire the unused successor and issue a fresh one. Otherwise someone
          // else holds a copy: end the session and alert.
          const retiredAt = token.usedAt ?? token.revokedAt;
          const withinGrace = t.getTime() - retiredAt.getTime() <= config.REFRESH_GRACE_SEC * 1000;
          const onlySuperseded = !token.revokedAt || token.revokedReason === "superseded";
          const laterUse = await repo.countTokensUsedAfter(tx, sessionId, retiredAt);
          if (!withinGrace || !onlySuperseded || laterUse > 0) {
            await repo.revokeSession(tx, sessionId, t, "refresh_reuse", { compromised: true });
            await repo.recordSecurityEvent(tx, {
              kind: "refresh_reuse",
              userId,
              sessionId,
              ip,
              detail: { retiredAt: retiredAt.toISOString(), withinGrace, laterUse },
            });
            await notify(tx, notifyPayload.session(sessionId));
            return { compromised: true };
          }
          await repo.supersedeActiveTokens(tx, sessionId, t);
        }
        // Refreshing is not activity: the browser refreshes on its own, so only
        // real requests (authenticate) move lastSeenAt and keep the idle timer open.
        const raw = newRefreshToken();
        await repo.insertRefreshToken(tx, sessionId, hashToken(raw));
        return { session, raw };
      });

      if (result.ended) {
        cache.invalidateSession(sessionId);
        throw ended(result.ended);
      }
      if (result.compromised) {
        cache.invalidateSession(sessionId);
        logger.error({ sessionId, userId }, "refresh token reuse: session ended and marked compromised");
        throw new HttpProblem(401, PROBLEM.SESSION_COMPROMISED, "For your safety this session was ended; please log in again");
      }
      return finishIssue(result.session.user, result.session, result.raw);
    },

    identifySession,

    async logout({ refreshCookies, accessCookies, csrfBinding, ip, requestId }) {
      const { sessionId, userId } = await identifySession({ refreshCookies, accessCookies });
      if (!sessionId) return; // nothing to end; the route still clears cookies
      if (csrfBinding !== csrf.bindingFor(sessionId)) throw csrfMismatch();
      const t = now();
      await withTx(prisma, { userId, requestId }, async (tx) => {
        await repo.lockSession(tx, sessionId);
        await repo.revokeSession(tx, sessionId, t, "logout");
        await repo.recordSecurityEvent(tx, { kind: "logout", userId, sessionId, ip });
        await notify(tx, notifyPayload.session(sessionId));
      });
      cache.invalidateSession(sessionId);
    },

    async logoutAll(principal, { ip, requestId }) {
      const t = now();
      await withTx(prisma, { userId: principal.userId, requestId }, async (tx) => {
        await repo.bumpTokenVersion(tx, principal.userId);
        await repo.revokeAllSessionsOfUser(tx, principal.userId, t, "logout_all");
        await repo.recordSecurityEvent(tx, { kind: "logout_all", userId: principal.userId, sessionId: principal.sessionId, ip });
        await notify(tx, notifyPayload.user(principal.userId));
      });
      cache.invalidateUser(principal.userId);
    },

    async changePassword(principal, { currentPassword, newPassword, ip, userAgent, requestId }) {
      const user = await repo.findUserById(prisma, principal.userId);
      // Same lockout as login: a stolen session must not become a password-guessing oracle.
      if (!(await limiter.reserve(user.username, ip))) {
        await repo.recordSecurityEvent(prisma, { kind: "password_change_blocked", userId: user.id, sessionId: principal.sessionId, ip });
        throw lockedOut();
      }
      if (!(await verifyPassword(user.passwordHash, currentPassword))) {
        await repo.recordSecurityEvent(prisma, { kind: "password_change_failed", userId: user.id, sessionId: principal.sessionId, ip });
        throw problems.validation([{ field: "currentPassword", message: "Current password is incorrect" }]);
      }
      const passwordHash = await hashPassword(newPassword); // outside the transaction
      const t = now();
      await withTx(prisma, { userId: user.id, requestId }, async (tx) => {
        await repo.bumpTokenVersion(tx, user.id, { passwordHash, passwordChangedAt: t, mustChangePassword: false });
        await repo.revokeAllSessionsOfUser(tx, user.id, t, "password_changed");
        await repo.recordSecurityEvent(tx, { kind: "password_changed", userId: user.id, sessionId: principal.sessionId, ip });
        await notify(tx, notifyPayload.user(user.id));
      });
      cache.invalidateUser(user.id);
      await limiter.succeeded(user.username, ip);
      // Every session ended, including this one; this browser gets a fresh one.
      const fresh = await repo.findUserById(prisma, user.id);
      // D6: with two-step login a proof is the password and a code, so the
      // password alone renews nothing: the new session keeps the old one's
      // proof time. Without it the password is the only factor, and the
      // change (which checked it) counts as a fresh proof.
      const proof = fresh.mfa?.enabledAt ? { reauthAt: await repo.sessionReauthAt(prisma, principal.sessionId) } : {};
      return issueSession(fresh, { ip, userAgent, requestId }, "session_after_password_change", proof);
    },

    /** Checks the access token and the live session behind it, for every request. */
    async authenticate(accessToken, { passive = false, requestId } = {}) {
      const claims = await tokens.verifyAccess(accessToken);
      const t = now();
      const load = () => cache.get(claims.sessionId, () => loadPrincipal(claims.sessionId));
      let p = await load();
      let problem = principalProblem(p, claims, t);
      if (problem) {
        // A cached copy can be stale (another API process saw the user's last
        // click), so never end a session on cached data: re-read and re-check.
        cache.invalidateSession(claims.sessionId);
        p = await load();
        problem = principalProblem(p, claims, t);
      }
      if (problem) {
        cache.invalidateSession(claims.sessionId);
        if (p && p.userId === claims.userId && !p.session.revokedAt) {
          await withTx(prisma, { userId: p.userId, requestId }, async (tx) => {
            await repo.revokeSession(tx, claims.sessionId, t, problem);
            await notify(tx, notifyPayload.session(claims.sessionId));
          }).catch((err) => logger.warn({ err }, "could not record session end"));
        }
        throw ended(problem);
      }
      if (!passive && t.getTime() - p.session.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
        await withTx(prisma, { userId: p.userId, requestId }, (tx) => repo.touchSession(tx, claims.sessionId, t));
        p.session.lastSeenAt = t;
      }
      const u = p.session.user;
      return {
        userId: p.userId,
        sessionId: claims.sessionId,
        username: u.username,
        displayName: u.displayName,
        mustChangePassword: u.mustChangePassword,
        // The user's own staff record (null for none): screens hide what
        // nobody may do to their own record (D2).
        staffId: u.staffId ?? null,
        permissions: p.permissions,
        // The enrol gate (authenticate.js): must this user have two-step
        // login (D7), and have they set it up?
        mfaRequired: p.mfaRequired === true,
        mfaEnrolled: Boolean(u.mfa?.enabledAt),
        // For requireRecentAuth: when this session last proved who it is, and
        // the auth clock's time of this check (so tests' clocks apply).
        reauthAt: p.session.reauthAt ?? null,
        authenticatedAt: t,
      };
    },
  };
}
