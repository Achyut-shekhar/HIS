// Recovery codes for two-step login (decision D9): 10 codes of 10 base32
// characters (50 random bits each), shown once as XXXXX-XXXXX, stored only
// as argon2id hashes (the password parameters), each usable once.
// Hashing and checking are slow on purpose: never inside a transaction.
import { randomBytes } from "node:crypto";
import { verify } from "@node-rs/argon2";
import { formatRecoveryCode, RECOVERY_CODE_ALPHABET, RECOVERY_CODE_COUNT, RECOVERY_CODE_LENGTH } from "@his/shared/contracts/auth";
import { hashPassword } from "./passwords.js";

/** One new code in its parsed form (10 upper-case base32 characters, no dash). */
function newCode() {
  // 32 symbols divide 256 evenly, so taking 5 bits of each byte is uniform.
  const bytes = randomBytes(RECOVERY_CODE_LENGTH);
  let code = "";
  for (const b of bytes) code += RECOVERY_CODE_ALPHABET[b & 31];
  return code;
}

/**
 * A new set: { codes, hashes }. `codes` are formatted XXXXX-XXXXX for the one
 * response that shows them; `hashes` are what is stored. Never the same code
 * twice in one set.
 */
export async function newRecoveryCodes(count = RECOVERY_CODE_COUNT) {
  const set = new Set();
  while (set.size < count) set.add(newCode());
  const plain = [...set];
  const hashes = await Promise.all(plain.map((c) => hashPassword(c)));
  return { codes: plain.map(formatRecoveryCode), hashes };
}

/**
 * The id of the stored code `code` (parsed form) matches, or null. `stored`
 * is [{ id, codeHash }] of the user's unused codes. Every hash is checked, so
 * the time taken does not say which one matched.
 */
export async function matchRecoveryCode(stored, code) {
  if (typeof code !== "string" || code.length !== RECOVERY_CODE_LENGTH) return null;
  const results = await Promise.all(stored.map((s) => verify(s.codeHash, code).catch(() => false)));
  const i = results.indexOf(true);
  return i < 0 ? null : stored[i].id;
}
