// The ICU doctor is granted only for an ICU-kind unit (slice 23, finding ICU-5): the admin API answers 422 for a ward or a hospital-wide grant, and the
// user_role_icu_doctor_unit trigger (HIS31) refuses the same in SQL.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addVerifiedRegistration, asSystem, createStaffUser, createTestContext, createUnit, loginAs } from "#test/helpers.js";
import { pgCode } from "../db/tx.js";

const URL = "/api/v1/admin/users";
const key = () => ({ "Idempotency-Key": randomUUID() });
let ctx;
let admin;
let icuDoctorRole;

beforeAll(async () => {
  ctx = await createTestContext();
  admin = await loginAs(ctx, { roles: ["it_admin"] });
  icuDoctorRole = (await ctx.prisma.role.findFirstOrThrow({ where: { code: "icu_doctor" }, select: { id: true } })).id;
});
afterAll(() => ctx.close());

async function doctor() {
  const u = await createStaffUser(ctx.prisma, { roles: [] });
  const { staffId } = await ctx.prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { staffId: true } });
  await addVerifiedRegistration(ctx.prisma, staffId, "MEDICAL");
  return u;
}

describe("icu_doctor grants", () => {
  it("are refused (422, nothing written) for a ward unit and for no unit, and made for an ICU unit", async () => {
    const who = await doctor();
    const ward = await createUnit(ctx.prisma, { kind: "WARD" });
    const icu = await createUnit(ctx.prisma, { kind: "ICU" });
    const onWard = await admin.browser.post(`${URL}/${who.id}/grants`, { roleId: icuDoctorRole, unitId: ward.id }, key());
    expect([onWard.status, onWard.body.errors?.[0]?.field]).toEqual([422, "unitId"]);
    const wide = await admin.browser.post(`${URL}/${who.id}/grants`, { roleId: icuDoctorRole }, key());
    expect(wide.status).toBe(422);
    expect(await ctx.prisma.userRole.count({ where: { userId: who.id, roleId: icuDoctorRole } })).toBe(0);
    const ok = await admin.browser.post(`${URL}/${who.id}/grants`, { roleId: icuDoctorRole, unitId: icu.id }, key());
    expect(ok.status).toBe(201);
  });

  it("are refused by the database for a ward unit and for no unit (HIS31)", async () => {
    const who = await doctor();
    const ward = await createUnit(ctx.prisma, { kind: "WARD" });
    const insert = (unit) =>
      asSystem(ctx.prisma, (tx) => tx.$executeRaw`INSERT INTO user_role (user_id, role_id, unit_id) VALUES (${who.id}::uuid, ${icuDoctorRole}::uuid, ${unit}::uuid)`).then(
        () => "accepted",
        (e) => pgCode(e),
      );
    expect(await insert(ward.id)).toBe("HIS31");
    expect(await insert(null)).toBe("HIS31");
  });
});
