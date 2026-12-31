// Two-step login codes (decision D8): TOTP (RFC 6238) over HOTP (RFC 4226),
// HMAC-SHA1, 6 digits, 30-second steps, the current step and one either side
// accepted, and only a step later than the last one accepted (no replay).
// Each user's secret is stored encrypted with AES-256-GCM under TOTP_ENC_KEY,
// the user id bound in as additional data, so a ciphertext copied to another
// user's row fails to decrypt. node:crypto only: no TOTP package.
//
// Nothing here logs, and no error message carries a secret, a code or a
// ciphertext.
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { TOTP_DIGITS, TOTP_STEP_SEC } from "@his/shared/contracts/auth";

/** Bytes in a new secret (160 bits, the RFC 4226 recommendation for SHA-1). */
export const TOTP_SECRET_BYTES = 20;
/** Steps accepted either side of the current one (clock drift between phone and server). */
export const TOTP_WINDOW_STEPS = 1;
/** What the authenticator app shows as the account's issuer. */
export const TOTP_ISSUER = "GEIMS HIS";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const DIGITS_RE = new RegExp(`^[0-9]{${TOTP_DIGITS}}$`);

// ---- Base32 (RFC 4648), as authenticator apps expect the secret.

/** RFC 4648 base32 of bytes, upper-case, without "=" padding. */
export function base32Encode(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError("base32Encode needs bytes");
  let out = "";
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1; // keep only the bits not yet written
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/**
 * The bytes of an RFC 4648 base32 string: upper-case A-Z and 2-7, optionally
 * "=" padded to a multiple of 8. Strict: a length no encoding produces, a
 * character outside the alphabet, or unused trailing bits that are not zero
 * all throw, so one secret has one spelling.
 */
export function base32Decode(text) {
  if (typeof text !== "string") throw new TypeError("base32Decode needs a string");
  let body = text;
  if (body.includes("=")) {
    if (body.length % 8 !== 0 || !/^[A-Z2-7]*=+$/.test(body)) throw new TypeError("not base32");
    body = body.replace(/=+$/, "");
  }
  if (!/^[A-Z2-7]*$/.test(body) || [1, 3, 6].includes(body.length % 8)) throw new TypeError("not base32");
  const out = [];
  let bits = 0;
  let value = 0;
  for (const ch of body) {
    value = (value << 5) | BASE32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  if (value !== 0) throw new TypeError("not base32");
  return Buffer.from(out);
}

// ---- HOTP and TOTP

/**
 * RFC 4226 HOTP: the `digits`-digit code for `counter` (a non-negative safe
 * integer or bigint), with HMAC-`algorithm` (sha1 for two-step login; sha256
 * and sha512 only so the RFC 6238 test vectors can be checked).
 */
export function hotp(secret, counter, { digits = TOTP_DIGITS, algorithm = "sha1" } = {}) {
  if (!(secret instanceof Uint8Array) || secret.length === 0) throw new TypeError("hotp needs a secret");
  if (!Number.isInteger(digits) || digits < 6 || digits > 8) throw new TypeError("hotp digits must be 6 to 8");
  const c = typeof counter === "bigint" ? counter : Number.isSafeInteger(counter) ? BigInt(counter) : -1n;
  if (c < 0n || c > 0xffffffffffffffffn) throw new TypeError("hotp counter must be a non-negative 64-bit integer");
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(c);
  const mac = createHmac(algorithm, secret).update(msg).digest();
  // Dynamic truncation: 4 bytes at the offset the last nibble names, top bit cleared.
  const offset = mac[mac.length - 1] & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, "0");
}

/** The TOTP time step of an instant (a Date or epoch milliseconds): 30-second periods since 1970. */
export function totpStep(at) {
  const ms = at instanceof Date ? at.getTime() : at;
  if (!Number.isFinite(ms) || ms < 0) throw new TypeError("totpStep needs an instant from 1970");
  return Math.floor(ms / 1000 / TOTP_STEP_SEC);
}

/** The code for a time step (as an authenticator app shows it during that step). */
export function totpCodeForStep(secret, step, options) {
  return hotp(secret, step, options);
}

function sameCode(a, b) {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Checks a typed code at instant `at`. Answers the time step it matches, or
 * null. Accepted: the current step and TOTP_WINDOW_STEPS either side, and
 * only a step later than `lastStep` (the last accepted, null for none), so a
 * code (or an older one) can never be used twice. Every candidate step is
 * computed and compared in constant time, whatever matches.
 */
export function verifyTotp(secret, code, { at, lastStep = null }) {
  if (typeof code !== "string" || !DIGITS_RE.test(code)) return null;
  const current = totpStep(at);
  const floor = lastStep === null || lastStep === undefined ? -1 : Number(lastStep);
  let matched = null;
  for (let step = current - TOTP_WINDOW_STEPS; step <= current + TOTP_WINDOW_STEPS; step++) {
    if (step < 0) continue;
    const ok = sameCode(totpCodeForStep(secret, step), code);
    if (ok && step > floor && matched === null) matched = step;
  }
  return matched;
}

/** A new random secret (TOTP_SECRET_BYTES bytes). */
export function newTotpSecret() {
  return randomBytes(TOTP_SECRET_BYTES);
}

/**
 * The otpauth:// URI authenticator apps read from a QR code (Key Uri Format):
 * label "issuer:username", the secret in base32 without padding, and the
 * parameters spelled out so no app guesses them.
 */
export function otpauthUri({ secret, username, issuer = TOTP_ISSUER }) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(username)}`;
  const params = [
    `secret=${base32Encode(secret)}`,
    `issuer=${encodeURIComponent(issuer)}`,
    "algorithm=SHA1",
    `digits=${TOTP_DIGITS}`,
    `period=${TOTP_STEP_SEC}`,
  ];
  return `otpauth://totp/${label}?${params.join("&")}`;
}

