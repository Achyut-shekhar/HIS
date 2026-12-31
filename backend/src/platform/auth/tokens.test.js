// The token service derives everything from the one private key.
import { createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { calculateJwkThumbprint, exportJWK, SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { createTokenService, keyIdFor } from "./tokens.js";

const newKey = () => generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
const config = (overrides = {}) => ({
  JWT_PRIVATE_KEY: newKey(),
  JWT_ISSUER: "his-api",
  JWT_AUDIENCE: "his-web",
  ACCESS_TOKEN_TTL_SEC: 600,
  ...overrides,
});
const ids = { userId: "4e6f11f8-7568-4f99-a722-9781243261c1", sessionId: "9b2c1d3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e", tokenVersion: 0 };
const header = (token) => JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString());

describe("token service", () => {
  it("signs with a key id that is the RFC 7638 thumbprint of the derived public key", async () => {
    const cfg = config();
    const tokens = createTokenService(cfg);
    const publicKey = createPublicKey(createPrivateKey({ key: Buffer.from(cfg.JWT_PRIVATE_KEY, "base64"), format: "der", type: "pkcs8" }));
    const expected = await calculateJwkThumbprint(await exportJWK(publicKey), "sha256");
    expect(keyIdFor(publicKey)).toBe(expected);
    expect(tokens.keyId).toBe(expected);
    const { token } = await tokens.signAccess(ids);
    expect(header(token)).toMatchObject({ alg: "EdDSA", kid: expected, typ: "JWT" });
  });

  it("verifies its own tokens with the derived public key", async () => {
    const tokens = createTokenService(config());
    const { token } = await tokens.signAccess(ids);
    await expect(tokens.verifyAccess(token)).resolves.toMatchObject({ userId: ids.userId, sessionId: ids.sessionId, tokenVersion: 0 });
  });

  it("gives a different key a different key id", () => {
    expect(createTokenService(config()).keyId).not.toBe(createTokenService(config()).keyId);
  });

  it("rejects a token signed by any other key", async () => {
    const ours = createTokenService(config());
    const { token } = await createTokenService(config()).signAccess(ids);
    await expect(ours.verifyAccess(token)).rejects.toMatchObject({ code: "invalid_token" });
    await expect(ours.identifyAccess(token)).resolves.toBeNull();
  });

  it("rejects a token for another issuer or audience, even with the right key", async () => {
    const cfg = config();
    const ours = createTokenService(cfg);
    for (const other of [{ JWT_ISSUER: "someone-else" }, { JWT_AUDIENCE: "patient-portal" }]) {
      const { token } = await createTokenService({ ...cfg, ...other }).signAccess(ids);
      await expect(ours.verifyAccess(token)).rejects.toMatchObject({ code: "invalid_token" });
      await expect(ours.identifyAccess(token)).resolves.toBeNull();
    }
  });

  it("accepts only EdDSA, so a token re-signed with HMAC is refused", async () => {
    const ours = createTokenService(config());
    const forged = await new SignJWT({ sid: ids.sessionId, tv: 0 })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(ids.userId)
      .setIssuer("his-api")
      .setAudience("his-web")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode("a guessed shared secret of decent length"));
    await expect(ours.verifyAccess(forged)).rejects.toMatchObject({ code: "invalid_token" });
  });
});
