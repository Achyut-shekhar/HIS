// The measure patients.registrations (slice 36): by the hospital date of the record's creation (both sides of midnight IST), merged-away records left out, and a
// duplicate merged later lowers the count of the date it was registered (the recount a restatement is made from). Synthetic data only.
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createTestContext, ownerClient } from "#test/helpers.js";
import { mergeRecords } from "#test/merge-fixtures.js";
import { createPatient } from "#test/opd-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { registrationsMeasure } from "./registration.measures.js";

let ctx;
const measure = registrationsMeasure();
const count = (date) => measure.count(ctx.prisma, { date });
const registeredAt = async (iso) => {
  const p = await createPatient(ctx.prisma);
  await ownerSql(["patient"], "UPDATE patient SET created_at = $2::timestamptz WHERE id = $1::uuid", [p.id, iso]);
  return p;
};

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }) });
});
afterAll(() => ctx.close());

describe("patients.registrations", () => {
  const date = addDays(hospitalDate(new Date()), -600);

  it("counts the patients of the hospital date: 23:59:59 IST is that day, 00:00:00 IST the next", async () => {
    expect(await count(date)).toBe(0);
    await registeredAt(stamp(addDays(date, -1), "23:59:59")); // the day before
    await registeredAt(stamp(date, "00:00:00"));
    await registeredAt(stamp(date, "23:59:59"));
    await registeredAt(stamp(addDays(date, 1), "00:00:00")); // the day after
    expect(await count(date)).toBe(2);
    expect(await count(addDays(date, -1))).toBe(1);
    expect(await count(addDays(date, 1))).toBe(1);
    expect(await count(date)).toBe(2); // the same date counted again gives the same number
  });

  it("leaves out a patient merged away, and a merge made later restates the date", async () => {
    const day = addDays(date, 10);
    const a = await registeredAt(stamp(day, "10:00:00"));
    const b = await registeredAt(stamp(day, "11:00:00"));
    expect(await count(day)).toBe(2);
    const owner = await ownerClient();
    try {
      await mergeRecords(owner, a.id, b.id);
    } finally {
      await owner.end();
    }
    expect(await count(day)).toBe(1);
  });

  it("counts an unidentified emergency patient (a patient record all the same)", async () => {
    const day = addDays(date, 20);
    const p = await registeredAt(stamp(day, "09:00:00"));
    await ownerSql(["patient"], "UPDATE patient SET is_unknown = true, full_name = 'Unknown male, about 35', name_key = 'unknownmale', birth_date_estimated = true WHERE id = $1::uuid", [p.id]);
    expect(await count(day)).toBe(1);
  });
});
