// Two-step login for the signed-in user (decisions D7 to D9): status,
// enrolment, recovery codes, and the check of a second factor that the login
// second step and re-authentication share. The secret, the codes and the
// recovery codes never reach a log line, an error or a security event's
// detail; the only responses that carry them are enrolment start (the
// secret), enrolment confirm and regeneration (the recovery codes).
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "../http/problem.js";
import { withTx, withTxRetry } from "../db/tx.js";
import * as authRepo from "./auth.repo.js";
import * as repo from "./mfa.repo.js";
import { matchRecoveryCode, newRecoveryCodes } from "./recovery-codes.js";
import { notifyPayload } from "./session-cache.js";
import { base32Encode, newTotpSecret, openTotpSecret, otpauthUri, sealTotpSecret, verifyTotp } from "./totp.js";

/** How long an enrolment may wait for its first code. */
export const ENROL_PENDING_SEC = 600;

export const codeInvalid = () =>
  new HttpProblem(401, PROBLEM.MFA_CODE_INVALID, "That code is not right, or it was already used; try the next one");

const alreadyEnrolled = () =>
  new HttpProblem(409, PROBLEM.CONFLICT, "Two-step login is already set up for this login; IT can reset it");
const enrolmentNotStarted = () =>
  new HttpProblem(409, PROBLEM.CONFLICT, "Setting up two-step login timed out or was not started; start again");
const notEnrolled = () => new HttpProblem(409, PROBLEM.CONFLICT, "Set up two-step login first");

