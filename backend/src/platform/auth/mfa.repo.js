// Prisma queries for two-step login: the sealed secret (user_mfa), recovery
// codes and login challenges. Only the auth feature uses these. Every write
// that must not be repeated is a compare-and-set (a WHERE on the state it
// expects) and answers how many rows it changed: 0 means another request got
// there first, and the caller refuses.

const mfaSelect = { userId: true, secretEnc: true, enabledAt: true, lastStep: true, pendingUntil: true };

export function findMfa(db, userId) {
  return db.userMfa.findUnique({ where: { userId }, select: mfaSelect });
}

/** A first, unconfirmed secret for a user who has no row yet. */
export function createPendingMfa(tx, { userId, secretEnc, pendingUntil }) {
  return tx.userMfa.create({ data: { userId, secretEnc, pendingUntil }, select: { userId: true } });
}

/** Replaces an unconfirmed secret (never a confirmed one). Resolves to the rows changed. */
export async function replacePendingMfa(tx, { userId, secretEnc, pendingUntil }) {
  const { count } = await tx.userMfa.updateMany({
    where: { userId, enabledAt: null },
    data: { secretEnc, pendingUntil, lastStep: null },
  });
  return count;
}

/**
 * Confirms the pending secret the code was checked against: still unconfirmed,
 * still the same ciphertext, and its time not run out. Resolves to the rows changed.
 */
export async function confirmMfa(tx, { userId, secretEnc, step, at }) {
  return tx.$executeRaw`
    UPDATE user_mfa SET enabled_at = ${at}, last_step = ${BigInt(step)}, pending_until = NULL
     WHERE user_id = ${userId}::uuid AND enabled_at IS NULL AND secret_enc = ${secretEnc} AND pending_until > ${at}`;
}

/**
 * Records `step` as the last accepted time step, only if it is later than the
 * stored one and the user is still enrolled with the same secret (no replay,
 * even by two requests at once). Resolves to the rows changed.
 */
export async function advanceLastStep(tx, { userId, secretEnc, step }) {
  return tx.$executeRaw`
    UPDATE user_mfa SET last_step = ${BigInt(step)}
     WHERE user_id = ${userId}::uuid AND enabled_at IS NOT NULL AND secret_enc = ${secretEnc}
       AND (last_step IS NULL OR last_step < ${BigInt(step)})`;
}

// ---- Recovery codes

export function unusedRecoveryCodes(db, userId) {
  return db.userRecoveryCode.findMany({ where: { userId, usedAt: null }, select: { id: true, codeHash: true } });
}

export function countUnusedRecoveryCodes(db, userId) {
  return db.userRecoveryCode.count({ where: { userId, usedAt: null } });
}

/** Marks one code used, if it still is unused. Resolves to the rows changed. */
export async function useRecoveryCode(tx, { id, userId, at }) {
  const { count } = await tx.userRecoveryCode.updateMany({ where: { id, userId, usedAt: null }, data: { usedAt: at } });
  return count;
}

/** Retires every unused code of a user (a new set replaces them; nothing is deleted). */
export async function retireRecoveryCodes(tx, userId, at) {
  const { count } = await tx.userRecoveryCode.updateMany({ where: { userId, usedAt: null }, data: { usedAt: at } });
  return count;
}

export function insertRecoveryCodes(tx, userId, hashes) {
  return tx.userRecoveryCode.createMany({ data: hashes.map((codeHash) => ({ userId, codeHash })) });
}

// ---- Login challenges

const challengeSelect = { id: true, userId: true, expiresAt: true, attempts: true, consumedAt: true };

export function createChallenge(tx, { tokenHash, userId, ip, expiresAt }) {
  return tx.loginChallenge.create({ data: { tokenHash, userId, ip: ip ?? null, expiresAt }, select: challengeSelect });
}

export function findChallenge(db, tokenHash) {
  return db.loginChallenge.findUnique({ where: { tokenHash }, select: challengeSelect });
}

/**
 * Takes one code attempt on a live challenge before the code is checked, so
 * parallel guesses cannot exceed the limit. Resolves to the attempt number
 * (1 to maxAttempts), or null when the challenge is used, expired or spent.
 */
export async function claimChallengeAttempt(tx, { id, at, maxAttempts }) {
  const { count } = await tx.loginChallenge.updateMany({
    where: { id, consumedAt: null, expiresAt: { gt: at }, attempts: { lt: maxAttempts } },
    data: { attempts: { increment: 1 } },
  });
  if (count !== 1) return null;
  const row = await tx.loginChallenge.findUnique({ where: { id }, select: { attempts: true } });
  return row.attempts;
}

/** Ends a challenge (used, or killed by its last failure). Resolves to the rows changed. */
export async function endChallenge(tx, { id, at }) {
  const { count } = await tx.loginChallenge.updateMany({ where: { id, consumedAt: null }, data: { consumedAt: at } });
  return count;
}

// ---- Who must have two-step login, and what the user holds

/** Live (unrevoked, unexpired at `now`) grants, with what /auth/me shows of each. */
export function liveGrantsForDisplay(db, userId, now) {
  return db.userRole.findMany({
    where: { userId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    select: { role: { select: { code: true, name: true, requiredProfession: true } }, unit: { select: { code: true, name: true } } },
  });
}

/** Whether the user holds a live grant of a role that requires two-step login. */
export async function twoFactorRequired(db, userId, now) {
  const n = await db.userRole.count({
    where: { userId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], role: { requiresTwoFactor: true } },
  });
  return n > 0;
}

/** Sets when this session last proved who it is. Resolves to the rows changed (0: the session has ended). */
export async function setReauthAt(tx, sessionId, at) {
  const { count } = await tx.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { reauthAt: at } });
  return count;
}

/**
 * Takes away a user's two-step login (the admin reset): the secret stops
 * counting (enabledAt, lastStep and pendingUntil cleared, so the user must
 * start enrolment again), every unused recovery code is retired, and every
 * live login challenge ends. Nothing is deleted. The caller ends the user's
 * sessions and sends the NOTIFY (D5) in the same transaction.
 * Resolves to { hadTwoStep, retiredCodes, endedChallenges }.
 */
export async function resetTwoStepLogin(tx, { userId, at }) {
  const enrolled = await tx.userMfa.count({ where: { userId, enabledAt: { not: null } } });
  await tx.userMfa.updateMany({ where: { userId }, data: { enabledAt: null, lastStep: null, pendingUntil: null } });
  const retiredCodes = await retireRecoveryCodes(tx, userId, at);
  const { count: endedChallenges } = await tx.loginChallenge.updateMany({ where: { userId, consumedAt: null }, data: { consumedAt: at } });
  return { hadTwoStep: enrolled === 1, retiredCodes, endedChallenges };
}
