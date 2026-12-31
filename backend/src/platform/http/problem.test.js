import { describe, expect, it } from "vitest";
import { classifyError, errorForLog, HttpProblem, problems, sendProblem } from "./problem.js";

const prismaError = (code, extra = {}) => Object.assign(new Error("Invalid `prisma.x.create()` invocation: { name: \"Patient Name\" }"), { name: "PrismaClientKnownRequestError", code, ...extra });

describe("classifyError", () => {
  it("passes HttpProblem through", () => {
    expect(classifyError(new HttpProblem(403, "forbidden", "No"))).toMatchObject({ status: 403, code: "forbidden", title: "No" });
  });

  it.each([
    ["connection refused", Object.assign(new Error("x"), { code: "ECONNREFUSED" })],
    ["refused inside an AggregateError", Object.assign(new AggregateError([Object.assign(new Error(), { code: "ECONNREFUSED" })]), {})],
    ["Prisma cannot reach the server", prismaError("P1001")],
    ["pool timeout", prismaError("P2024")],
    ["Postgres shutting down", prismaError("P2010", { meta: { code: "57P01" } })],
    ["connection exception class 08", { meta: { code: "08006" } }],
  ])("maps %s to 503 service_unavailable with Retry-After", (_, err) => {
    expect(classifyError(err)).toMatchObject({ status: 503, code: "service_unavailable", headers: { "Retry-After": "5" } });
  });

  it("maps serialization failures and deadlocks to 503 try_again", () => {
    expect(classifyError(prismaError("P2034"))).toMatchObject({ status: 503, code: "try_again" });
    expect(classifyError({ meta: { code: "40P01" } })).toMatchObject({ status: 503, code: "try_again" });
  });

  it("maps a lock wait that ran out (55P03) to 503 try_again with Retry-After: 1, logged as a warning", () => {
    const expected = { status: 503, code: "try_again", headers: { "Retry-After": "1" }, level: "warn" };
    expect(classifyError({ meta: { code: "55P03" } })).toMatchObject(expected);
    expect(classifyError(prismaError("P2010", { meta: { driverAdapterError: { cause: { originalCode: "55P03" } } } }))).toMatchObject(expected);
  });

  it("passes an HttpProblem's headers through, and no other error's", () => {
    const p = new HttpProblem(429, "rate_limited", "Wait", { retryAfterSec: 5 }, { headers: { "Retry-After": 5 } });
    expect(classifyError(p)).toMatchObject({ status: 429, extra: { retryAfterSec: 5 }, headers: { "Retry-After": "5" } });
    expect(classifyError(new HttpProblem(403, "forbidden", "No")).headers).toEqual({});
    const foreign = Object.assign(new Error("x"), { headers: { "Set-Cookie": "evil=1" } });
    expect(classifyError(foreign).headers).toBeUndefined();
  });

  it("maps database rule violations", () => {
    expect(classifyError(prismaError("P2002", { meta: { target: ["code"] } }))).toMatchObject({ status: 409, code: "duplicate", extra: { fields: ["code"] } });
    expect(classifyError({ meta: { code: "23P01" } })).toMatchObject({ status: 409, code: "conflict" });
    expect(classifyError({ meta: { code: "23514" } })).toMatchObject({ status: 422, code: "rule_violated" });
    expect(classifyError(prismaError("P2025"))).toMatchObject({ status: 404, code: "not_found" });
  });

  it("maps body parser errors without exposing their message", () => {
    expect(classifyError(Object.assign(new Error("x"), { type: "entity.too.large", status: 413 }))).toMatchObject({ status: 413, code: "payload_too_large" });
    expect(classifyError(Object.assign(new SyntaxError("Unexpected token"), { type: "entity.parse.failed", status: 400, expose: true }))).toMatchObject({ status: 400, code: "bad_request", title: "The request could not be read" });
  });

  it("does not mistake Node error codes for SQL states", () => {
    expect(classifyError(Object.assign(new Error("x"), { code: "EBADF" })).code).toBe("internal");
  });

  it("treats the database's own refusals (SQLSTATE HIS01 to HIS10) as 500s, logged: the API refuses each case first", () => {
    for (const code of ["HIS01", "HIS04", "HIS05", "HIS08", "HIS09", "HIS10"]) {
      expect(classifyError({ meta: { code } }), code).toMatchObject({ status: 500, code: "internal", level: "error" });
    }
  });

  it("treats anything else as a 500 that hides the message", () => {
    const p = classifyError(new Error("secret internal detail"));
    expect(p).toMatchObject({ status: 500, code: "internal", level: "error" });
    expect(JSON.stringify(p)).not.toContain("secret");
  });
});

