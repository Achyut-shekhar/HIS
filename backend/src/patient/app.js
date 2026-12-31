// The patient feedback server's Express app (slice 35, E3). Order is fixed: request id, request log, security headers, no-store, limits, then the
// routes under /papi/v1 (origin check on POST, a 12 kB JSON body), 404, the problem+json error handler. No cookie is set or read, ever; the token is in
// the POST body only; the log line carries the request id, method, route pattern, status and duration and nothing else.
import express from "express";
import helmet from "helmet";
import { feedbackAspectList } from "@his/shared/feedback-rules";
import { openRequest, submitRequest } from "@his/shared/contracts/patient-feedback";
import { createLimits } from "./limits.js";
import { openLink, submitAnswers } from "./db.js";
import { errorHandler, noStore, notFoundHandler, originCheck, problems, requestId } from "./http.js";

/** The request log: when the response finishes, one line with the request id, method, route pattern, status and duration. Never a body, query, token, header or address. */
function requestLog(logger) {
  return (req, res, next) => {
    const started = process.hrtime.bigint();
    res.on("finish", () => {
      const route = res.locals.route ?? "unmatched"; // the pattern a route declared, never the requested path
      logger.info({ reqId: res.locals.requestId, method: req.method, route, status: res.statusCode, durationMs: Number((process.hrtime.bigint() - started) / 1_000_000n) }, "request");
    });
    next();
  };
}

/** Names the route pattern the request log carries. */
const route = (pattern) => (req, res, next) => {
  res.locals.route = pattern;
  next();
};

function trustProxySetting(value) {
  if (value === "false") return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

const validateBody = (schema) => (req, res, next) => {
  // A wrong-shaped token is the same 404 as an unknown one (the server never says which): the token is checked on its own first.
  const token = req.body?.token;
  const tokenOnly = schema.shape.token.safeParse(token);
  if (!tokenOnly.success) throw problems.linkNotFound();
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) throw problems.validation(result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })));
  req.body = result.data;
  next();
};

/**
 * pool: anything with query(sql, params) -> { rows } (the his_patient pool). limits: createLimits() (tests inject a clock). logger: pino-like.
 */
export function createPatientApp({ config, pool, logger, limits = createLimits() }) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", trustProxySetting(config.PATIENT_TRUST_PROXY));
  app.set("etag", false);

  app.use(requestId);
  app.use(requestLog(logger));
  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: "same-origin" },
      referrerPolicy: { policy: "no-referrer" },
    }),
  );
  app.use(noStore);

  const api = express.Router();
  api.get("/health", route("/papi/v1/health"), (req, res) => res.json({ ok: true }));

  const feedback = express.Router();
  // Every other request counts against the client's window before anything is read or parsed.
  feedback.use(route("/papi/v1/feedback/*"));
  feedback.use((req, res, next) => {
    const taken = limits.request(req.ip);
    if (!taken.ok) throw problems.rateLimited(taken.retryAfterSec);
    next();
  });
  feedback.use(originCheck(config.PATIENT_ORIGINS));
  feedback.use(express.json({ limit: "12kb", strict: true }));

  feedback.post("/open", route("/papi/v1/feedback/open"), validateBody(openRequest), async (req, res) => {
    const link = await openLink(pool, req.body.token);
    if (!link) throw problems.linkNotFound();
    res.json({ ...link, aspects: link.state === "OPEN" ? feedbackAspectList(link.kind) : [] });
  });

  feedback.post("/submit", route("/papi/v1/feedback/submit"), validateBody(submitRequest), async (req, res) => {
    const taken = limits.submit(req.ip);
    if (!taken.ok) throw problems.rateLimited(taken.retryAfterSec);
    const complaintNumber = await submitAnswers(pool, req.body.token, req.body.answers);
    res.status(201).json({ complaintNumber });
  });

  api.use("/feedback", feedback);
  app.use("/papi/v1", api);
  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
