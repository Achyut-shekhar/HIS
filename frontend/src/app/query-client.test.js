// The app's QueryClient defaults: writes are never repeated or delayed on
// their own, reads retry only what can succeed on a second try, and unused
// data leaves memory after CACHE_GC_MS.
import { describe, expect, it } from "vitest";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { CACHE_GC_MS, createQueryClient } from "./query-client.js";

describe("createQueryClient", () => {
  const defaults = createQueryClient().getDefaultOptions();

  it("never retries a write by itself, and never holds one back to send later", () => {
    expect(defaults.mutations.retry).toBe(false);
    expect(defaults.mutations.networkMode).toBe("always");
  });

  it("retries a read only for network trouble or a busy server, at most 3 times", () => {
    const retry = defaults.queries.retry;
    for (const code of RETRYABLE) {
      expect(retry(0, { code })).toBe(true);
      expect(retry(2, { code })).toBe(true);
      expect(retry(3, { code })).toBe(false);
    }
    for (const code of [PROBLEM.VALIDATION_FAILED, PROBLEM.NOT_FOUND, PROBLEM.FORBIDDEN, PROBLEM.CONFLICT, PROBLEM.RATE_LIMITED, PROBLEM.INTERNAL]) {
      expect(code).toEqual(expect.any(String));
      expect(retry(0, { code })).toBe(false);
    }
    expect(retry(0, new TypeError("bug"))).toBe(false);
    expect(retry(0, undefined)).toBe(false);
  });

  it("backs off between read retries, up to 8 s", () => {
    expect([0, 1, 2, 3, 4, 10].map(defaults.queries.retryDelay)).toEqual([1000, 2000, 4000, 8000, 8000, 8000]);
  });

  it("drops unused data from memory after 5 minutes", () => {
    expect(CACHE_GC_MS).toBe(300_000);
    expect(defaults.queries.gcTime).toBe(CACHE_GC_MS);
    expect(defaults.mutations.gcTime).toBe(CACHE_GC_MS);
  });

  it("makes a separate client each time (tests never share a cache)", () => {
    expect(createQueryClient()).not.toBe(createQueryClient());
  });
});