export function createMfaService({ prisma, config, cache, now, notify }) {
  const key = config.TOTP_ENC_KEY;

  /**
   * Checks a TOTP code or a recovery code (parsed forms) against an enrolled
   * user's factor `mfa` (from findMfa). Resolves to null (wrong) or a proof:
   * { method, remaining?, commit(tx) }, where commit records the use (the
   * step as the last one, or the recovery code as used) only if no other
   * request used it first, and resolves to false if one did.
   */
  async function checkSecondFactor(userId, mfa, { code, recoveryCode }, at) {
    if (!mfa?.enabledAt) return null;
    if (code !== undefined) {
      const secret = openTotpSecret(key, userId, mfa.secretEnc);
      const step = verifyTotp(secret, code, { at, lastStep: mfa.lastStep });
      secret.fill(0);
      if (step === null) return null;
      return {
        method: "totp",
        commit: async (tx) => (await repo.advanceLastStep(tx, { userId, secretEnc: mfa.secretEnc, step })) === 1,
      };
    }
    if (recoveryCode !== undefined) {
      const stored = await repo.unusedRecoveryCodes(prisma, userId);
      const id = await matchRecoveryCode(stored, recoveryCode);
      if (!id) return null;
      return {
        method: "recovery_code",
        remaining: stored.length - 1,
        commit: async (tx) => (await repo.useRecoveryCode(tx, { id, userId, at })) === 1,
      };
    }
    return null;
  }

  /** Locks the user's enrolled factor row for this transaction; false if not enrolled. */
  async function lockEnrolled(tx, userId) {
    const rows = await tx.$queryRaw`SELECT user_id FROM user_mfa WHERE user_id = ${userId}::uuid AND enabled_at IS NOT NULL FOR UPDATE`;
    return rows.length === 1;
  }

  return {
    checkSecondFactor,

    /** GET /auth/mfa: { enrolled, required, recoveryCodesLeft }, read fresh. */
    async status(principal) {
      const [mfa, required, left] = await Promise.all([
        repo.findMfa(prisma, principal.userId),
        repo.twoFactorRequired(prisma, principal.userId, now()),
        repo.countUnusedRecoveryCodes(prisma, principal.userId),
      ]);
      const enrolled = Boolean(mfa?.enabledAt);
      return { enrolled, required, recoveryCodesLeft: enrolled ? left : 0 };
    },

    /**
     * The live grants /auth/me shows: [{ code, name, unit: null | { code, name } }],
     * by name then unit. Like the permissions, only grants that count now
     * (R10): a clinical role without a current registration is left out.
     */
    async rolesOf({ userId, staffId = null }) {
      const t = now();
      const grants = await repo.liveGrantsForDisplay(prisma, userId, t);
      const counting = await authRepo.grantsCountingNow(prisma, staffId, grants, t);
      return counting
        .map((g) => ({ code: g.role.code, name: g.role.name, unit: g.unit ? { code: g.unit.code, name: g.unit.name } : null }))
        .sort((a, b) => a.name.localeCompare(b.name) || (a.unit?.code ?? "").localeCompare(b.unit?.code ?? ""));
    },

    /**
     * POST /auth/mfa/enrol/start: a new secret, replacing an unconfirmed one,
     * to be confirmed within ENROL_PENDING_SEC. 409 when already enrolled.
     */
    async enrolStart(principal, { requestId }) {
      const t = now();
      const user = await authRepo.findUserById(prisma, principal.userId);
      if (user.mfa?.enabledAt) throw alreadyEnrolled();
      const secret = newTotpSecret();
      const secretEnc = sealTotpSecret(key, user.id, secret);
      const pendingUntil = new Date(t.getTime() + ENROL_PENDING_SEC * 1000);
      // Two starts at once: the second insert hits the primary key, and the
      // retry replaces the first one's secret instead.
      await withTxRetry(prisma, { userId: user.id, requestId }, async (tx) => {
        if ((await repo.replacePendingMfa(tx, { userId: user.id, secretEnc, pendingUntil })) === 1) return;
        if (await repo.findMfa(tx, user.id)) throw alreadyEnrolled();
        await repo.createPendingMfa(tx, { userId: user.id, secretEnc, pendingUntil });
      });
      const out = { secret: base32Encode(secret), otpauthUri: otpauthUri({ secret, username: user.username }) };
      secret.fill(0);
      return out;
    },

    /**
     * POST /auth/mfa/enrol/confirm: the first code proves the app holds the
     * secret. Enrols (enabledAt, lastStep) and issues the recovery codes
     * (shown once). It is not a re-authentication (D6): the code only proves
     * the phone that was just added, not who is at the keyboard, so the
     * session's reauthAt stays as it was.
     */
    async enrolConfirm(principal, { code }, { ip, requestId }) {
      const t = now();
      const { userId, sessionId } = principal;
      const mfa = await repo.findMfa(prisma, userId);
      if (mfa?.enabledAt) throw alreadyEnrolled();
      if (!mfa || !mfa.pendingUntil || mfa.pendingUntil.getTime() <= t.getTime()) throw enrolmentNotStarted();
      const secret = openTotpSecret(key, userId, mfa.secretEnc);
      const step = verifyTotp(secret, code, { at: t, lastStep: null });
      secret.fill(0);
      if (step === null) {
        await authRepo.recordSecurityEvent(prisma, { kind: "mfa_failed", userId, sessionId, ip, detail: { during: "enrolment", method: "totp" } });
        throw codeInvalid();
      }
      const { codes, hashes } = await newRecoveryCodes(); // slow: before the transaction
      await withTx(prisma, { userId, requestId }, async (tx) => {
        // Only the secret this code was checked against, still unconfirmed and in time.
        if ((await repo.confirmMfa(tx, { userId, secretEnc: mfa.secretEnc, step, at: t })) !== 1) throw enrolmentNotStarted();
        await repo.retireRecoveryCodes(tx, userId, t);
        await repo.insertRecoveryCodes(tx, userId, hashes);
        await authRepo.recordSecurityEvent(tx, { kind: "mfa_enrolled", userId, sessionId, ip });
        // Every session of this user (the enrol gate) is reloaded.
        await notify(tx, notifyPayload.user(userId));
      });
      cache.invalidateUser(userId);
      return { recoveryCodes: codes };
    },

    /** POST /auth/mfa/recovery-codes (behind requireRecentAuth): a new set; the old one is retired. */
    async regenerateRecoveryCodes(principal, { ip, requestId }) {
      const t = now();
      const { userId, sessionId } = principal;
      const mfa = await repo.findMfa(prisma, userId);
      if (!mfa?.enabledAt) throw notEnrolled();
      const { codes, hashes } = await newRecoveryCodes();
      await withTx(prisma, { userId, requestId }, async (tx) => {
        // One regeneration at a time per user, and only while enrolled.
        if (!(await lockEnrolled(tx, userId))) throw notEnrolled();
        const retired = await repo.retireRecoveryCodes(tx, userId, t);
        await repo.insertRecoveryCodes(tx, userId, hashes);
        await authRepo.recordSecurityEvent(tx, { kind: "recovery_codes_regenerated", userId, sessionId, ip, detail: { retired, issued: hashes.length } });
      });
      return { recoveryCodes: codes };
    },
  };
}
