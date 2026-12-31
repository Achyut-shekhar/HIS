// The fetch wrapper turns every kind of failure into an ApiError with a stable code.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, onEnrolmentRequired, onSessionEnded } from "./api.js";
import { retryAfterSec } from "./errors.js";

const json = (status, body, type = "application/json") =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": type } });

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("document", { cookie: "__Host-his_csrf=csrf-token" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  onSessionEnded(() => {});
  onEnrolmentRequired(() => {});
});

describe("api()", () => {
  it("returns JSON on success and sends the CSRF header on writes", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    await expect(api("/things", { method: "POST", body: { a: 1 } })).resolves.toEqual({ ok: true });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["X-CSRF-Token"]).toBe("csrf-token");
    expect(init.credentials).toBe("same-origin");
  });

  it("turns a dropped network into network_error", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const err = await api("/things").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 0, code: "network_error" });
    expect(err.message).toMatch(/Cannot reach the server/);
  });

  it("turns an HTML 502 from the proxy into service_unavailable", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html>Bad Gateway</html>", { status: 502, headers: { "content-type": "text/html" } }));
    const err = await api("/things").catch((e) => e);
    expect(err).toMatchObject({ status: 502, code: "service_unavailable" });
    expect(err.message).not.toContain("<html>");
  });

  it("keeps field errors and the request id from a problem response", async () => {
    fetchMock.mockResolvedValueOnce(
      json(422, { code: "validation_failed", title: "Some fields need attention", requestId: "r-1", errors: [{ field: "name", message: "Required" }] }, "application/problem+json"),
    );
    const err = await api("/things", { method: "POST", body: {} }).catch((e) => e);
    expect(err).toMatchObject({ status: 422, code: "validation_failed", requestId: "r-1", errors: [{ field: "name", message: "Required" }] });
  });

  it("refreshes once on an expired token and retries the request", async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { code: "token_expired" }))
      .mockResolvedValueOnce(new Response(null, { status: 200 })) // POST /auth/refresh
      .mockResolvedValueOnce(json(200, { ok: true }));
    await expect(api("/things")).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/v1/things", "/api/v1/auth/refresh", "/api/v1/things"]);
  });

  it("reports an ended session to the auth provider and does not loop", async () => {
    const ended = vi.fn();
    onSessionEnded(ended);
    fetchMock
      .mockResolvedValueOnce(json(401, { code: "token_expired" }))
      .mockResolvedValueOnce(json(401, { code: "session_ended", reason: "idle" })); // refresh refused
    const err = await api("/things").catch((e) => e);
    expect(err.code).toBe("token_expired");
    expect(ended).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("re-binds a stale CSRF token once and retries the write", async () => {
    fetchMock
      .mockResolvedValueOnce(json(403, { code: "csrf_failed" }, "application/problem+json"))
      .mockResolvedValueOnce(json(200, { csrfToken: "fresh-token" })) // GET /auth/csrf
      .mockResolvedValueOnce(json(200, { ok: true }));
    await expect(api("/things", { method: "POST", body: {} })).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/v1/things", "/api/v1/auth/csrf", "/api/v1/things"]);
    expect(fetchMock.mock.calls[2][1].headers["X-CSRF-Token"]).toBe("fresh-token");
  });

  it("does not retry a CSRF failure twice", async () => {
    fetchMock
      .mockResolvedValueOnce(json(403, { code: "csrf_failed" }, "application/problem+json"))
      .mockResolvedValueOnce(json(200, { csrfToken: "fresh-token" }))
      .mockResolvedValueOnce(json(403, { code: "csrf_failed" }, "application/problem+json"));
    const err = await api("/things", { method: "POST", body: {} }).catch((e) => e);
    expect(err).toMatchObject({ status: 403, code: "csrf_failed" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("asks for a session-bound CSRF token before logging out", async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { csrfToken: "bound-token" }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await api("/auth/logout", { method: "POST" });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/v1/auth/csrf", "/api/v1/auth/logout"]);
    expect(fetchMock.mock.calls[1][1].headers["X-CSRF-Token"]).toBe("bound-token");
  });

  it("heals a stale CSRF token during a refresh", async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { code: "token_expired" }))
      .mockResolvedValueOnce(json(403, { code: "csrf_failed" }, "application/problem+json")) // refresh, stale token
      .mockResolvedValueOnce(json(200, { csrfToken: "fresh-token" }))
      .mockResolvedValueOnce(new Response(null, { status: 200 })) // refresh again
      .mockResolvedValueOnce(json(200, { ok: true }));
    await expect(api("/things")).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/v1/things",
      "/api/v1/auth/refresh",
      "/api/v1/auth/csrf",
      "/api/v1/auth/refresh",
      "/api/v1/things",
    ]);
  });

  it("keeps the whole problem body: candidates on a 409, retryAfterSec on a 429, resourceId on a reused key", async () => {
    const candidates = [{ band: "LIKELY", score: 90, reasons: ["same_name"], patient: { id: "p-1" } }];
    fetchMock
      .mockResolvedValueOnce(json(409, { code: "duplicate_review_required", title: "Review", candidates }, "application/problem+json"))
      .mockResolvedValueOnce(json(429, { code: "rate_limited", title: "Too many", retryAfterSec: 840 }, "application/problem+json"))
      .mockResolvedValueOnce(json(422, { code: "idempotency_key_reused", title: "Used", resourceId: "p-2" }, "application/problem+json"));
    const conflict = await api("/patients", { method: "POST", body: {} }).catch((e) => e);
    expect(conflict).toMatchObject({ status: 409, code: "duplicate_review_required" });
    expect(conflict.problem.candidates).toEqual(candidates);
    const limited = await api("/patients/search", { method: "POST", body: {} }).catch((e) => e);
    expect(limited.problem.retryAfterSec).toBe(840);
    expect(retryAfterSec(limited)).toBe(840);
    const reused = await api("/patients", { method: "POST", body: {} }).catch((e) => e);
    expect(reused.problem.resourceId).toBe("p-2");
  });

  it("gives a network failure an empty problem, never undefined", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const err = await api("/things").catch((e) => e);
    expect(err.problem).toMatchObject({ code: "network_error" });
    expect(new ApiError(undefined, 500).problem).toEqual({});
    expect(retryAfterSec(new ApiError(undefined, 429))).toBe(60);
  });

  it("re-sends the same Idempotency-Key on the CSRF retry", async () => {
    fetchMock
      .mockResolvedValueOnce(json(403, { code: "csrf_failed" }, "application/problem+json"))
      .mockResolvedValueOnce(json(200, { csrfToken: "fresh-token" }))
      .mockResolvedValueOnce(json(201, { patient: { id: "p-1" } }));
    const key = "0b9b7f63-5f42-4c8e-9a6c-2f1d7d1d5e11";
    await expect(api("/patients", { method: "POST", body: { a: 1 }, idempotencyKey: key })).resolves.toEqual({ patient: { id: "p-1" } });
    const posts = fetchMock.mock.calls.filter(([url]) => url === "/api/v1/patients");
    expect(posts).toHaveLength(2);
    for (const [, init] of posts) {
      expect(init.headers["Idempotency-Key"]).toBe(key);
      expect(init.body).toBe(JSON.stringify({ a: 1 }));
    }
  });

  it("re-sends the same Idempotency-Key after refreshing an expired token", async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { code: "token_expired" }))
      .mockResolvedValueOnce(new Response(null, { status: 200 })) // POST /auth/refresh
      .mockResolvedValueOnce(json(201, { patient: { id: "p-1" } }));
    const key = "0b9b7f63-5f42-4c8e-9a6c-2f1d7d1d5e11";
    await api("/patients", { method: "POST", body: { a: 1 }, idempotencyKey: key });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/v1/patients", "/api/v1/auth/refresh", "/api/v1/patients"]);
    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBe(key);
    expect(fetchMock.mock.calls[2][1].headers["Idempotency-Key"]).toBe(key);
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBeUndefined(); // the refresh itself carries none
  });

  it("lets a caller's cancellation through as an abort, not an error to show", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementationOnce((url, init) => {
      controller.abort();
      return Promise.reject(init.signal.reason ?? new DOMException("Aborted", "AbortError"));
    });
    const err = await api("/things", { signal: controller.signal }).catch((e) => e);
    expect(err).not.toBeInstanceOf(ApiError);
  });
});