// ---- The stored secret: AES-256-GCM, the user id as additional data.
// Layout: version (1 byte) | IV (12) | tag (16) | ciphertext (as long as the secret).

const SEALED_VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = 1 + IV_BYTES + TAG_BYTES;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Thrown when a stored secret cannot be opened (wrong key, another user's row, damage). Says nothing more. */
export class TotpSecretError extends Error {
  constructor() {
    super("the stored two-step login secret could not be decrypted");
    this.name = "TotpSecretError";
  }
}

function aadFor(userId) {
  if (typeof userId !== "string" || !UUID.test(userId)) throw new TypeError("a two-step login secret is bound to a user id (a UUID)");
  // The version is bound too, so a ciphertext cannot be relabelled as another layout.
  return Buffer.from(`his:user_mfa:v${SEALED_VERSION}:${userId.toLowerCase()}`, "utf8");
}

/** Encrypts `secret` for `userId` under `key` (a 32-byte KeyObject or Buffer). */
export function sealTotpSecret(key, userId, secret) {
  if (!(secret instanceof Uint8Array) || secret.length === 0) throw new TypeError("sealTotpSecret needs the secret's bytes");
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aadFor(userId));
  const ciphertext = Buffer.concat([cipher.update(secret), cipher.final()]);
  return Buffer.concat([Buffer.from([SEALED_VERSION]), iv, cipher.getAuthTag(), ciphertext]);
}

/** The secret sealed for `userId`, or TotpSecretError. */
export function openTotpSecret(key, userId, sealed) {
  const aad = aadFor(userId);
  if (!(sealed instanceof Uint8Array) || sealed.length <= HEADER_BYTES || sealed[0] !== SEALED_VERSION) {
    throw new TotpSecretError();
  }
  const buf = Buffer.from(sealed);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(1, 1 + IV_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAAD(aad);
    decipher.setAuthTag(buf.subarray(1 + IV_BYTES, HEADER_BYTES));
    return Buffer.concat([decipher.update(buf.subarray(HEADER_BYTES)), decipher.final()]);
  } catch {
    throw new TotpSecretError();
  }
}
