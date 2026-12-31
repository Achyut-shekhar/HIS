// Money (BIGINT paise) across the Prisma boundary, including a real BIGINT.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDb } from "#test/helpers.js";
import { createPrisma } from "./client.js";
import { fromDbPaise, toDbPaise } from "./money.js";

describe("toDbPaise / fromDbPaise", () => {
  it.each([[0], [1], [125050], [1_000_000_000], [Number.MAX_SAFE_INTEGER]])("round-trips %i", (n) => {
    const big = toDbPaise(n);
    expect(typeof big).toBe("bigint");
    expect(big).toBe(BigInt(n));
    expect(fromDbPaise(big)).toBe(n);
    expect(fromDbPaise(String(n))).toBe(n);
  });

  it("toDbPaise refuses what is not a whole number of paise, without echoing it", () => {
    for (const bad of [-1, 1.5, 2 ** 53, NaN, Infinity, "125050", 5n, null, undefined]) {
      let err;
      try {
        toDbPaise(bad);
      } catch (e) {
        err = e;
      }
      expect(err, String(bad)).toBeInstanceOf(TypeError);
      expect(err.message).not.toMatch(/[0-9]{2,}/);
    }
  });

  it("fromDbPaise passes null through for a nullable column", () => {
    expect(fromDbPaise(null)).toBeNull();
  });

  it("fromDbPaise refuses undefined: a missing column is a bug, not a null amount", () => {
    expect(() => fromDbPaise(undefined)).toThrow(TypeError);
  });

  it("fromDbPaise refuses numbers, decimals, signs and padded or odd text", () => {
    for (const bad of [125050, 1.5, "-5", "+5", "1.50", "05", " 5", "5 ", "", "1e3", "0x10", {}, []]) {
      expect(() => fromDbPaise(bad), JSON.stringify(bad)).toThrow(TypeError);
    }
  });

  it("fromDbPaise refuses a negative or an amount a number cannot hold exactly", () => {
    expect(() => fromDbPaise(-1n)).toThrow(RangeError);
    expect(() => fromDbPaise(2n ** 53n)).toThrow(RangeError);
    expect(() => fromDbPaise(String(2n ** 53n))).toThrow(RangeError);
    expect(() => fromDbPaise("99999999999999999999")).toThrow(TypeError); // too long to be a safe integer
  });
});

describe("a BIGINT through Prisma", () => {
  let prisma;
  beforeAll(() => {
    prisma = createPrisma({ url: testDb().appUrl, poolMax: 1 });
  });
  afterAll(() => prisma.$disconnect());

  it("comes back as a BigInt, or as text with ::text, and both read as the same paise", async () => {
    const [row] = await prisma.$queryRaw`SELECT ${toDbPaise(9_007_199_254_740_991)}::bigint AS big, 125050::bigint::text AS txt`;
    expect(typeof row.big).toBe("bigint");
    expect(fromDbPaise(row.big)).toBe(Number.MAX_SAFE_INTEGER);
    expect(row.txt).toBe("125050");
    expect(fromDbPaise(row.txt)).toBe(125050);
  });
});