describe("two-step login and re-authentication answers", () => {
  const problem = (status, body) => json(status, body, "application/problem+json");

  it.each([
    ["/auth/reauth", "invalid_credentials"],
    ["/auth/reauth", "mfa_code_invalid"],
    ["/auth/mfa/enrol/confirm", "mfa_code_invalid"],
  ])("a 401 from %s with %s (a wrong password or code) does not end the session or refresh", async (path, code) => {
    const ended = vi.fn();
    onSessionEnded(ended);
    fetchMock.mockResolvedValueOnce(problem(401, { code, title: "Wrong password or code" }));
    const err = await api(path, { method: "POST", body: { password: "x" } }).catch((e) => e);
    expect(err).toMatchObject({ status: 401, code });
    expect(ended).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a 401 that ends the session still ends it on the re-authentication route", async () => {
    const ended = vi.fn();
    onSessionEnded(ended);
    fetchMock.mockResolvedValueOnce(problem(401, { code: "session_ended", reason: "revoked" }));
    await api("/auth/reauth", { method: "POST", body: { password: "x" } }).catch((e) => e);
    expect(ended).toHaveBeenCalledOnce();
  });

  it.each(["mfa_code_invalid", "login_challenge_expired"])("the login's second step (%s) neither refreshes nor reports an ended session", async (code) => {
    const ended = vi.fn();
    onSessionEnded(ended);
    fetchMock.mockResolvedValueOnce(problem(401, { code }));
    const err = await api("/auth/login/verify", { method: "POST", body: { code: "123456" } }).catch((e) => e);
    expect(err.code).toBe(code);
    expect(ended).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports a 403 mfa_enrolment_required to the auth provider, and throws it", async () => {
    const ended = vi.fn();
    const enrol = vi.fn();
    onSessionEnded(ended);
    onEnrolmentRequired(enrol);
    fetchMock.mockResolvedValueOnce(problem(403, { code: "mfa_enrolment_required", title: "Set up two-step login first" }));
    const err = await api("/admin/users").catch((e) => e);
    expect(err).toMatchObject({ status: 403, code: "mfa_enrolment_required" });
    expect(enrol).toHaveBeenCalledOnce();
    expect(enrol.mock.calls[0][0]).toBe(err);
    expect(ended).not.toHaveBeenCalled();
  });

  it("does not report other 403s as an enrolment", async () => {
    const enrol = vi.fn();
    onEnrolmentRequired(enrol);
    fetchMock.mockResolvedValueOnce(problem(403, { code: "reauth_required" })).mockResolvedValueOnce(problem(403, { code: "forbidden" }));
    await api("/admin/users/x/unlock", { method: "POST", body: {} }).catch((e) => e);
    await api("/admin/users").catch((e) => e);
    expect(enrol).not.toHaveBeenCalled();
  });
});

