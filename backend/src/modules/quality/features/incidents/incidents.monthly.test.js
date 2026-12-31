// The monthly measures qa.incidents, qa.incidents_serious, qa.falls, qa.medication_errors and qa.pressure_injuries (slice 37): incidents reported in a month (hospital dates, both sides of
// midnight IST), the graded category over the reported one, declined ones left out, counts only. Rows are planted as the owner (the services stamp every incident with today). Synthetic data.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStaffUser, createTestContext, createUnit } from "#test/helpers.js";
import { staffIdOf } from "#test/roster-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { createQualityModule } from "../../index.js";

const M = { from: "2019-03-01", to: "2019-03-31" };
const DEFS = Object.fromEntries(createQualityModule().monthly.map((d) => [d.code, d]));
let ctx;
let unitId;
let staffId;
const get = async (code, month = M) => DEFS[code].hospital(ctx.prisma, month);

/** Plants an incident reported at `at`; `graded` ({ category }) makes it INVESTIGATING with that graded category. */
async function plant({ at, category = "OTHER", status = "REPORTED", graded = null, serious = false }) {
  const number = `IR-2019-${String(Math.floor(100000 + Math.random() * 899999))}`;
  await ownerSql(
    ["qa_incident"],
    `INSERT INTO qa_incident (id, number, reported_by_staff_id, reported_at, occurred_at, unit_id, category, description, reporter_harm, status, serious,
                             graded_harm, graded_category, graded_by_staff_id, graded_at, investigator_staff_id, investigation_due_on, declined_reason)
     VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz, $4::timestamptz, $5::uuid, $6, 'A synthetic test report of something that happened.', 'MILD', $7, $8,
             $9, $10, $11::uuid, $12::timestamptz, $13::uuid, $14::date, $15)`,
    [randomUUID(), number, staffId, at, unitId, category, status, serious, graded ? "MODERATE" : null, graded?.category ?? null, graded ? staffId : null, graded ? at : null, graded ? staffId : null, graded ? "2019-06-01" : null, status === "DECLINED" ? "Not an incident." : null],
  );
}

beforeAll(async () => {
  ctx = await createTestContext();
  unitId = (await createUnit(ctx.prisma, { kind: "WARD" })).id;
  staffId = await staffIdOf((await createStaffUser(ctx.prisma, { roles: [] })).id);
}, 120_000);
afterAll(() => ctx?.close());

describe("quality monthly incident measures", () => {
  it("are registered with the catalogue's codes, each with a hospital form and no byDoctor", () => {
    for (const code of ["qa.incidents", "qa.incidents_serious", "qa.falls", "qa.medication_errors", "qa.pressure_injuries"]) {
      expect(DEFS[code], code).toBeDefined();
      expect(DEFS[code].byDoctor).toBeUndefined();
    }
  });

  it("counts an empty month as 0", async () => {
    for (const code of ["qa.incidents", "qa.incidents_serious", "qa.falls", "qa.medication_errors", "qa.pressure_injuries"]) expect(await get(code, { from: "2019-01-01", to: "2019-01-31" })).toBe(0);
  });

  it("counts what was reported in the month: 00:00:00 IST of the 1st and 23:59:59 IST of the last day in, the second before and after out; the graded category wins", async () => {
    await plant({ at: stamp("2019-02-28", "23:59:59"), category: "PATIENT_FALL" }); // the month before
    await plant({ at: stamp("2019-04-01", "00:00:00"), category: "PATIENT_FALL", serious: true }); // the month after
    await plant({ at: stamp("2019-03-01", "00:00:00"), category: "PATIENT_FALL" });
    await plant({ at: stamp("2019-03-31", "23:59:59"), category: "OTHER", status: "INVESTIGATING", graded: { category: "MEDICATION_ERROR" }, serious: true }); // reported OTHER, graded MEDICATION_ERROR
    await plant({ at: stamp("2019-03-15", "12:00:00"), category: "PATIENT_FALL", status: "INVESTIGATING", graded: { category: "PRESSURE_INJURY" } }); // reported fall, graded pressure injury
    await plant({ at: stamp("2019-03-16", "12:00:00"), category: "PRESSURE_INJURY" });
    await plant({ at: stamp("2019-03-17", "12:00:00"), category: "PATIENT_FALL", status: "DECLINED" }); // declined: not counted
    expect(await get("qa.incidents")).toBe(4);
    expect(await get("qa.incidents_serious")).toBe(1);
    expect(await get("qa.falls")).toBe(1); // the first-day one; the regraded one is not a fall
    expect(await get("qa.medication_errors")).toBe(1);
    expect(await get("qa.pressure_injuries")).toBe(2);
    expect(await get("qa.incidents", { from: "2019-02-01", to: "2019-02-28" })).toBe(1);
    expect(await get("qa.incidents", { from: "2019-04-01", to: "2019-04-30" })).toBe(1);
    expect(await get("qa.incidents_serious", { from: "2019-04-01", to: "2019-04-30" })).toBe(1);
  });

  it("returns plain integers: no patient, reporter or text", async () => {
    for (const code of Object.keys(DEFS).filter((c) => c.startsWith("qa.") && DEFS[c].byDoctor === undefined && /incident|falls|medication|pressure/.test(c))) {
      const v = await get(code);
      expect(Number.isInteger(v), code).toBe(true);
    }
  });
});
