import { describe, expect, it } from "vitest";
import { NEW_ATTEMPT, newAttempt, nextAttempt, SAME_ATTEMPT } from "./submit-attempt.js";

function counterKeys() {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
}

describe("change submit attempt", () => {
  it("keeps one key across checks, sends, retries and corrections", () => {
    const makeKey = counterKeys();
    const first = newAttempt(makeKey);
    let a = first;
    for (const event of ["check", "send", "failed", "retry", "retry", "edit", "check", "send"]) a = nextAttempt(a, event, makeKey);
    expect(a).toBe(first);
    expect(a.key).toBe("00000000-0000-4000-8000-000000000001");
  });

  it.each(["submitted", "new", "open"])("gets a new key after %s", (event) => {
    const makeKey = counterKeys();
    const a = newAttempt(makeKey);
    const b = nextAttempt(a, event, makeKey);
    expect(b.key).not.toBe(a.key);
    expect(nextAttempt(b, "retry", makeKey)).toBe(b);
  });

  it("knows every event once, and refuses others", () => {
    expect([...SAME_ATTEMPT, ...NEW_ATTEMPT]).toHaveLength(new Set([...SAME_ATTEMPT, ...NEW_ATTEMPT]).size);
    expect(() => nextAttempt(newAttempt(), "whatever")).toThrow(TypeError);
  });

  it("makes different UUID v4 keys with crypto.randomUUID by default", () => {
    const keys = new Set(Array.from({ length: 100 }, () => newAttempt().key));
    expect(keys.size).toBe(100);
    for (const k of keys) expect(k).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("refuses a key the server would refuse", () => {
    expect(() => newAttempt(() => "abc")).toThrow(TypeError);
    expect(() => newAttempt(() => "00000000-0000-1000-8000-000000000000")).toThrow(TypeError); // v1
    expect(() => newAttempt(() => undefined)).toThrow(TypeError);
  });
});
