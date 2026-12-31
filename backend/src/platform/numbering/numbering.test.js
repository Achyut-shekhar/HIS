// Random numbering: pure, no database. The caller's isTaken (a query under the
// registration lock) is stood in for by a Set.
import { describe, expect, it } from "vitest";
import { isValidUhid } from "@his/shared/uhid";
import { isVerhoeffValid, verhoeffCheckDigit } from "@his/shared/verhoeff";
import { issueRandomNumber, MAX_RANDOM_DIGITS } from "./index.js";

/** A random source that returns the given numbers in order, recording each range it was asked for. */
function scripted(values) {
  const calls = [];
  const random = (min, max) => {
    calls.push([min, max]);
    if (calls.length > values.length) throw new Error("scripted random source ran out");
    return values[calls.length - 1];
  };
  return { random, calls };
}

describe("issueRandomNumber", () => {
  it("1,000 draws are 11 digits, first digit 1-9, Verhoeff-valid UHIDs and distinct", async () => {
    const seen = new Set();
    for (let i = 0; i < 1000; i++) {
      const value = await issueRandomNumber({ digits: 10, isTaken: async (v) => seen.has(v) });
      expect(value).toMatch(/^[1-9]\d{10}$/);
      expect(isVerhoeffValid(value)).toBe(true);
      expect(isValidUhid(value)).toBe(true);
      seen.add(value);
    }
    expect(seen.size).toBe(1000);
  });

  it("draws from the whole range: every first digit 1-9 and every digit in every other position", async () => {
    // With 1,000 uniform draws, missing any of these has probability below 10^-40.
    const values = [];
    for (let i = 0; i < 1000; i++) values.push(await issueRandomNumber({ digits: 10, isTaken: () => false }));
    expect(new Set(values.map((v) => v[0]))).toEqual(new Set("123456789"));
    for (let pos = 1; pos < 10; pos++) {
      expect(new Set(values.map((v) => v[pos])).size).toBe(10);
    }
  });

  it("redraws while the number is taken: isTaken true twice, the third draw is returned", async () => {
    const { random, calls } = scripted([4821993701, 1000000000, 9999999999]);
    const asked = [];
    const value = await issueRandomNumber({
      digits: 10,
      random,
      isTaken: async (v) => {
        asked.push(v);
        return asked.length <= 2;
      },
    });
    expect(asked).toEqual(["48219937010", "10000000008", "99999999993"]);
    expect(value).toBe("99999999993");
    expect(calls).toEqual(Array(3).fill([1_000_000_000, 10_000_000_000]));
  });

  it("throws after 8 draws when every number is taken, and makes no ninth draw", async () => {
    let draws = 0;
    let checks = 0;
    const err = await issueRandomNumber({
      digits: 10,
      random: (min) => {
        draws++;
        return min + draws;
      },
      isTaken: () => {
        checks++;
        return true;
      },
    }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/No free number after 8 draws/);
    expect([draws, checks]).toEqual([8, 8]);
  });

  it("honours a custom number of attempts", async () => {
    let checks = 0;
    await expect(
      issueRandomNumber({ digits: 4, attempts: 3, isTaken: () => (checks++, true) }),
    ).rejects.toThrow(/after 3 draws/);
    expect(checks).toBe(3);
  });

  it("refuses an isTaken answer that is not exactly true or false, rather than issue an unchecked number", async () => {
    for (const answer of [undefined, null, 0, 1, "false", {}]) {
      await expect(issueRandomNumber({ digits: 10, isTaken: async () => answer })).rejects.toThrow(/true or false/);
    }
  });

  it("passes an isTaken failure (a database error) through", async () => {
    const boom = new Error("connection lost");
    await expect(issueRandomNumber({ digits: 10, isTaken: async () => Promise.reject(boom) })).rejects.toBe(boom);
  });

  it("refuses a random source that answers outside its range", async () => {
    for (const bad of [999_999_999, 10_000_000_000, 1.5e9 + 0.5, NaN, "4821993701", -1]) {
      await expect(issueRandomNumber({ digits: 10, random: () => bad, isTaken: () => false })).rejects.toThrow(RangeError);
    }
  });

  it("works for every supported length, the check digit matching the payload", async () => {
    for (let digits = 1; digits <= MAX_RANDOM_DIGITS; digits++) {
      const value = await issueRandomNumber({ digits, isTaken: () => false });
      expect(value).toHaveLength(digits + 1);
      expect(value[0]).not.toBe("0");
      expect(value.at(-1)).toBe(verhoeffCheckDigit(value.slice(0, -1)));
    }
  });

  it.each([
    ["no digits", { isTaken: () => false }],
    ["0 digits", { digits: 0, isTaken: () => false }],
    ["too many digits for crypto.randomInt", { digits: MAX_RANDOM_DIGITS + 1, isTaken: () => false }],
    ["fractional digits", { digits: 9.5, isTaken: () => false }],
    ["no isTaken", { digits: 10 }],
    ["0 attempts", { digits: 10, isTaken: () => false, attempts: 0 }],
    ["unbounded attempts", { digits: 10, isTaken: () => false, attempts: Infinity }],
    ["a random that is not a function", { digits: 10, isTaken: () => false, random: 4 }],
  ])("refuses bad arguments: %s", async (_, args) => {
    await expect(issueRandomNumber(args)).rejects.toThrow(TypeError);
  });
});
