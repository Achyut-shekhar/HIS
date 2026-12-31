import { describe, expect, it } from "vitest";
import { countsWords } from "./words.js";

describe("countsWords for the slice 31 jobs (TE-A5)", () => {
  it("prints plain words for the renewal and exit counts", () => {
    expect(countsWords({ resolved: 0, raised_d60: 1, raised_expired: 2 })).toBe("alerts resolved: 0, 60-day alerts raised: 1, expired alerts raised: 2");
    expect(countsWords({ exited: 1, grants_revoked: 4, sessions_revoked: 2 })).toBe("people ended: 1, role grants revoked: 4, sessions revoked: 2");
  });
});
