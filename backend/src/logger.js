import pino from "pino";

// Secrets and patient data never reach the logs.

/**
 * Keys whose values are secrets wherever they appear in a log line's
 * object, at any depth: passwords and their hashes, two-step login secrets,
 * recovery codes, one-time passwords and tokens. Not "code": that would hide
 * problem codes; a typed two-step code never reaches a log line anyway.
 */
export const SECRET_KEYS = Object.freeze([
  "password",
  "currentPassword",
  "newPassword",
  "passwordHash",
  "oneTimePassword",
  // Two-step login (Phase 0 slice A)
  "secret",
  "secretEnc",
  "otpauthUri",
  "recoveryCode",
  "recoveryCodes",
  "codeHash",
  "tokenHash",
  // Session tokens
  "accessToken",
  "refreshToken",
  "challengeToken",
  "csrfToken",
  // Slice 35: the feedback token and the slip's address (it carries the token in its fragment). Neither is logged anywhere; this is the net under that (not "url": the request log carries each request's own path).
  "token",
  "feedbackUrl",
]);

/**
 * How deep the redaction paths reach (0: a top-level key). Each level costs
 * time on every log line; plain data at any depth is censored by
 * censorSecrets, so the paths only need to cover what serializers and child
 * bindings produce.
 */
export const REDACT_DEPTH = 3;

// pino's redaction paths: the headers that carry credentials, and each secret
// key at the top level and under 1..REDACT_DEPTH levels of anything (objects
// or arrays). These apply after serializers (pino-http's req and res, err)
// and to child loggers' bindings.
export const REDACT = Object.freeze([
  "req.headers.cookie",
  "req.headers.authorization",
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  ...SECRET_KEYS.flatMap((key) => Array.from({ length: REDACT_DEPTH + 1 }, (_, depth) => [...Array(depth).fill("*"), key].join("."))),
]);

const CENSOR = "[redacted]";
const SECRET = new Set(SECRET_KEYS);
const isPlain = (v) => v !== null && typeof v === "object" && (Array.isArray(v) || [Object.prototype, null].includes(Object.getPrototypeOf(v)));

/**
 * The log line's own object with every SECRET_KEYS value censored, at any
 * depth of plain objects and arrays (copied where something is censored;
 * the caller's objects are never changed). Anything else (an Error, a
 * request) is left for its serializer and the redaction paths.
 */
export function censorSecrets(value, seen = new WeakSet()) {
  if (!isPlain(value) || seen.has(value)) return value;
  seen.add(value);
  let copy = null;
  const keys = Array.isArray(value) ? value.keys() : Object.keys(value);
  for (const key of keys) {
    const before = value[key];
    const after = !Array.isArray(value) && SECRET.has(key) && before !== undefined ? CENSOR : censorSecrets(before, seen);
    if (after !== before) {
      copy ??= Array.isArray(value) ? [...value] : { ...value };
      copy[key] = after;
    }
  }
  seen.delete(value);
  return copy ?? value;
}

/**
 * The process logger. `destination` (a pino destination, or any object with
 * write(line)) defaults to stdout; tests pass one to read the lines the
 * production settings would write.
 */
export function createLogger(config, destination) {
  const options = {
    level: config.LOG_LEVEL ?? (config.NODE_ENV === "production" ? "info" : "debug"),
    redact: { paths: [...REDACT], censor: CENSOR },
    formatters: { log: (object) => censorSecrets(object) },
  };
  return destination === undefined ? pino(options) : pino(options, destination);
}