describe("HttpProblem headers", () => {
  it.each([
    ["a header name with a space", { "Retry After": "1" }],
    ["a value with a line break (response splitting)", { "Retry-After": "1\r\nSet-Cookie: x=1" }],
    ["a non-ASCII value", { "Retry-After": "\u0661" }],
    ["an array instead of an object", ["Retry-After", "1"]],
    ["a string instead of an object", "Retry-After: 1"],
  ])("refuses %s when the problem is made", (_, headers) => {
    expect(() => new HttpProblem(429, "rate_limited", "Wait", {}, { headers })).toThrow(TypeError);
  });

  it("are frozen, so a handler cannot change a shared problem's headers", () => {
    const p = new HttpProblem(503, "try_again", "Busy", {}, { headers: { "Retry-After": "1" } });
    expect(Object.isFrozen(p.headers)).toBe(true);
  });
});

describe("problems.rateLimited", () => {
  it("is a 429 rate_limited with retryAfterSec and a matching Retry-After header", () => {
    const p = problems.rateLimited(42);
    expect(p).toBeInstanceOf(HttpProblem);
    expect(classifyError(p)).toMatchObject({ status: 429, code: "rate_limited", extra: { retryAfterSec: 42 }, headers: { "Retry-After": "42" }, level: null });
  });

  it.each([
    [0.2, 1],
    [0, 1],
    [-5, 1],
    [59.01, 60],
    [10 ** 9, 86_400],
    [NaN, 60],
    [Infinity, 60],
    [undefined, 60],
    ["30", 60],
  ])("turns %j into a usable whole number of seconds (%i)", (input, sec) => {
    const p = problems.rateLimited(input);
    expect(p.extra.retryAfterSec).toBe(sec);
    expect(p.headers["Retry-After"]).toBe(String(sec));
  });
});

describe("sendProblem", () => {
  it("sets the problem's headers on the response", () => {
    const set = {};
    const res = {
      locals: { requestId: "r1" },
      setHeader: (k, v) => (set[k] = v),
      status() {
        return this;
      },
      type() {
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    sendProblem(res, classifyError(problems.rateLimited(7)));
    expect(set).toEqual({ "Retry-After": "7" });
    expect(res.body).toEqual({ type: "about:blank", status: 429, code: "rate_limited", title: expect.any(String), requestId: "r1", retryAfterSec: 7 });
  });
});

describe("errorForLog", () => {
  it("drops Prisma messages, which can contain patient data", () => {
    const logged = errorForLog(prismaError("P2002", { meta: { target: ["code"], modelName: "Patient" } }));
    expect(JSON.stringify(logged)).not.toContain("Patient Name");
    expect(logged).toMatchObject({ type: "PrismaClientKnownRequestError", code: "P2002", sqlState: "23505", target: ["code"] });
  });
});

describe("pgCode", () => {
  it("reads SQLSTATEs but not Prisma or Node codes", async () => {
    const { pgCode } = await import("../db/tx.js");
    expect(pgCode({ code: "P2002" })).toBe("23505");
    expect(pgCode({ code: "P2034" })).toBe("40001");
    expect(pgCode({ code: "P2025" })).toBeUndefined();
    expect(pgCode({ code: "P0001" })).toBe("P0001"); // PL/pgSQL raise_exception
    expect(pgCode({ code: "EPIPE" })).toBeUndefined();
    expect(pgCode({ meta: { driverAdapterError: { cause: { originalCode: "23P01" } } } })).toBe("23P01");
  });
});
