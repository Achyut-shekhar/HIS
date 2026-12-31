// The journeys' authenticator app: TOTP codes (RFC 6238 over RFC 4226 HOTP,
// HMAC-SHA1, 6 digits, 30-second steps) from a base32 secret, with
// node:crypto only. Written here on its own, never imported from the backend:
// a shared bug would pass both sides. tests/totp.spec.js checks it against
// the RFC 6238 vectors, and the global setup checks it before using it.
//
// The server accepts the current step and one either side, and refuses any
// step not later than the last one it accepted (no replay). So an
// Authenticator remembers the last step it gave a code for, and each new code
// is for the step after it: the current one, or the next one for a second
// login within the same 30 seconds, never more than one step ahead. When even
// that is too far ahead it waits for the clock (polling, never a blind sleep).
//
// Secrets and codes stay in memory: nothing here prints or writes them.
import { createHmac } from "node:crypto";
import { expect } from "@playwright/test";

export const STEP_SEC = 30;
export const DIGITS = 6;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** The bytes of a base32 (RFC 4648) secret; spaces, dashes and "=" padding ignored, any case. */
export function base32Decode(text) {
  const clean = String(text).replace(/[\s=-]+/g, "").toUpperCase();
  const out = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const v = BASE32.indexOf(ch);
    if (v < 0) throw new TypeError("not a base32 secret");
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
      value &= (1 << bits) - 1;
    }
  }
  return Buffer.from(out);
}

/** RFC 4226 HOTP of `counter` under `key` (bytes), `digits` long (RFC 6238 uses 8 in its table). */
export function hotp(key, counter, digits = DIGITS) {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", key).update(message).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, "0");
}

/** The TOTP step at `ms` (Unix milliseconds). */
export const stepAt = (ms) => Math.floor(ms / 1000 / STEP_SEC);
export const stepNow = () => stepAt(Date.now());

/** RFC 6238, Appendix B (SHA1 rows): Unix seconds and the 8-digit code for the ASCII key "12345678901234567890". */
export const RFC6238_SHA1 = Object.freeze([
  [59, "94287082"],
  [1111111109, "07081804"],
  [1111111111, "14050471"],
  [1234567890, "89005924"],
  [2000000000, "69279037"],
  [20000000000, "65353130"],
]);
export const RFC6238_KEY_ASCII = "12345678901234567890";
/** The same key in base32, as an authenticator app is given it. */
export const RFC6238_KEY_BASE32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

/** Throws unless this file reproduces the RFC 6238 vectors (8 digits, and the 6-digit codes the app uses). */
export function assertRfc6238() {
  const key = base32Decode(RFC6238_KEY_BASE32);
  if (!key.equals(Buffer.from(RFC6238_KEY_ASCII, "ascii"))) throw new Error("TOTP helper: base32 decoding is wrong");
  for (const [seconds, code] of RFC6238_SHA1) {
    const step = stepAt(seconds * 1000);
    if (hotp(key, step, 8) !== code || hotp(key, step) !== code.slice(-DIGITS)) {
      throw new Error(`TOTP helper: wrong code for the RFC 6238 vector at ${seconds} s`);
    }
  }
}

/**
 * One person's authenticator app. `lastStep`: the last step a code was
 * accepted for, if known (null: none yet). `waitForStep(step)` resolves once
 * the clock has reached `step`; the default polls with expect.poll, so it
 * runs only inside a test.
 */
export class Authenticator {
  #key;

  constructor(secret, { lastStep = null, waitForStep = pollForStep } = {}) {
    this.#key = base32Decode(secret);
    if (this.#key.length < 10) throw new TypeError("a TOTP secret has at least 80 bits");
    this.lastStep = lastStep;
    this.waitForStep = waitForStep;
    /** Every code this app has given out, for the checks that none reaches an address. */
    this.issued = [];
  }

  /** The code for the step after the last one used: now, or one step ahead; waits for the clock if that is not enough. */
  async nextCode() {
    const now = stepNow();
    const step = this.lastStep === null ? now : Math.max(now, this.lastStep + 1);
    if (step > now + 1) await this.waitForStep(step - 1);
    this.lastStep = step;
    const code = hotp(this.#key, step);
    this.issued.push(code);
    return code;
  }

  /** A well-formed code the server accepts at no step near now (for the wrong-code check); it uses up no step. */
  wrongCode() {
    const now = stepNow();
    const near = new Set([-2, -1, 0, 1, 2].map((d) => hotp(this.#key, now + d)));
    const code = ["000000", "111111", "222222", "333333", "444444", "555555"].find((c) => !near.has(c));
    this.issued.push(code);
    return code;
  }
}

async function pollForStep(step) {
  await expect
    .poll(stepNow, { message: `waiting for TOTP step ${step} (a code may be at most one step ahead)`, timeout: (STEP_SEC + 10) * 1000, intervals: [250] })
    .toBeGreaterThanOrEqual(step);
}
