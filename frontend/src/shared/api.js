// The one fetch wrapper. It sends cookies, adds the CSRF header to every
// state-changing request, turns every failure (problem+json, an HTML error
// page from the proxy, a dropped network, a timeout) into an ApiError with a
// stable code, and on an expired access token refreshes once (one refresh at a
// time across tabs, using the Web Locks API) and retries the request.
//
// Two answers are reported to the auth provider, whatever screen asked: a 401
// that ends the session, and a 403 mfa_enrolment_required (a role the user
// holds needs two-step login, which is not set up yet). A 401 that only says
// a typed password or code was wrong (re-authentication) never ends the
// session.
import { PROBLEM, REFRESHABLE } from "@his/shared/problems";

const CSRF_COOKIE = "__Host-his_csrf";
// No refresh and no "session ended" for these: there is no session yet (the
// login and its second step), or they manage the session themselves.
const NO_RETRY = new Set(["/auth/login", "/auth/login/verify", "/auth/refresh", "/auth/logout", "/auth/csrf"]);
/** 401 codes that mean "what you typed was wrong", not "your session is over". */
const WRONG_ANSWER = new Set([PROBLEM.INVALID_CREDENTIALS, PROBLEM.MFA_CODE_INVALID]);
const TIMEOUT_MS = 30_000;

export class ApiError extends Error {
  constructor(problem, status) {
    super(problem?.title || `Request failed (${status})`);
    this.name = "ApiError";
    this.status = status;
    this.code = problem?.code ?? PROBLEM.INTERNAL;
    this.reason = problem?.reason;
    this.errors = problem?.errors ?? [];
    this.requestId = problem?.requestId;
    // The whole problem body, for screens that need its extra fields
    // (candidates on a 409, resourceId on a reused key, retryAfterSec on a
    // 429). In memory only: it may hold patient summaries.
    this.problem = problem && typeof problem === "object" ? problem : {};
  }
}

let sessionEndedHandler = () => {};
/** The auth provider registers what to do when the session is over. */
export function onSessionEnded(handler) {
  sessionEndedHandler = handler;
}

let enrolmentRequiredHandler = () => {};
/** The auth provider registers what to do when the server says two-step login must be set up first. */
export function onEnrolmentRequired(handler) {
  enrolmentRequiredHandler = handler;
}

function readCookie(name) {
  const entry = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : undefined;
}

/** fetch() that never rejects with a bare TypeError: network and timeout become ApiErrors. */
async function send(url, init = {}) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  try {
    return await fetch(url, { ...init, signal, credentials: "same-origin" });
  } catch (err) {
    if (init.signal?.aborted) throw err; // the caller cancelled (e.g. a query that is no longer needed)
    const timedOut = timeout.aborted;
    throw new ApiError(
      {
        code: PROBLEM.NETWORK_ERROR,
        title: timedOut
          ? "The server took too long to answer. Try again; if it keeps happening, tell IT."
          : "Cannot reach the server. Check the network connection and try again.",
      },
      0,
    );
  }
}

/** Reads a response body as problem+json, or explains a body that is not JSON. */
async function readBody(res) {
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("json")) {
    try {
      return await res.json();
    } catch {
      /* fall through */
    }
  }
  if (res.ok) return {};
  // An HTML page from the proxy or a gateway: the API itself never answers like this.
  const unavailable = res.status === 502 || res.status === 503 || res.status === 504;
  return {
    code: unavailable ? PROBLEM.SERVICE_UNAVAILABLE : PROBLEM.BAD_RESPONSE,
    title: unavailable ? "The system is not responding right now; try again in a minute." : `Unexpected response from the server (${res.status}).`,
  };
}

/**
 * The CSRF token to echo. With fresh, asks the server, which re-binds it to the
 * session this browser's cookies name: that heals a token left stale by a login
 * in another tab.
 */
async function csrfToken({ fresh = false } = {}) {
  const current = fresh ? undefined : readCookie(CSRF_COOKIE);
  if (current) return current;
  const res = await send("/api/v1/auth/csrf");
  const body = await readBody(res);
  if (!res.ok || !body.csrfToken) throw new ApiError(body, res.status);
  return body.csrfToken;
}

const isCsrfFailure = async (res) => res.status === 403 && (await readBody(res.clone())).code === PROBLEM.CSRF_FAILED;

async function doRefresh() {
  const post = async (fresh) =>
    send("/api/v1/auth/refresh", { method: "POST", headers: { "X-CSRF-Token": await csrfToken({ fresh }) } });
  try {
    let res = await post(false);
    if (await isCsrfFailure(res)) res = await post(true);
    return res.ok;
  } catch {
    return false;
  }
}

let inFlight = null;
function refreshOnce() {
  inFlight ??= (navigator.locks ? navigator.locks.request("his-auth-refresh", doRefresh) : doRefresh()).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/**
 * `as: "text"` returns a successful answer's body as text (a CSV download) instead of JSON; `as: "blob"` returns it as a Blob (a photo shown from an
 * authenticated GET). `rawBody` (a Blob or File) is sent as it is, with its own type as the Content-Type (the server never trusts it), instead of `body`'s
 * JSON (a photo upload).
 */
export async function api(path, { method = "GET", body, rawBody, idempotencyKey, signal, passive = false, as = "json" } = {}, retried = {}) {
  const headers = { Accept: "application/json, application/problem+json" };
  if (rawBody !== undefined) headers["Content-Type"] = rawBody.type || "application/octet-stream";
  else if (body !== undefined) headers["Content-Type"] = "application/json";
  // Logout always re-binds first: if it failed on a stale token the server would
  // still clear this browser's cookies, but the session would stay open.
  if (method !== "GET") headers["X-CSRF-Token"] = await csrfToken({ fresh: retried.csrf || path === "/auth/logout" });
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  if (passive) headers["X-HIS-Passive"] = "1"; // polling must not keep an idle session alive

  const res = await send(`/api/v1${path}`, {
    method,
    headers,
    body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  if (res.status === 204) return null;
  if (as === "text" && res.ok) return res.text();
  if (as === "blob" && res.ok) return res.blob();
  const data = await readBody(res);
  if (res.ok) return data;

  // A rejected CSRF token means nothing ran on the server, so one retry with a
  // re-bound token is safe even for writes.
  if (res.status === 403 && data.code === PROBLEM.CSRF_FAILED && !retried.csrf && method !== "GET" && path !== "/auth/logout") {
    return api(path, { method, body, rawBody, idempotencyKey, signal, passive, as }, { ...retried, csrf: true });
  }
  if (res.status === 401 && !retried.refresh && !NO_RETRY.has(path) && REFRESHABLE.includes(data.code)) {
    if (await refreshOnce()) return api(path, { method, body, rawBody, idempotencyKey, signal, passive, as }, { ...retried, refresh: true });
  }
  const error = new ApiError(data, res.status);
  if (res.status === 401 && !NO_RETRY.has(path) && !WRONG_ANSWER.has(error.code)) sessionEndedHandler(error);
  if (res.status === 403 && error.code === PROBLEM.MFA_ENROLMENT_REQUIRED) enrolmentRequiredHandler(error);
  throw error;
}
