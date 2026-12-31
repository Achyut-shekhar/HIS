// Date-only values across the Prisma boundary, including a real DATE column.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDb } from "#test/helpers.js";
import { createPrisma } from "./client.js";
import { fromDbDate, toDbDate } from "./dates.js";
import { SYSTEM_USER_ID, withTx } from "./tx.js";

describe("toDbDate / fromDbDate", () => {
  it.each([["2026-03-31"], ["2028-02-29"], ["1900-01-01"], ["1969-12-31"], ["9999-12-31"]])("round-trips %s", (d) => {
    const date = toDbDate(d);
    expect(date.toISOString()).toBe(`${d}T00:00:00.000Z`);
    expect(fromDbDate(date)).toBe(d);
  });

  it.each([["2026-02-30"], ["2026-2-3"], ["31/03/2026"], ["2026-03-31T00:00:00Z"], [""], [null], [new Date("2026-03-31")], [20260331]])(
    "toDbDate refuses %j without echoing it",
    (bad) => {
      const err = (() => {
        try {
          toDbDate(bad);
        } catch (e) {
          return e;
        }
      })();
      expect(err).toBeInstanceOf(TypeError);
      if (typeof bad === "string" && bad) expect(err.message).not.toContain(bad);
    },
  );

  it("fromDbDate passes null through for a nullable column", () => {
    expect(fromDbDate(null)).toBeNull();
    expect(fromDbDate(undefined)).toBeNull();
  });

  it("fromDbDate refuses a timestamp, which would slice to the wrong day", () => {
    // 2026-03-31 03:00 IST is 2026-03-30 in UTC.
    expect(() => fromDbDate(new Date("2026-03-30T21:30:00Z"))).toThrow(RangeError);
  });

  it("fromDbDate refuses what is not a Date", () => {
    for (const bad of ["2026-03-31", 0, {}, new Date("nope")]) expect(() => fromDbDate(bad)).toThrow(TypeError);
  });

  it("fromDbDate refuses a year that does not fit YYYY", () => {
    expect(() => fromDbDate(new Date(Date.UTC(10000, 0, 1)))).toThrow(RangeError);
  });
});

describe("a DATE column", () => {
  let prisma;
  beforeAll(() => {
    prisma = createPrisma({ url: testDb().appUrl, poolMax: 2 });
  });
  afterAll(() => prisma.$disconnect());

  it("stores the day toDbDate gives, reads back the same day, and ::text agrees", async () => {
    const staff = await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
      const designation = await tx.designation.findUniqueOrThrow({ where: { code: "IT_ADMIN" }, select: { id: true } });
      return tx.staff.create({
        data: { employeeNo: `E-${randomUUID().slice(0, 8)}`, fullName: "Date Check", designationId: designation.id, joinedOn: toDbDate("2026-03-31") },
        select: { id: true, joinedOn: true },
      });
    });
    expect(fromDbDate(staff.joinedOn)).toBe("2026-03-31");
    const [row] = await prisma.$queryRaw`SELECT joined_on::text AS "joinedOn" FROM staff WHERE id = ${staff.id}::uuid`;
    expect(row.joinedOn).toBe("2026-03-31");
  });
});
