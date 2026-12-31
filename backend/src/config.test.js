// Configuration is checked once at start-up; a bad value stops the server.
import { generateKeyPairSync, KeyObject, randomBytes } from "node:crypto";
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { loadConfig, TOTP_KEY_BYTES } from "./config.js";

const der = (key) => key.export({ type: "pkcs8", format: "der" }).toString("base64");
const totpKey = () => randomBytes(TOTP_KEY_BYTES).toString("base64");
const base = {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://u:p@localhost:5432/x",
  JWT_PRIVATE_KEY: der(generateKeyPairSync("ed25519").privateKey),
  CSRF_SECRET: "x".repeat(43),
  TOTP_ENC_KEY: totpKey(),
};

/** The message loadConfig throws for `env`, or null. */
function failure(env) {
  try {
    loadConfig(env);
    return null;
  } catch (err) {
    return err.message;
  }
}

describe("loadConfig", () => {
  it("needs only the private key and the CSRF secret for tokens", () => {
    const config = loadConfig(base);
    expect(config).toMatchObject({ JWT_ISSUER: "his-api", JWT_AUDIENCE: "his-web" });
    expect(config).not.toHaveProperty("JWT_PUBLIC_KEY");
    expect(config).not.toHaveProperty("JWT_KID");
  });

  it.each([
    ["missing", undefined],
    ["not base64 DER", "not-a-key"],
    ["an RSA key", der(generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey)],
    ["an EC P-256 key", der(generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey)],
  ])("refuses a JWT_PRIVATE_KEY that is %s", (_, value) => {
    expect(() => loadConfig({ ...base, JWT_PRIVATE_KEY: value })).toThrow(/JWT_PRIVATE_KEY/);
  });

  it("never echoes a value in its error", () => {
    const secret = "short-secret-value";
    const message = failure({ ...base, CSRF_SECRET: secret });
    expect(message).toMatch(/CSRF_SECRET/);
    expect(message).not.toContain(secret);
  });
});

