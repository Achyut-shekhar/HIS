// Signed double-submit CSRF tokens. The token is readable by the web app (it
// echoes it in X-CSRF-Token) but signed with a server secret, so a cookie
// planted by another subdomain fails. After login it is bound to the session
// (through an HMAC of the session id, so the id itself is not exposed).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { PROBLEM } from "@his/shared/problems";
import { readCookies } from "../http/cookies.js";
import { HttpProblem } from "../http/problem.js";
import { COOKIE } from "./cookies.js";

export const CSRF_HEADER = "x-csrf-token";
export const ANON = "anon";
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export function createCsrf(secret) {
  const mac = (s) => createHmac("sha256", secret).update(s).digest("base64url");
  const bindingFor = (sessionId) => (sessionId ? mac(`sid:${sessionId}`).slice(0, 22) : ANON);

  function issue(sessionId) {
    const binding = bindingFor(sessionId);
    const nonce = randomBytes(18).toString("base64url");
    return `${binding}.${nonce}.${mac(`csrf:${binding}.${nonce}`)}`;
  }

  /** The binding of a correctly signed token, or null. */
  function verifyToken(token) {
    const parts = typeof token === "string" ? token.split(".") : [];
    if (parts.length !== 3) return null;
    const [binding, nonce, sig] = parts;
    return safeEqual(sig, mac(`csrf:${binding}.${nonce}`)) ? binding : null;
  }

  /** The binding of a valid header/cookie pair, or null. */
  function check(req) {
    const header = req.get(CSRF_HEADER);
    const cookies = readCookies(req).get(COOKIE.csrf) ?? [];
    if (!header || cookies.length !== 1 || !safeEqual(header, cookies[0])) return null;
    return verifyToken(header);
  }

  // Every cookie-authenticated state-changing request needs a valid pair,
  // whatever its content type. Routes then check the binding matches their session.
  function guard(req, res, next) {
    if (SAFE.has(req.method)) return next();
    const binding = check(req);
    if (!binding) throw new HttpProblem(403, PROBLEM.CSRF_FAILED, "Missing or invalid CSRF token; reload the page");
    res.locals.csrfBinding = binding;
    next();
  }

  return { issue, bindingFor, verifyToken, check, guard };
}

export function csrfMismatch() {
  return new HttpProblem(403, PROBLEM.CSRF_FAILED, "CSRF token does not belong to this session; reload the page");
}
