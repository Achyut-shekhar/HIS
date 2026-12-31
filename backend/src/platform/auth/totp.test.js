// TOTP (RFC 6238), HOTP (RFC 4226), base32 (RFC 4648) and the sealed secret
// (D8), checked against the RFCs' own test vectors. No database.
import { createSecretKey, randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  hotp,
  newTotpSecret,
  openTotpSecret,
  otpauthUri,
  sealTotpSecret,
  TOTP_ISSUER,
  TOTP_SECRET_BYTES,
  TOTP_WINDOW_STEPS,
  TotpSecretError,
  totpCodeForStep,
  totpStep,
  verifyTotp,
} from "./totp.js";

const ascii = (s) => Buffer.from(s, "ascii");
// The RFC 6238 appendix B seeds: 20, 32 and 64 bytes of "1234567890" repeated.
const SEED = {
  sha1: ascii("12345678901234567890"),
  sha256: ascii("12345678901234567890123456789012"),
  sha512: ascii("1234567890123456789012345678901234567890123456789012345678901234"),
};

describe("HOTP (RFC 4226, appendix D)", () => {
  const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  it.each(expected.map((code, count) => [count, code]))("counter %i gives %s", (count, code) => {
    expect(hotp(SEED.sha1, count)).toBe(code);
    expect(hotp(SEED.sha1, BigInt(count))).toBe(code);
  });

  it("refuses a negative, fractional or oversized counter, a bad digit count and an empty secret", () => {
    for (const counter of [-1, 1.5, Number.MAX_SAFE_INTEGER + 2, -1n, 2n ** 64n, "1"]) {
      expect(() => hotp(SEED.sha1, counter)).toThrow(TypeError);
    }
    expect(() => hotp(SEED.sha1, 0, { digits: 5 })).toThrow(TypeError);
    expect(() => hotp(SEED.sha1, 0, { digits: 9 })).toThrow(TypeError);
    expect(() => hotp(Buffer.alloc(0), 0)).toThrow(TypeError);
    expect(() => hotp("12345678901234567890", 0)).toThrow(TypeError);
  });
});

describe("TOTP (RFC 6238, appendix B)", () => {
  // [time in seconds, sha1, sha256, sha512], 8 digits, 30-second steps.
  const vectors = [
    [59, "94287082", "46119246", "90693936"],
    [1111111109, "07081804", "68084774", "25091201"],
    [1111111111, "14050471", "67062674", "99943326"],
    [1234567890, "89005924", "91819424", "93441116"],
    [2000000000, "69279037", "90698825", "38618901"],
    [20000000000, "65353130", "77737706", "47863826"],
  ];

  it.each(vectors)("at %i s: SHA-1 %s, SHA-256 %s, SHA-512 %s", (sec, sha1, sha256, sha512) => {
    const step = totpStep(sec * 1000);
    expect(totpCodeForStep(SEED.sha1, step, { digits: 8, algorithm: "sha1" })).toBe(sha1);
    expect(totpCodeForStep(SEED.sha256, step, { digits: 8, algorithm: "sha256" })).toBe(sha256);
    expect(totpCodeForStep(SEED.sha512, step, { digits: 8, algorithm: "sha512" })).toBe(sha512);
    // The 6-digit code two-step login uses is the last 6 of the 8 (the same truncation, mod 10^6).
    expect(totpCodeForStep(SEED.sha1, step)).toBe(sha1.slice(2));
    expect(verifyTotp(SEED.sha1, sha1.slice(2), { at: new Date(sec * 1000) })).toBe(step);
  });

  it("steps are 30 seconds from 1970: 29.999 s is step 0, 30 s is step 1", () => {
    expect(totpStep(0)).toBe(0);
    expect(totpStep(29_999)).toBe(0);
    expect(totpStep(30_000)).toBe(1);
    expect(totpStep(new Date("2026-12-14T04:30:00Z"))).toBe(Math.floor(Date.parse("2026-12-14T04:30:00Z") / 30_000));
    expect(() => totpStep(-1)).toThrow(TypeError);
    expect(() => totpStep(Number.NaN)).toThrow(TypeError);
  });
});