describe("TOTP_ENC_KEY", () => {
  it("is 32 bytes of base64, kept as an AES-256 key object that never prints its bytes", () => {
    const value = totpKey();
    const { TOTP_ENC_KEY: key } = loadConfig({ ...base, TOTP_ENC_KEY: value });
    expect(key).toBeInstanceOf(KeyObject);
    expect(key.type).toBe("secret");
    expect(key.symmetricKeySize).toBe(32);
    expect(key.export().toString("base64")).toBe(value);
    // Logged by mistake, the config shows the key's type and size, never the key.
    const raw = Buffer.from(value, "base64");
    for (const shown of [inspect(key), JSON.stringify(key), String(key), inspect(loadConfig({ ...base, TOTP_ENC_KEY: value }))]) {
      expect(shown).not.toContain(value);
      expect(shown).not.toContain(raw.toString("hex"));
    }
  });

  const truncated = () => totpKey().slice(0, 40);
  const nonCanonical = () => `${totpKey().slice(0, 42)}B=`; // the last character's unused bits are set
  it.each([
    ["missing", () => undefined],
    ["empty", () => ""],
    ["16 bytes (AES-128)", () => randomBytes(16).toString("base64")],
    ["31 bytes", () => randomBytes(31).toString("base64")],
    ["33 bytes", () => randomBytes(33).toString("base64")],
    ["64 bytes", () => randomBytes(64).toString("base64")],
    ["truncated", truncated],
    ["without its padding", () => totpKey().slice(0, 43)],
    ["base64url", () => randomBytes(32).toString("base64url")],
    ["hex (64 characters)", () => randomBytes(32).toString("hex")],
    ["with surrounding spaces", () => ` ${totpKey()} `],
    ["with a line break", () => `${totpKey().slice(0, 20)}\n${totpKey().slice(20)}`],
    ["non-canonical base64", nonCanonical],
    ["a passphrase", () => "correct horse battery staple and more words"],
  ])("refuses a key that is %s, naming the variable and never the value", (_label, make) => {
    const value = make();
    const message = failure({ ...base, TOTP_ENC_KEY: value });
    expect(message).toMatch(/^Invalid configuration: TOTP_ENC_KEY \(must be /);
    if (value) {
      expect(message).not.toContain(value.trim());
      expect(message).not.toContain(value.trim().slice(0, 12));
    }
  });

  it("is required: a config without it fails at start-up", () => {
    const { TOTP_ENC_KEY: _omitted, ...rest } = base;
    expect(failure(rest)).toMatch(/TOTP_ENC_KEY/);
  });
});

describe("PACS_VIEWER_URL_TEMPLATE (radiology)", () => {
  it("is optional: unset or empty means no viewer address", () => {
    expect(loadConfig(base).PACS_VIEWER_URL_TEMPLATE).toBeUndefined();
    expect(loadConfig({ ...base, PACS_VIEWER_URL_TEMPLATE: "   " }).PACS_VIEWER_URL_TEMPLATE).toBeUndefined();
  });

  it("accepts an https address with {accession} in its path or query", () => {
    const a = "https://pacs.example.org/viewer?accession={accession}";
    expect(loadConfig({ ...base, PACS_VIEWER_URL_TEMPLATE: a }).PACS_VIEWER_URL_TEMPLATE).toBe(a);
    const b = "https://pacs.example.org/study/{accession}";
    expect(loadConfig({ ...base, PACS_VIEWER_URL_TEMPLATE: ` ${b} ` }).PACS_VIEWER_URL_TEMPLATE).toBe(b);
  });

  it.each([
    ["plain http", "http://pacs.example.org/v?a={accession}"],
    ["a script address", "javascript:alert({accession})"],
    ["credentials in the address", "https://user:pw@pacs.example.org/v?a={accession}"],
    ["no placeholder", "https://pacs.example.org/viewer"],
    ["the placeholder in the host", "https://{accession}.example.org/v"],
    ["not an address", "not a url {accession}"],
  ])("stops start-up for %s", (_label, value) => {
    expect(failure({ ...base, PACS_VIEWER_URL_TEMPLATE: value })).toContain("PACS_VIEWER_URL_TEMPLATE");
  });
});

describe("the worker settings (slice 17)", () => {
  it("have defaults, and an empty MAINT_DATABASE_URL counts as missing", () => {
    const config = loadConfig({ ...base, MAINT_DATABASE_URL: "  " });
    expect(config).toMatchObject({
      MAINT_DATABASE_URL: undefined,
      WORKER_DB_POOL_MAX: 4,
      WORKER_BOSS_POOL_MAX: 4,
      WORKER_MAINT_POOL_MAX: 2,
      JOB_LEASE_SEC: 120,
      JOB_HEARTBEAT_SEC: 30,
      JOB_EXPIRE_SEC: 3600,
      PURGE_BATCH_SIZE: 5000,
      WORKER_STOP_SEC: 30,
    });
    expect(loadConfig({ ...base, MAINT_DATABASE_URL: "postgresql://his_maint:x@localhost/db" }).MAINT_DATABASE_URL).toBe("postgresql://his_maint:x@localhost/db");
  });

  it("refuse a heartbeat that cannot fit three times in the lease, and silly pool sizes", () => {
    expect(failure({ ...base, JOB_LEASE_SEC: "60", JOB_HEARTBEAT_SEC: "30" })).toMatch(/JOB_HEARTBEAT_SEC/);
    expect(failure({ ...base, WORKER_BOSS_POOL_MAX: "1" })).toMatch(/WORKER_BOSS_POOL_MAX/);
    expect(failure({ ...base, PURGE_BATCH_SIZE: "5" })).toMatch(/PURGE_BATCH_SIZE/);
    expect(failure({ ...base, WORKER_MAINT_POOL_MAX: "50" })).toMatch(/WORKER_MAINT_POOL_MAX/);
  });

  it("never print the maintenance login in an error about another field", () => {
    const message = failure({ ...base, MAINT_DATABASE_URL: "postgresql://his_maint:s3cret@localhost/db", PORT: "x" });
    expect(message).not.toContain("s3cret");
  });
});

describe("PATIENT_PUBLIC_URL (slice 35)", () => {
  it("defaults, trims a trailing slash and refuses a login, query, fragment or other scheme", () => {
    expect(loadConfig(base).PATIENT_PUBLIC_URL).toBe("http://localhost:5175");
    expect(loadConfig({ ...base, PATIENT_PUBLIC_URL: "https://feedback.example.org/" }).PATIENT_PUBLIC_URL).toBe("https://feedback.example.org");
    for (const bad of ["ftp://x.org", "https://u:p@x.org", "https://x.org/?a=1", "https://x.org/#t=1", "not a url"]) {
      expect(failure({ ...base, PATIENT_PUBLIC_URL: bad }), bad).not.toBeNull();
    }
  });
});
