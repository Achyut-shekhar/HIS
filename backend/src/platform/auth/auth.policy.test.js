// sessionProblem's order: no session, then revoked, expired, idle and a stale token version, and the user's own
// problem last. A revoked session or a stale token version reports the user's problem when there is one, because
// ending a person's access revokes their sessions and the page should say why, not only "revoked".
import { describe, expect, it } from "vitest";
import { sessionProblem, userAccessProblem } from "./auth.policy.js";

const now = new Date("2026-12-23T10:00:00Z");
const minutesAgo = (m) => new Date(now.getTime() - m * 60_000);
const goodUser = (over = {}) => ({ kind: "HUMAN", status: "ACTIVE", passwordHash: "x", staff: { status: "ACTIVE" }, accessEndsAt: null, tokenVersion: 1, ...over });
const session = (over = {}, user = goodUser()) => ({
  revokedAt: null,
  absoluteExpiresAt: new Date(now.getTime() + 3_600_000),
  lastSeenAt: minutesAgo(1),
  idleTimeoutSec: 900,
  tokenVersion: 1,
  user,
  ...over,
});
const ended = { accessEndsAt: minutesAgo(5) };

describe("sessionProblem", () => {
  it("is null for a good session and no_session for none", () => {
    expect(sessionProblem(session(), now)).toBeNull();
    expect(sessionProblem(null, now)).toBe("no_session");
  });

  it.each([
    ["access ended", goodUser(ended), "access_ended"],
    ["staff exited", goodUser({ staff: { status: "EXITED" } }), "staff_exited"],
    ["user disabled", goodUser({ status: "DISABLED" }), "user_disabled"],
    ["no user problem", goodUser(), "revoked"],
  ])("a revoked session with %s says %s", (_n, user, reason) => {
    expect(sessionProblem(session({ revokedAt: minutesAgo(1) }, user), now)).toBe(reason);
  });

  it.each([
    ["access ended", goodUser({ ...ended, tokenVersion: 2 }), "access_ended"],
    ["staff exited", goodUser({ staff: { status: "EXITED" }, tokenVersion: 2 }), "staff_exited"],
    ["user disabled", goodUser({ status: "DISABLED", tokenVersion: 2 }), "user_disabled"],
    ["no user problem", goodUser({ tokenVersion: 2 }), "token_version"],
  ])("a stale token version with %s says %s", (_n, user, reason) => {
    expect(sessionProblem(session({}, user), now)).toBe(reason);
  });

  it("keeps expired and idle ahead of the user's problem, and the user's problem when nothing else fails", () => {
    const user = goodUser(ended);
    expect(sessionProblem(session({ absoluteExpiresAt: minutesAgo(1) }, user), now)).toBe("expired");
    expect(sessionProblem(session({ lastSeenAt: minutesAgo(60) }, user), now)).toBe("idle");
    expect(sessionProblem(session({}, user), now)).toBe("access_ended");
    expect(sessionProblem(session({ revokedAt: minutesAgo(1), absoluteExpiresAt: minutesAgo(1) }, user), now)).toBe("access_ended");
  });

  it("leaves userAccessProblem itself unchanged", () => {
    expect(userAccessProblem(goodUser(ended), now)).toBe("access_ended");
    expect(userAccessProblem(goodUser(), now)).toBeNull();
  });
});