describe("verifyTotp: the window and replay (D8)", () => {
  const secret = newTotpSecret();
  const at = new Date("2026-12-14T04:30:10Z");
  const now = totpStep(at);
  const codeAt = (offset) => totpCodeForStep(secret, now + offset);

  it("accepts the current step and one either side, not two", () => {
    expect(TOTP_WINDOW_STEPS).toBe(1);
    expect(verifyTotp(secret, codeAt(0), { at })).toBe(now);
    expect(verifyTotp(secret, codeAt(-1), { at })).toBe(now - 1);
    expect(verifyTotp(secret, codeAt(1), { at })).toBe(now + 1);
    // (A code for a step outside the window can equal one inside by chance: 1 in a million.)
    if (![codeAt(-1), codeAt(0), codeAt(1)].includes(codeAt(-2))) expect(verifyTotp(secret, codeAt(-2), { at })).toBeNull();
    if (![codeAt(-1), codeAt(0), codeAt(1)].includes(codeAt(2))) expect(verifyTotp(secret, codeAt(2), { at })).toBeNull();
  });

  it("accepts only a step later than the last accepted one, so a code is never used twice", () => {
    expect(verifyTotp(secret, codeAt(0), { at, lastStep: now - 1 })).toBe(now);
    expect(verifyTotp(secret, codeAt(0), { at, lastStep: now })).toBeNull(); // replay
    expect(verifyTotp(secret, codeAt(-1), { at, lastStep: now })).toBeNull(); // an older code
    expect(verifyTotp(secret, codeAt(1), { at, lastStep: now })).toBe(now + 1);
    expect(verifyTotp(secret, codeAt(1), { at, lastStep: now + 1 })).toBeNull();
    // The stored step comes back from Prisma as a bigint.
    expect(verifyTotp(secret, codeAt(0), { at, lastStep: BigInt(now) })).toBeNull();
    expect(verifyTotp(secret, codeAt(1), { at, lastStep: BigInt(now) })).toBe(now + 1);
  });

  it("refuses anything but six ASCII digits, and another secret's code", () => {
    const code = codeAt(0);
    for (const bad of [undefined, null, 123456, ` ${code}`, `${code} `, code.slice(1), `${code}0`, "abcdef", "\u0661\u0662\u0663\u0664\u0665\u0666"]) {
      expect(verifyTotp(secret, bad, { at })).toBeNull();
    }
    const other = newTotpSecret();
    const mine = [codeAt(-1), codeAt(0), codeAt(1)];
    const theirs = totpCodeForStep(other, now);
    if (!mine.includes(theirs)) expect(verifyTotp(secret, theirs, { at })).toBeNull();
  });
});

