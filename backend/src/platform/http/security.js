// Request plumbing shared by every route: request ids, security headers,
// no-store caching and the origin check for state-changing requests.
import { randomUUID } from "node:crypto";
import helmet from "helmet";
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "./problem.js";

export function requestId(req, res, next) {
  const id = randomUUID();
  res.locals.requestId = id;
  res.setHeader("X-Request-Id", id);
  next();
}

export const securityHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
  },
  crossOriginResourcePolicy: { policy: "same-origin" },
  referrerPolicy: { policy: "no-referrer" },
});

// Patient data must never sit in a browser or proxy cache on a shared PC.
export function noStore(req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  next();
}

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

// Second CSRF layer next to SameSite=Strict and the signed token: browsers say
// where a request came from. Requests without these headers (curl, tests,
// machines) still need the CSRF token.
export function originCheck(allowedOrigins) {
  const allowed = new Set(allowedOrigins);
  return (req, res, next) => {
    if (SAFE.has(req.method)) return next();
    const site = req.headers["sec-fetch-site"];
    if (site && site !== "same-origin" && site !== "none") {
      throw new HttpProblem(403, PROBLEM.ORIGIN_REJECTED, "Cross-site request refused");
    }
    const origin = req.headers.origin;
    if (origin && origin !== "null" && !allowed.has(origin)) {
      throw new HttpProblem(403, PROBLEM.ORIGIN_REJECTED, "Request from an unknown origin refused");
    }
    if (origin === "null") {
      throw new HttpProblem(403, PROBLEM.ORIGIN_REJECTED, "Request from an opaque origin refused");
    }
    next();
  };
}
