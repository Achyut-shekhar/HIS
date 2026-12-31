// Public API of the auth feature: everything else imports from here.
import pg from "pg";
import { UTC_SESSION } from "../db/client.js";
import { createAuthenticate } from "./authenticate.js";
import { authRoutes } from "./auth.routes.js";
import { createAuthService, notifyAuth } from "./auth.service.js";
import { createCsrf } from "./csrf.js";
import { createMfaService } from "./mfa.service.js";
import { createLoginLimiter, createUserLimiter } from "./rate-limit.js";
import { createSessionCache, startAuthListener } from "./session-cache.js";
import { createTokenService } from "./tokens.js";

export { hashPassword } from "./passwords.js";
export { isRecentAuth, REAUTH_MAX_AGE_LIMIT_SEC, requireRecentAuth } from "./recent-auth.js";
// For the admin two-step reset (POST /admin/users/:id/reset-mfa): inside the
// caller's transaction, which also ends the user's sessions and NOTIFYs (D5).
export { resetTwoStepLogin } from "./mfa.repo.js";
export { AUTH_CHANNEL, notifyPayload } from "./session-cache.js";

/** How the counter pool's connections appear in pg_stat_activity. */
export const LIMITER_APPLICATION_NAME = "his_rate_limit";

export function createAuth({ config, prisma, logger, now = () => new Date() }) {
  // Small separate pool for the login and per-user counters; counted in the connection budget.
  const limiterPool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 2, options: UTC_SESSION, application_name: LIMITER_APPLICATION_NAME });
  // An idle connection that drops (a database restart, an admin ending it) is
  // reported here. Unhandled, it would crash the process; handled, the next
  // limiter call simply opens a new connection.
  limiterPool.on("error", (err) => logger.warn({ err }, "rate-limit pool: an idle connection was lost"));
  const tokens = createTokenService(config, now);
  const csrf = createCsrf(config.CSRF_SECRET);
  const cache = createSessionCache({ ttlMs: config.SESSION_CACHE_SEC * 1000 });
  const limiter = createLoginLimiter({ pool: limiterPool, config });
  const mfa = createMfaService({ prisma, config, cache, now, notify: notifyAuth });
  const service = createAuthService({ prisma, config, tokens, csrf, cache, limiter, logger, mfa, now });
  const authenticate = createAuthenticate({ service, csrf });
  let listener;

  return {
    service,
    csrf,
    cache,
    authenticate,
    routes: () => authRoutes({ service, mfa, csrf, authenticate }),
    // Per-user limits for modules (lookup limits), on the same counter pool.
    // The pool is set last so a caller cannot swap in another one.
    userLimiter: (opts) => createUserLimiter({ ...opts, pool: limiterPool }),
    startListener: () => (listener = startAuthListener({ url: config.DATABASE_URL, cache, logger })),
    async close() {
      await listener?.stop();
      await limiterPool.end();
    },
  };
}
