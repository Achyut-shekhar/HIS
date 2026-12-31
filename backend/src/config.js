// Configuration from the environment, validated once at start-up. A missing or
// malformed secret stops the process instead of failing on the first request.
import { createPrivateKey, createSecretKey } from "node:crypto";
import { newPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@his/shared/contracts/auth";
import { isPacsTemplate } from "@his/shared/radiology-rules";
import { z } from "zod";

const seconds = (def) => z.coerce.number().int().positive().default(def);

/** Bytes in TOTP_ENC_KEY: an AES-256 key. */
export const TOTP_KEY_BYTES = 32;
// Exactly 32 bytes in canonical base64: 43 characters and one "=" pad. The
// last character before the pad carries 2 unused bits, which must be zero, so
// one key has one spelling (a key that decodes but re-encodes differently was
// mistyped or truncated somewhere).
const CANONICAL_32_BYTES = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;

function isAes256KeyBase64(value) {
  return typeof value === "string" && CANONICAL_32_BYTES.test(value) && Buffer.from(value, "base64").length === TOTP_KEY_BYTES;
}

function isEd25519PrivateKey(value) {
  try {
    const key = createPrivateKey({ key: Buffer.from(value, "base64"), format: "der", type: "pkcs8" });
    return key.asymmetricKeyType === "ed25519";
  } catch {
    return false;
  }
}

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(4000),
  // Which proxy's X-Forwarded-For to believe: "loopback", an address or CIDR
  // list, or a hop count. Never "true": that believes whatever a client sends,
  // so anyone could fake their IP and dodge the per-IP login limit.
  TRUST_PROXY: z
    .string()
    .default("loopback")
    .refine((v) => v.trim().toLowerCase() !== "true", {
      message: "must name the proxy (loopback, an IP/CIDR list or a hop count), not true",
    }),
  // Origins allowed to send state-changing requests (same-origin app behind the proxy).
  APP_ORIGINS: z
    .string()
    .default("http://localhost:5173")
    .transform((s) => s.split(",").map((o) => o.trim()).filter(Boolean)),
  HOSPITAL_TIME_ZONE: z.string().default("Asia/Kolkata"),
  // Radiology (slice 12, spec R8): the PACS viewer's address with {accession} where the study's accession number goes (optional; unset or
  // empty means the doctor's card shows "Search the PACS for accession RD-..."). Checked here so a wrong one stops start-up.
  PACS_VIEWER_URL_TEMPLATE: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === "" ? undefined : v.trim()))
    .refine((v) => v === undefined || isPacsTemplate(v), { message: "must be an https URL with {accession} in its path or query, without credentials" }),
  // Slice 35 (E2): where the patient feedback page is reached (its own hostname in production). The slip's address is this, then "/#t=" and the token; the token is in the fragment,
  // which a browser never sends to a server. A plain http(s) address: no login in it, no query, no fragment; a trailing slash is dropped.
  PATIENT_PUBLIC_URL: z
    .string()
    .default("http://localhost:5175")
    .transform((v) => v.trim().replace(/\/+$/, ""))
    .refine(
      (v) => {
        try {
          const u = new URL(v);
          return (u.protocol === "http:" || u.protocol === "https:") && u.username === "" && u.password === "" && u.search === "" && u.hash === "";
        } catch {
          return false;
        }
      },
      { message: "must be an http(s) address without a login, query or fragment" },
    ),
  LOG_LEVEL: z.string().optional(),
  // A demo copy only (decision 0043): the one password the demo seed gave every demo login (the seed's own DEMO_PASSWORD).
  // Set: server.js mounts GET /api/v1/demo-logins, which shows it and the demo logins on the login screen, and only while the
  // database is his_dev (src/demo-logins.js). Unset or empty, as on a hospital's server: no such route. Same rule as the seed's.
  DEMO_PASSWORD: z
    .string()
    .optional()
    .transform((v) => (v === "" ? undefined : v))
    .refine((v) => v === undefined || newPassword.safeParse(v).success, {
      message: `must have ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters, the rule for a new password`,
    }),
  // A demo copy only: "true" seeds an empty demo copy once the API is listening (src/demo-seed-on-start.js). Needs
  // DEMO_PASSWORD; the demo seed's own guard still decides (NODE_ENV not production, database his_dev, login his_app).
  DEMO_SEED_ON_START: z
    .enum(["true", "false", ""], { error: "must be true or false" })
    .optional()
    .transform((v) => v === "true"),
  // A demo copy only: the password the start-up seed gives the logins that need two-step login (the IT administrators, the
  // president), so the presenter can use them. Unset: a random one nobody sees. Never the public DEMO_PASSWORD.
  PRESENTER_PASSWORD: z
    .string()
    .optional()
    .transform((v) => (v === "" ? undefined : v))
    .refine((v) => v === undefined || newPassword.safeParse(v).success, {
      message: `must have ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters, the rule for a new password`,
    }),

  DATABASE_URL: z.string().min(1),
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),

  // The token secrets. Everything else about tokens is derived or a default.
  // Signs access tokens; the public key and key id are derived from it (tokens.js).
  JWT_PRIVATE_KEY: z.string().refine(isEd25519PrivateKey, {
    message: "must be an Ed25519 private key in base64 PKCS#8 DER (npm run db:bootstrap creates one)",
  }),
  // Signs CSRF tokens. A separate key on purpose: either can be rotated or lost alone.
  CSRF_SECRET: z.string().min(32),
  // Encrypts each user's two-step login secret (AES-256-GCM): 32 random bytes,
  // base64 (npm run db:bootstrap creates one). Kept as a KeyObject, which
  // never prints its bytes (a logged config shows only its type and size);
  // createCipheriv and createDecipheriv take it as it is.
  TOTP_ENC_KEY: z
    .string({ error: `must be ${TOTP_KEY_BYTES} random bytes in base64 (npm run db:bootstrap creates one)` })
    .refine(isAes256KeyBase64, { message: `must be exactly ${TOTP_KEY_BYTES} bytes in base64 (44 characters ending in =)` })
    .transform((value) => createSecretKey(Buffer.from(value, "base64"))),
  // Not secrets: they stop a token minted for another purpose being accepted here.
  JWT_ISSUER: z.string().min(1).default("his-api"),
  JWT_AUDIENCE: z.string().min(1).default("his-web"),

  ACCESS_TOKEN_TTL_SEC: seconds(600), // 10 minutes
  SESSION_IDLE_SEC: seconds(1800), // shared ward PCs get a shorter value per workstation later
  SESSION_MAX_SEC: seconds(12 * 3600),
  REFRESH_GRACE_SEC: seconds(10), // a lost refresh response on ward Wi-Fi
  SESSION_CACHE_SEC: seconds(30),

  LOGIN_FAILS_PER_USER: z.coerce.number().int().positive().default(5),
  LOGIN_FAILS_PER_IP: z.coerce.number().int().positive().default(50),
  LOGIN_WINDOW_SEC: seconds(900),

  // The background worker (slice 17, backend/src/worker.js). All optional: the defaults suit a small hospital server. Times in
  // hospital time come from the jobs themselves (Asia/Kolkata); nothing here is a clock.
  // The housekeeping login (his_maint): the three purges run through it and nothing else does. Missing or empty: the worker still
  // starts and marks those jobs SKIPPED. A secret: never logged (config is never logged either).
  MAINT_DATABASE_URL: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === "" ? undefined : v.trim())),
  // The connection budget of one worker process: its own Prisma pool (his_app), pg-boss's pool (his_app, plus one more for
  // LISTEN/NOTIFY) and the maintenance pool (his_maint). docs/architecture.md, "Database connections".
  WORKER_DB_POOL_MAX: z.coerce.number().int().min(1).max(20).default(4),
  WORKER_BOSS_POOL_MAX: z.coerce.number().int().min(2).max(20).default(4),
  WORKER_MAINT_POOL_MAX: z.coerce.number().int().min(1).max(5).default(2),
  // A run's lease and how often it is extended; the heartbeat must come well inside the lease, or a healthy run is taken over.
  JOB_LEASE_SEC: seconds(120),
  JOB_HEARTBEAT_SEC: seconds(30),
  // How long pg-boss lets one scheduled job stay active before failing it: far longer than any run (a census takes minutes).
  JOB_EXPIRE_SEC: seconds(3600),
  // Rows a purge deletes in one transaction.
  PURGE_BATCH_SIZE: z.coerce.number().int().min(100).max(50000).default(5000),
  // Longest wait for running jobs when the worker is stopped.
  WORKER_STOP_SEC: seconds(30),
});

export function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Names and rule messages only: a value may be a secret, so it is never echoed.
    const fields = parsed.error.issues.map((i) => `${i.path.join(".")} (${i.message})`).join(", ");
    throw new Error(`Invalid configuration: ${fields}. See backend/.env.example.`);
  }
  const data = parsed.data;
  if (data.JOB_HEARTBEAT_SEC * 3 > data.JOB_LEASE_SEC) {
    throw new Error("Invalid configuration: JOB_HEARTBEAT_SEC (the heartbeat must come at least three times inside JOB_LEASE_SEC). See backend/.env.example.");
  }
  if (data.DEMO_SEED_ON_START && data.DEMO_PASSWORD === undefined) {
    throw new Error("Invalid configuration: DEMO_SEED_ON_START (needs DEMO_PASSWORD, the demo logins' one password). See backend/.env.example.");
  }
  if (data.PRESENTER_PASSWORD !== undefined && data.PRESENTER_PASSWORD === data.DEMO_PASSWORD) {
    throw new Error("Invalid configuration: PRESENTER_PASSWORD (must differ from DEMO_PASSWORD, which the login screen shows). See backend/.env.example.");
  }
  return Object.freeze(data);
}
