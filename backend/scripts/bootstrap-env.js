// The .env half of `npm run db:bootstrap`, as a pure function so it can be
// tested and dry-run without touching a real file or printing a value.
//
// Rules: a value already set is kept (a key that encrypts or signs live data
// must never be silently replaced); a missing or empty one is generated; the
// two connection strings are derived from the parts (MAINT_DATABASE_URL, the
// worker's housekeeping login, and PATIENT_DATABASE_URL, the patient feedback
// page's login, only when missing); keys that are obsolete
// or equal to a built-in default are dropped. Every other line - comments,
// blank lines, order, line endings - is kept byte for byte, and new keys go at
// the end.
import { generateKeyPairSync, randomBytes } from "node:crypto";

/** Keys that older .env files carried but are now derived at start-up. */
export const OBSOLETE_KEYS = Object.freeze(["JWT_PUBLIC_KEY", "JWT_KID"]);
/** Built-in defaults: dropped when .env repeats them, so .env holds only what must be set. */
export const DEFAULT_VALUES = Object.freeze({ JWT_ISSUER: "his-api", JWT_AUDIENCE: "his-web" });

const KEY_LINE = /^([A-Z0-9_]+)=(.*)$/;

/** The generators for secrets that are missing; tests pass fixed ones. */
export const secretMakers = Object.freeze({
  password: () => randomBytes(24).toString("base64url"),
  csrfSecret: () => randomBytes(32).toString("base64url"),
  jwtPrivateKey: () => generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
  // 32 random bytes for AES-256-GCM: the two-step login secrets' key.
  totpEncKey: () => randomBytes(32).toString("base64"),
});

export function parseEnv(text) {
  const out = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(KEY_LINE);
    if (m) out.set(m[1], m[2]);
  }
  return out;
}

/**
 * The new .env text for `text` (the current .env, or the example when there
 * is none), with what changed by key name only - never a value.
 */
export function planEnvFile(text, makers = secretMakers) {
  const before = parseEnv(text);
  const env = new Map(before);
  const fill = (k, make) => {
    if (!env.get(k)) env.set(k, make());
  };
  fill("HIS_OWNER_PASSWORD", makers.password);
  fill("HIS_APP_PASSWORD", makers.password);
  fill("CSRF_SECRET", makers.csrfSecret);
  fill("JWT_PRIVATE_KEY", makers.jwtPrivateKey);
  fill("TOTP_ENC_KEY", makers.totpEncKey);
  fill("HIS_MAINT_PASSWORD", makers.password); // the housekeeping role his_maint (slice 17); login and password set by bootstrap.js
  fill("HIS_PATIENT_PASSWORD", makers.password); // the patient feedback page's role his_patient (slice 35); login and password set by bootstrap.js
  for (const k of OBSOLETE_KEYS) env.delete(k);
  for (const [k, v] of Object.entries(DEFAULT_VALUES)) if (env.get(k) === v) env.delete(k);

  const host = env.get("HIS_DB_HOST") || "localhost";
  const port = env.get("HIS_DB_PORT") || "5432";
  const db = env.get("HIS_DB_NAME") || "his_dev";
  const url = (user, pw) => `postgresql://${user}:${encodeURIComponent(pw)}@${host}:${port}/${db}`;
  env.set("DATABASE_URL", url("his_app", env.get("HIS_APP_PASSWORD")));
  env.set("MIGRATION_DATABASE_URL", url("his_owner", env.get("HIS_OWNER_PASSWORD")));
  // Unlike the two above, written only when missing: it is a secret the worker reads, and a deployment may point it somewhere else.
  if (!env.get("MAINT_DATABASE_URL")) env.set("MAINT_DATABASE_URL", url("his_maint", env.get("HIS_MAINT_PASSWORD")));
  // The same for the patient feedback server's login: it may call two database functions and nothing else (slice 35).
  if (!env.get("PATIENT_DATABASE_URL")) env.set("PATIENT_DATABASE_URL", url("his_patient", env.get("HIS_PATIENT_PASSWORD")));

  // Keep the file's own line ending; a file that ends with one keeps it.
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const endsWithEol = lines.length > 1 && lines.at(-1) === "";
  if (endsWithEol) lines.pop();
  const seen = new Set();
  const out = lines.flatMap((line) => {
    const m = line.match(KEY_LINE);
    if (!m) return [line];
    if (!env.has(m[1])) return []; // obsolete, or a repeated default
    seen.add(m[1]);
    return [`${m[1]}=${env.get(m[1])}`];
  });
  const added = [];
  for (const [k, v] of env) {
    if (seen.has(k)) continue;
    out.push(`${k}=${v}`);
    added.push(k);
  }
  const changed = [...env.keys()].filter((k) => before.has(k) && before.get(k) !== env.get(k));
  const removed = [...before.keys()].filter((k) => !env.has(k));
  return {
    text: out.join(eol) + (endsWithEol ? eol : ""),
    added,
    changed,
    removed,
    env,
  };
}

/**
 * True when the plan only appends the keys it adds: every byte of `text`
 * stays as it is, and nothing is changed or removed.
 */
export function onlyAppends(text, plan) {
  if (plan.changed.length > 0 || plan.removed.length > 0) return false;
  if (!plan.text.startsWith(text)) return false;
  const tail = plan.text.slice(text.length).split(/\r?\n/).filter((line) => line !== "");
  return tail.length === plan.added.length && tail.every((line, i) => line.startsWith(`${plan.added[i]}=`));
}
