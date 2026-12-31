import { describe, expect, it } from "vitest";
import { requestContext } from "./context.js";

const USER = "8f0c5a4e-2b7d-4c1e-9a3f-5d6e7f8a9b0c";
const SESSION = "1d2c3b4a-5f6e-4d7c-8b9a-0f1e2d3c4b5a";

describe("requestContext", () => {
  it("takes the user and session from req.auth and the request id from res.locals", () => {
    const ctx = requestContext({ auth: { userId: USER, sessionId: SESSION, permissions: new Map() } }, { locals: { requestId: "req-1" } });
    expect(ctx).toEqual({ userId: USER, sessionId: SESSION, requestId: "req-1" });
    expect(Object.isFrozen(ctx)).toBe(true);
  });

  it("gives null for a missing session or request id", () => {
    expect(requestContext({ auth: { userId: USER } }, {})).toEqual({ userId: USER, sessionId: null, requestId: null });
  });

  it.each([[{}], [{ auth: null }], [{ auth: {} }], [{ auth: { userId: "" } }], [{ auth: { userId: 7 } }], [undefined]])(
    "throws for an unauthenticated request %j: a bug, not a login prompt",
    (req) => {
      expect(() => requestContext(req, { locals: {} })).toThrow(/authenticated request/);
    },
  );
});
