// Request plumbing of the patient server: its own copy of the few things the staff API's platform/http does (that code is not importable from here).
// Errors are RFC 9457 problem+json with a code from @his/shared/problems. Nothing a request carried (body, query, token, header value, address) is ever
// put in a log line or an error title.
import { randomUUID } from "node:crypto";
import { PROBLEM } from "@his/shared/problems";

export class PatientProblem extends Error {
  constructor(status, code, title, extra = {}, headers = {}) {
    super(title);
    this.status = status;
    this.code = code;
    this.title = title;
    this.extra = extra;
    this.headers = headers;
  }
}

export const problems = {
  notFound: () => new PatientProblem(404, PROBLEM.NOT_FOUND, "Not found"),
  linkNotFound: () => new PatientProblem(404, PROBLEM.FEEDBACK_LINK_NOT_FOUND, "This link is not valid"),
  rateLimited: (retryAfterSec) =>
    new PatientProblem(429, PROBLEM.RATE_LIMITED, "Too many requests in a short time; wait before trying again", { retryAfterSec }, { "Retry-After": String(Math.max(1, retryAfterSec)) }),
  validation: (errors) => new PatientProblem(422, PROBLEM.VALIDATION_FAILED, "Some answers need attention", { errors }),
  origin: () => new PatientProblem(403, PROBLEM.ORIGIN_REJECTED, "Request from an unknown origin refused"),
};

export function requestId(req, res, next) {
  const id = randomUUID();
  res.locals.requestId = id;
  res.setHeader("X-Request-Id", id);
  next();
}

export function noStore(req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  next();
}

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/** A POST must come from the patient page's own origin: the Origin header is required (every browser sends it on a POST) and must be in the list. */
export function originCheck(allowedOrigins) {
  const allowed = new Set(allowedOrigins);
  return (req, res, next) => {
    if (SAFE.has(req.method)) return next();
    const site = req.headers["sec-fetch-site"];
    if (site && site !== "same-origin" && site !== "none") throw problems.origin();
    const origin = req.headers.origin;
    if (!origin || !allowed.has(origin)) throw problems.origin();
    next();
  };
}

const UNAVAILABLE_PG = new Set(["57P01", "57P02", "57P03", "53300", "53400", "40001", "40P01"]);

/** Maps a thrown value to { status, code, title, extra, headers, level }. Nothing of the error's message is ever sent. */
export function classify(err) {
  if (err instanceof PatientProblem) return { status: err.status, code: err.code, title: err.title, extra: err.extra, headers: err.headers, level: err.status >= 500 ? "error" : null };
  if (err?.type === "entity.too.large" || err?.status === 413) return { status: 413, code: PROBLEM.PAYLOAD_TOO_LARGE, title: "The request is too large", level: null };
  if (typeof err?.status === "number" && err.status >= 400 && err.status < 500) return { status: 400, code: PROBLEM.BAD_REQUEST, title: "The request could not be read", level: null };
  const pg = typeof err?.code === "string" ? err.code : "";
  if (pg.startsWith("08") || UNAVAILABLE_PG.has(pg) || /^E[A-Z]+$/.test(pg) || err?.name === "AggregateError") {
    return { status: 503, code: PROBLEM.SERVICE_UNAVAILABLE, title: "The system cannot be reached right now; try again in a minute", headers: { "Retry-After": "5" }, level: "error" };
  }
  return { status: 500, code: PROBLEM.INTERNAL, title: "Something went wrong", level: "error" };
}

export function notFoundHandler() {
  throw problems.notFound();
}

export function errorHandler(logger) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, next) => {
    const out = classify(err);
    if (out.level) logger[out.level]({ reqId: res.locals.requestId, status: out.status, code: out.code, errName: typeof err?.name === "string" ? err.name : undefined, pgCode: typeof err?.code === "string" ? err.code : undefined }, "request failed");
    if (res.headersSent) return res.end();
    for (const [name, value] of Object.entries(out.headers ?? {})) res.setHeader(name, value);
    res.status(out.status).type("application/problem+json").json({
      type: "about:blank",
      title: out.title,
      status: out.status,
      code: out.code,
      requestId: res.locals.requestId,
      ...out.extra,
    });
  };
}
