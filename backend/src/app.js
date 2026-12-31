// Express app: middleware order matters and is fixed here.
//   request id -> logging -> security headers -> /api/v1:
//   no-store -> JSON body -> origin check -> CSRF guard -> routes -> 404
//   then the problem+json error handler.
import express from "express";
import { pinoHttp } from "pino-http";
import { errorForLog, errorHandler, notFoundHandler } from "#platform/http/problem.js";
import { noStore, originCheck, requestId, securityHeaders } from "#platform/http/security.js";

/** PUT /facilities/requests/<id>/photo: the one route whose body is raw image bytes (see the facilities module's requests.routes.js). */
const REQUEST_PHOTO_PATH = /^\/facilities\/requests\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/photo$/i;

function trustProxySetting(value) {
  if (value === "false") return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value; // "loopback", a CIDR list, ...
}

// A path without its query string. Patient data never belongs in a URL (search
// is a POST), but if a client puts some there anyway it stays out of the logs.
const pathOnly = (url) => (typeof url === "string" ? url.split("?")[0] : undefined);

/**
 * modules: [{ path: "/patients", router(deps) }], each mounted under /api/v1.
 * now: the clock modules use for "today" (tests inject one). Times the
 * database makes (now() in SQL, audit stamps) still follow the real clock.
 */
export function createApp({ config, prisma, logger, auth, modules = [], now = () => new Date() }) {
  if (typeof now !== "function") throw new TypeError("createApp: now must be a function returning a Date");
  const paths = new Set(["/auth", "/health"]); // the platform's own
  for (const mod of modules) {
    if (typeof mod?.path !== "string" || !/^\/[a-z][a-z0-9-]*$/.test(mod.path) || typeof mod.router !== "function") {
      throw new TypeError("createApp: a module is { path: '/name', router(deps) }");
    }
    if (paths.has(mod.path)) throw new Error(`createApp: two routers claim ${mod.path}`);
    paths.add(mod.path);
  }
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", trustProxySetting(config.TRUST_PROXY));

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => res.locals.requestId,
      // The error handler logs the cause; this line records the outcome.
      customLogLevel: (req, res, err) => (res.statusCode >= 500 || err ? "error" : res.statusCode === 429 ? "warn" : "info"),
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: pathOnly(req.url) }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(securityHeaders);

  const api = express.Router();
  api.use(noStore);
  // The punch-file import (slice 30) reads its own body (up to 6 MB, in the hr module's route); so does the maintenance request photo (slice 32: PUT, a raw image of at most 2 MB, read by the
  // facilities module's route, which refuses anything larger). Every other request body is at most 100 kb.
  const smallJson = express.json({ limit: "100kb" });
  const readsOwnBody = (req) => (req.method === "POST" && req.path === "/hr/attendance/imports") || (req.method === "PUT" && REQUEST_PHOTO_PATH.test(req.path));
  api.use((req, res, next) => (readsOwnBody(req) ? next() : smallJson(req, res, next)));
  api.use(originCheck(config.APP_ORIGINS));
  api.use(auth.csrf.guard);

  // For the load balancer and monitoring: 503 when the database is unreachable.
  api.get("/health", async (req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: "ok" });
    } catch (err) {
      req.log.error({ err: errorForLog(err) }, "health check: database unreachable");
      res.status(503).json({ status: "unavailable" });
    }
  });
  api.use("/auth", auth.routes());
  for (const mod of modules) api.use(mod.path, mod.router({ auth, prisma, config, logger, now }));
  api.use(notFoundHandler);

  app.use("/api/v1", api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