describe("api() raw bodies and blobs", () => {
  it("sends a rawBody as it is, with its own type, never as JSON, and keeps the CSRF header", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    const file = new File([new Uint8Array([1, 2, 3])], "x.png", { type: "image/png" });
    await api("/things/photo", { method: "PUT", rawBody: file });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.body).toBe(file);
    expect(init.headers["Content-Type"]).toBe("image/png");
    expect(init.headers["X-CSRF-Token"]).toBe("csrf-token");
  });

  it("sends the same raw body again on the CSRF retry", async () => {
    fetchMock.mockResolvedValueOnce(json(403, { code: "csrf_failed" }, "application/problem+json")).mockResolvedValueOnce(json(200, { csrfToken: "fresh" })).mockResolvedValueOnce(json(200, { ok: true }));
    const file = new File([new Uint8Array([1])], "x.png", { type: "image/png" });
    await api("/things/photo", { method: "PUT", rawBody: file });
    const last = fetchMock.mock.calls.at(-1)[1];
    expect(last.body).toBe(file);
  });

  it("returns a successful body as a Blob with as: blob", async () => {
    fetchMock.mockResolvedValueOnce(new Response(new Blob([new Uint8Array([9, 9])], { type: "image/png" }), { status: 200 }));
    const blob = await api("/things/photo", { as: "blob" });
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.size).toBe(2);
  });
});
