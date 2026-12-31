// The fingerprint of a creating request: a SHA-256 of its scope and its parsed
// body, so the server can tell a retry of the same request ("replay it") from a
// different request sent with the same Idempotency-Key ("refuse it").
//
// It is computed on the body as validate() left it (the zod-parsed value), so
// "+91 98765 43210" and "9876543210" give the same hash. The hash goes in the
// database; the body never does.
import { createHash } from "node:crypto";

/** "patients.register": dotted lower-case words, at most 64 characters (the column). */
const SCOPE = /^(?=.{3,64}$)[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;

/** Whether `scope` names an idempotency scope such as "patients.register". */
export function isIdempotencyScope(scope) {
  return typeof scope === "string" && SCOPE.test(scope);
}

// Parsed request bodies are shallow; this only stops a cycle or a runaway value.
const MAX_DEPTH = 32;

/**
 * JSON with object keys sorted (recursively, by UTF-16 code unit) and
 * properties whose value is undefined left out; array order is kept. Throws a
 * TypeError on anything JSON cannot carry exactly: functions, symbols, bigints,
 * non-finite numbers, undefined inside an array (JSON would turn it into null,
 * so [undefined] and [null] would collide), and objects other than plain ones
 * (a Date or a Map would otherwise encode as something else).
 */
export function canonicalJson(value) {
  return encode(value, 0);
}

function encode(v, depth) {
  if (depth > MAX_DEPTH) throw new TypeError("canonicalJson: the value is nested too deeply (or holds a cycle)");
  if (v === null) return "null";
  switch (typeof v) {
    case "string":
      return JSON.stringify(v); // lone surrogates come out escaped, so the UTF-8 is well formed
    case "boolean":
      return v ? "true" : "false";
    case "number":
      if (!Number.isFinite(v)) throw new TypeError("canonicalJson: numbers must be finite");
      return JSON.stringify(v); // -0 becomes 0
    case "object":
      break;
    default:
      throw new TypeError(`canonicalJson: a ${typeof v} has no JSON form`);
  }
  if (Array.isArray(v)) {
    const items = [];
    for (let i = 0; i < v.length; i++) {
      if (v[i] === undefined) throw new TypeError("canonicalJson: arrays cannot hold undefined (or holes)");
      items.push(encode(v[i], depth + 1));
    }
    return `[${items.join(",")}]`;
  }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError("canonicalJson: only plain objects, arrays and JSON values");
  }
  const keys = Object.keys(v)
    .filter((k) => v[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${encode(v[k], depth + 1)}`).join(",")}}`;
}

/** SHA-256 (64 lower-case hex characters) of canonicalJson({ scope, body }). */
export function fingerprint(scope, body) {
  if (!isIdempotencyScope(scope)) throw new TypeError("fingerprint needs a scope such as 'patients.register'");
  return createHash("sha256").update(canonicalJson({ scope, body }), "utf8").digest("hex");
}
