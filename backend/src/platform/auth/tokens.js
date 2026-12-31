// Access tokens (signed JWT, 10 minutes) and refresh tokens (opaque, random,
// stored only as a SHA-256). Permissions are never put in the token: they are
// loaded on the server for every request.
import { createHash, createPrivateKey, createPublicKey, randomBytes, randomUUID } from "node:crypto";
import { SignJWT, compactVerify, errors, jwtVerify } from "jose";
import { PROBLEM } from "@his/shared/problems";
import { problems } from "../http/problem.js";

const ALG = "EdDSA"; // Ed25519; the only algorithm accepted
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function newRefreshToken() {
  return randomBytes(32).toString("base64url");
}

export function hashToken(raw) {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

/**
 * The key id: the RFC 7638 thumbprint of the public key, so it is derived from
 * the key itself instead of being one more setting. A new key gets a new id,
 * which is what key rotation will look tokens up by.
 */
export function keyIdFor(publicKey) {
  const { crv, kty, x } = publicKey.export({ format: "jwk" });
  // RFC 7638: the required members in lexicographic order, no whitespace.
  return createHash("sha256").update(JSON.stringify({ crv, kty, x })).digest("base64url");
}

export function createTokenService(config, now = () => new Date()) {
  const privateKey = createPrivateKey({ key: Buffer.from(config.JWT_PRIVATE_KEY, "base64"), format: "der", type: "pkcs8" });
  // Derived, not configured: a process that only verifies (the planned worker)
  // will be given the public key alone when it exists.
  const publicKey = createPublicKey(privateKey);
  const kid = keyIdFor(publicKey);
  const verifyOpts = { algorithms: [ALG], issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE };

  function checkClaims(payload) {
    if (!UUID.test(payload.sub ?? "") || !UUID.test(payload.sid ?? "") || !Number.isInteger(payload.tv)) {
      throw problems.unauthorized(PROBLEM.INVALID_TOKEN, "Invalid access token");
    }
    return { userId: payload.sub, sessionId: payload.sid, tokenVersion: payload.tv, expiresAt: payload.exp };
  }

  return {
    keyId: kid,

    async signAccess({ userId, sessionId, tokenVersion }) {
      const iat = Math.floor(now().getTime() / 1000);
      const exp = iat + config.ACCESS_TOKEN_TTL_SEC;
      const token = await new SignJWT({ sid: sessionId, tv: tokenVersion })
        .setProtectedHeader({ alg: ALG, kid, typ: "JWT" })
        .setSubject(userId)
        .setIssuer(config.JWT_ISSUER)
        .setAudience(config.JWT_AUDIENCE)
        .setIssuedAt(iat)
        .setExpirationTime(exp)
        .setJti(randomUUID())
        .sign(privateKey);
      return { token, expiresAt: new Date(exp * 1000) };
    },

    /** Verifies signature, algorithm, issuer, audience and expiry. */
    async verifyAccess(token) {
      try {
        const { payload } = await jwtVerify(token, publicKey, {
          ...verifyOpts,
          currentDate: now(),
          clockTolerance: 5,
          requiredClaims: ["sub", "sid", "tv", "exp", "iat"],
        });
        return checkClaims(payload);
      } catch (err) {
        if (err instanceof errors.JWTExpired) throw problems.unauthorized(PROBLEM.TOKEN_EXPIRED, "Access token expired");
        if (err?.status === 401) throw err;
        throw problems.unauthorized(PROBLEM.INVALID_TOKEN, "Invalid access token");
      }
    },

    /** Signature, issuer and audience only, ignoring expiry: used by logout. */
    async identifyAccess(token) {
      try {
        const { payload } = await compactVerify(token, publicKey, { algorithms: [ALG] });
        const claims = JSON.parse(new TextDecoder().decode(payload));
        if (claims.iss !== config.JWT_ISSUER || claims.aud !== config.JWT_AUDIENCE) return null;
        return checkClaims(claims);
      } catch {
        return null;
      }
    },
  };
}
