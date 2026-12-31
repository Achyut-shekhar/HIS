// The patient feedback server's own configuration (slice 35, E3, E4). It reads ONLY its own keys, then deletes every other environment variable from
// the process: this is the one process any patient on the internet can reach, so a staff secret (the JWT key, the CSRF secret, the TOTP key, the owner
// and app database URLs, any role password) that reached it through a shared .env or a careless service file must not stay readable by a bug in it.
// What survives is the short list of variables the operating system and Node themselves need to run. The values this file needs are copied into the
// returned object and the variables are then deleted too, so nothing in process.env is left to leak.
//
// This directory imports nothing from backend/src/platform, backend/src/modules or backend/src/config.js (a lint rule, proved in test/lint-rules.test.js):
// no import path leads from this server to the staff API, its login code or its tables. @his/shared (pure rules and schemas) is the one shared place.
import { z } from "zod";

/** The variables this server reads. */
export const PATIENT_KEYS = Object.freeze(["PATIENT_DATABASE_URL", "PATIENT_PORT", "PATIENT_ORIGINS", "PATIENT_TRUST_PROXY", "LOG_LEVEL", "NODE_ENV"]);

/** The variables left in place: the operating system's and Node's own (compared in upper case: Windows names are case-insensitive). Nothing here is a secret. */
export const KEPT_KEYS = Object.freeze([
  "PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES",
  "LANG", "LC_ALL", "TZ", "TERM", "OS", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "NODE_OPTIONS", "NODE_ENV",
]);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PATIENT_DATABASE_URL: z
    .string()
    .min(1)
    .refine((v) => /^postgres(?:ql)?:\/\//.test(v), { message: "must be a postgresql:// URL (npm run db:bootstrap writes it)" }),
  PATIENT_PORT: z.coerce.number().int().min(1).max(65535).default(4200),
  // Origins allowed to POST: the patient page's own address(es), comma-separated.
  PATIENT_ORIGINS: z
    .string()
    .default("http://localhost:5175")
    .transform((s) => s.split(",").map((o) => o.trim()).filter(Boolean)),
  // Which proxy's X-Forwarded-For to believe for the per-client limits: never "true" (anyone could then fake an address and dodge the limit).
  PATIENT_TRUST_PROXY: z
    .string()
    .default("loopback")
    .refine((v) => v.trim().toLowerCase() !== "true", { message: "must name the proxy (loopback, an IP/CIDR list or a hop count), not true" }),
  LOG_LEVEL: z.string().optional(),
});

/** Deletes every variable of `env` that is neither kept nor (when `own` is true) this server's own. Returns the names deleted (never values). */
export function scrubEnv(env, { own = false } = {}) {
  const kept = new Set(KEPT_KEYS);
  const mine = new Set(PATIENT_KEYS);
  const deleted = [];
  for (const name of Object.keys(env)) {
    const upper = name.toUpperCase();
    if (kept.has(upper) || (own && mine.has(name))) continue;
    delete env[name];
    deleted.push(name);
  }
  return deleted;
}

/**
 * Validates the environment and then scrubs it (see above). `env` is process.env in the server; a test may pass its own object. On a bad value it throws
 * an Error naming the fields and never their values.
 */
export function loadPatientConfig(env = process.env) {
  // Only this server's own keys are read; every other variable is never looked at.
  const own = Object.fromEntries(PATIENT_KEYS.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));
  scrubEnv(env); // everything but the operating system's own variables, this server's too: its values now live in `own` only, and a bad config still leaves nothing behind
  const result = schema.safeParse(own);
  if (!result.success) throw new Error(`Invalid patient server configuration: ${result.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
  return Object.freeze({ ...result.data });
}
