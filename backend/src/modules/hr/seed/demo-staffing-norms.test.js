// The default staffing norms (slice 30, WF3): per unit kind, once, idempotent, never over a norm changed in the app.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, createUnit, ownerExec } from "#test/helpers.js";
import { seedDemoStaffingNorms } from "./demo-staffing-norms.js";

let ctx;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.close();
});

const norms = async (unitId) =>
  (await ownerExec("SELECT shift::text AS shift, patients_per_staff AS ratio, minimum_staff AS min FROM hr_staffing_norm WHERE unit_id = $1::uuid ORDER BY shift", [unitId])).rows.map((r) => `${r.shift} ${r.ratio ?? "-"} ${r.min}`);

describe("seedDemoStaffingNorms", () => {
  it("gives a ward, an emergency unit, a theatre and an OPD unit the WF3 defaults once, and changes nothing on a re-run", async () => {
    const [ward, ed, ot, opd] = await Promise.all(["WARD", "EMERGENCY", "OT", "OPD"].map((kind) => createUnit(ctx.prisma, { kind })));
    const first = await seedDemoStaffingNorms(ctx.prisma, { departmentCodes: [] });
    expect(first.units).toEqual(expect.arrayContaining([ward.code, ed.code, ot.code, opd.code]));
    expect(await norms(ward.id)).toEqual(["EVENING 6 1", "MORNING 6 1", "NIGHT 8 1"]);
    expect(await norms(ed.id)).toEqual(["EVENING - 3", "MORNING - 3", "NIGHT - 2"]);
    expect(await norms(ot.id)).toEqual(["EVENING - 2", "MORNING - 2", "NIGHT - 1"]);
    expect(await norms(opd.id)).toEqual(["MORNING - 2"]);
    const second = await seedDemoStaffingNorms(ctx.prisma, { departmentCodes: [] });
    expect(second.units).not.toContain(ward.code);
    expect(await norms(ward.id)).toHaveLength(3);
  });

  it("gives a department at least 1 doctor at NIGHT and 2 GENERAL, and leaves a changed scope alone", async () => {
    const [dept] = (await ownerExec("INSERT INTO department (code, name) VALUES ('NRM' || substr(md5(random()::text), 1, 6), 'Norm test') RETURNING id::text AS id, code")).rows;
    const r = await seedDemoStaffingNorms(ctx.prisma, { departmentCodes: [dept.code] });
    expect(r.departments).toEqual([dept.code]);
    const rows = (await ownerExec("SELECT shift::text AS shift, minimum_staff AS min FROM hr_staffing_norm WHERE department_id = $1::uuid ORDER BY shift", [dept.id])).rows;
    expect(rows).toEqual([{ shift: "NIGHT", min: 1 }, { shift: "GENERAL", min: 2 }].sort((a, b) => (a.shift < b.shift ? -1 : 1)));
    expect((await seedDemoStaffingNorms(ctx.prisma, { departmentCodes: [dept.code] })).departments).toEqual([]);
  });
});
