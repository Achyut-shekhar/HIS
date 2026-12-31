import { describe, expect, it } from "vitest";
import { ApiError } from "./api.js";
import { describeError, sessionEndedMessage } from "./errors.js";

describe("describeError", () => {
  it("adds the reference only for server faults", () => {
    expect(describeError(new ApiError({ code: "internal", title: "Something went wrong", requestId: "r-9" }, 500)).reference).toBe("r-9");
    expect(describeError(new ApiError({ code: "forbidden", title: "No", requestId: "r-9" }, 403)).reference).toBeNull();
  });

  it("says a deceased patient in the same words on every screen", () => {
    const text = describeError(new ApiError({ code: "patient_deceased", title: "x", detail: "server words" }, 409)).message;
    expect(text).toMatch(/This patient has died/);
  });

  it("never shows a raw exception message", () => {
    expect(describeError(new TypeError("cannot read properties of undefined")).message).not.toMatch(/undefined/);
  });

  it("explains why a session ended", () => {
    expect(sessionEndedMessage(new ApiError({ code: "session_ended", reason: "idle" }, 401))).toMatch(/without activity/);
    expect(sessionEndedMessage(new ApiError({ code: "session_compromised" }, 401))).toMatch(/For your safety/);
  });
});

describe("session end words for leavers and suspended staff (TE-A6)", () => {
  it("has words for a suspended staff record", () => {
    expect(sessionEndedMessage({ reason: "staff_suspended" })).toMatch(/suspended.*Contact HR/);
  });
});

describe("session end words for every reason the server can give", () => {
  const FALLBACK = "Your session has ended. Please log in again.";
  const REASONS = ["no_user", "not_a_staff_login", "user_locked", "user_disabled", "no_password", "no_staff_record", "staff_suspended", "staff_exited", "access_ended", "revoked", "token_version", "expired", "idle", "no_session"];

  it("gives each reason its own plain words, never the general fallback", () => {
    const words = REASONS.map((reason) => sessionEndedMessage({ reason }));
    for (const w of words) expect(w).not.toBe(FALLBACK);
    expect(new Set(words).size).toBe(REASONS.length);
  });

  it("says what to do for a switched-off login and a reset password", () => {
    expect(sessionEndedMessage({ reason: "user_disabled" })).toBe("Your login has been switched off. Contact IT if this is wrong.");
    expect(sessionEndedMessage({ reason: "no_password" })).toBe("Your password was reset. Log in with the one-time password IT gives you.");
  });

  it("covers a status it does not name (user_<status>, staff_<status>) and falls back for an unknown reason", () => {
    expect(sessionEndedMessage({ reason: "user_pending" })).toMatch(/Contact IT/);
    expect(sessionEndedMessage({ reason: "staff_on_sabbatical" })).toMatch(/Contact HR/);
    expect(sessionEndedMessage({ reason: "something_new" })).toBe(FALLBACK);
    expect(sessionEndedMessage({})).toBe(FALLBACK);
  });
});