describe("base32 (RFC 4648)", () => {
  // RFC 4648 section 10, without and with padding.
  const vectors = [
    ["", ""],
    ["f", "MY"],
    ["fo", "MZXQ"],
    ["foo", "MZXW6"],
    ["foob", "MZXW6YQ"],
    ["fooba", "MZXW6YTB"],
    ["foobar", "MZXW6YTBOI"],
  ];

  it.each(vectors)("%j encodes as %s and decodes back, padded or not", (text, encoded) => {
    expect(base32Encode(ascii(text))).toBe(encoded);
    expect(base32Decode(encoded).toString("ascii")).toBe(text);
    const padded = encoded + "=".repeat((8 - (encoded.length % 8)) % 8);
    expect(base32Decode(padded).toString("ascii")).toBe(text);
  });

  it("the RFC 6238 seed is the familiar authenticator secret", () => {
    expect(base32Encode(SEED.sha1)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  });

  it("a 20-byte secret is 32 characters and round-trips", () => {
    for (let i = 0; i < 50; i++) {
      const bytes = randomBytes(TOTP_SECRET_BYTES);
      const text = base32Encode(bytes);
      expect(text).toMatch(/^[A-Z2-7]{32}$/);
      expect(base32Decode(text).equals(bytes)).toBe(true);
    }
  });

  it("refuses lower case, other characters, impossible lengths, bad padding and non-zero spare bits", () => {
    for (const bad of ["my", "M1", "MY!", "M", "MYA", "MZXW6Y", "MY=", "MY======X", "=MY", "MZ"]) {
      expect(() => base32Decode(bad), bad).toThrow(TypeError);
    }
    expect(() => base32Decode(null)).toThrow(TypeError);
    expect(() => base32Encode("text")).toThrow(TypeError);
  });
});

describe("the sealed secret: AES-256-GCM with the user id as additional data", () => {
  const key = createSecretKey(randomBytes(32));
  const userId = randomUUID();

  it("opens for the same user and key, and never holds the secret in the clear", () => {
    const secret = newTotpSecret();
    const sealed = sealTotpSecret(key, userId, secret);
    expect(sealed.length).toBe(1 + 12 + 16 + TOTP_SECRET_BYTES);
    expect(sealed.includes(secret)).toBe(false);
    expect(openTotpSecret(key, userId, sealed).equals(secret)).toBe(true);
    expect(openTotpSecret(key, userId.toUpperCase(), sealed).equals(secret)).toBe(true); // one id, any case
  });

  it("a fresh IV every time: the same secret seals differently", () => {
    const secret = newTotpSecret();
    expect(sealTotpSecret(key, userId, secret).equals(sealTotpSecret(key, userId, secret))).toBe(false);
  });

  it("a ciphertext copied to another user does not open (AAD binding)", () => {
    const sealed = sealTotpSecret(key, userId, newTotpSecret());
    expect(() => openTotpSecret(key, randomUUID(), sealed)).toThrow(TotpSecretError);
  });

  it("another key, or any changed byte, does not open", () => {
    const secret = newTotpSecret();
    const sealed = sealTotpSecret(key, userId, secret);
    expect(() => openTotpSecret(createSecretKey(randomBytes(32)), userId, sealed)).toThrow(TotpSecretError);
    for (let i = 0; i < sealed.length; i++) {
      const bent = Buffer.from(sealed);
      bent[i] ^= 0x01;
      expect(() => openTotpSecret(key, userId, bent), `byte ${i}`).toThrow(TotpSecretError);
    }
    expect(() => openTotpSecret(key, userId, sealed.subarray(0, 29))).toThrow(TotpSecretError);
    expect(() => openTotpSecret(key, userId, "not bytes")).toThrow(TotpSecretError);
  });

  it("the error names nothing: no secret, no ciphertext, no user id", () => {
    const sealed = sealTotpSecret(key, userId, newTotpSecret());
    const otherUser = randomUUID();
    let caught;
    try {
      openTotpSecret(key, otherUser, sealed);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(TotpSecretError);
    const text = `${caught.message} ${caught.stack} ${JSON.stringify(caught)}`;
    for (const value of [sealed.toString("hex"), sealed.toString("base64"), otherUser, userId]) expect(text).not.toContain(value);
  });

  it("a secret is bound to a user id: anything else is refused before sealing", () => {
    expect(() => sealTotpSecret(key, "someone", newTotpSecret())).toThrow(TypeError);
    expect(() => sealTotpSecret(key, userId, Buffer.alloc(0))).toThrow(TypeError);
  });
});

describe("otpauthUri", () => {
  it("names the issuer GEIMS HIS and the username, with the parameters spelled out", () => {
    const secret = SEED.sha1;
    expect(TOTP_ISSUER).toBe("GEIMS HIS");
    expect(otpauthUri({ secret, username: "it.admin" })).toBe(
      "otpauth://totp/GEIMS%20HIS:it.admin?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=GEIMS%20HIS&algorithm=SHA1&digits=6&period=30",
    );
  });
});
