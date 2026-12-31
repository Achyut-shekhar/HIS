// The journeys' own authenticator (support/totp.js) against RFC 6238,
// Appendix B: the SHA1 rows, the 20-byte ASCII key "12345678901234567890"
// (given to the helper in base32, as an app is). No browser.
import { expect, test } from "@playwright/test";
import { assertRfc6238, Authenticator, base32Decode, DIGITS, hotp, RFC6238_KEY_ASCII, RFC6238_KEY_BASE32, RFC6238_SHA1, stepAt } from "../support/totp.js";

test("TOTP helper: RFC 6238 SHA1 vectors (59 s -> 287082), base32 decoding and step choice", async () => {
  const key = base32Decode(RFC6238_KEY_BASE32);
  expect(key.equals(Buffer.from(RFC6238_KEY_ASCII, "ascii"))).toBe(true);
  expect(base32Decode("gezd gnbv-gy3t qojq gezd gnbv gy3t qojq")).toEqual(key); // as typed from a screen
  expect(hotp(key, stepAt(59_000))).toBe("287082");
  for (const [seconds, code] of RFC6238_SHA1) {
    expect(hotp(key, stepAt(seconds * 1000), 8), `${seconds} s`).toBe(code);
    expect(hotp(key, stepAt(seconds * 1000), DIGITS), `${seconds} s`).toBe(code.slice(-DIGITS));
  }
  expect(() => assertRfc6238()).not.toThrow();
  expect(() => base32Decode("GEZD1")).toThrow(); // 1 is not base32

  // A second code within the same step is for the next step, never the same one.
  const waited = [];
  const app = new Authenticator(RFC6238_KEY_BASE32, { waitForStep: async (s) => waited.push(s) });
  const first = await app.nextCode();
  const step = app.lastStep;
  const second = await app.nextCode();
  expect(app.lastStep).toBe(step + 1);
  expect(second).not.toBe(first);
  // A third would be two steps ahead: it waits for the clock first.
  await app.nextCode();
  expect(app.lastStep).toBe(step + 2);
  expect(waited.length === 0 || waited[0] >= step + 1).toBe(true);
  expect(app.wrongCode()).toMatch(/^\d{6}$/);
});
