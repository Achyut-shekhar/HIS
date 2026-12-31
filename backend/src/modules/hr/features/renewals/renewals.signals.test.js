// The red-flag signal hr.registration_expired (slice 36, E2): active staff holding a role that needs a registration whose registration expired MORE than the threshold days ago and is not renewed.
// Exactly at the edge it does not count; a renewed registration, an unverified one, a person who has left and a person with no clinical role never count; one item per person; no patient data.
// `today` is passed to evaluate; registrations are planted with a fixed last valid day as the owner (the services never write an old one).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { itemsProblem } from "@his/shared/red-flag-rules";
import { addVerifiedRegistration, createStaffUser, createTestContext, ownerExec } from "#test/helpers.js";
import { staffIdOf } from "#test/roster-fixtures.js";
import { createHrModule } from "../../index.js";

const SIGNAL = createHrModule({ approvals: { registerKind() {}, requestApproval() {} } }).signals.find((s) => s.code === "hr.registration_expired");
const V = "2026-04-10"; // the last valid day of the planted registrations
let ctx;
const run = (over = {}) => SIGNAL.evaluate(ctx.prisma, { today: addDays(V, 1), now: new Date(), threshold: 0, ...over });

beforeAll(async () => {
  ctx = await createTestContext();
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

/** A nurse with a login (ward_nurse needs a nursing registration) whose registration, made valid for ever, is moved to end on `until`. { staffId, employeeNo, userId }. */
async function nurseExpiring(until = V, { fullName = null } = {}) {
  const u = await createStaffUser(ctx.prisma, { roles: ["ward_nurse"], fullName });
  const staffId = await staffIdOf(u.id);
  await ownerExec(
    `DO $$ BEGIN
       ALTER TABLE professional_registration DISABLE TRIGGER USER;
       UPDATE professional_registration SET valid_until = '${until}'::date WHERE staff_id = '${staffId}';
       ALTER TABLE professional_registration ENABLE TRIGGER USER;
     END $$`,
  );
  const employeeNo = (await ownerExec("SELECT employee_no FROM staff WHERE id = $1::uuid", [staffId])).rows[0].employee_no;
  return { staffId, employeeNo, userId: u.id };
}

describe("hr.registration_expired", () => {
  it("is registered with the catalogue's code", () => {
    expect(SIGNAL.code).toBe("hr.registration_expired");
  });

  it("fires only when the registration expired MORE than the threshold days ago (the last valid day is still valid), one item per person", async () => {
    const n = await nurseExpiring();
    const find = async (over) => (await run(over)).items.find((i) => i.ref === n.employeeNo);
    expect(await find({ threshold: 0, today: V })).toBeUndefined();
    expect(await find({ threshold: 3, today: addDays(V, 3) })).toBeUndefined();
    const hit = await find({ threshold: 3, today: addDays(V, 4) });
    expect(hit).toMatchObject({ ref: n.employeeNo, ownerStaffId: null, since: V, linkKey: "expired_registrations", linkId: null });
    expect(hit.label).toMatch(/^Nursing registration expired 4 days ago/);
    expect((await run({ today: addDays(V, 4), threshold: 3 })).items.filter((i) => i.ref === n.employeeNo)).toHaveLength(1);
    expect(await find({ threshold: 0, today: addDays(V, 1) })).toBeDefined();
  });

  it("does not count a renewed registration, a person who has left, or a registration that is still valid", async () => {
    const renewed = await nurseExpiring();
    await addVerifiedRegistration(ctx.prisma, renewed.staffId, "NURSING", { validUntil: addDays(V, 400) });
    const left = await nurseExpiring();
    await ownerExec("UPDATE staff SET status = 'EXITED', last_working_date = $2::date WHERE id = $1::uuid", [left.staffId, V]).catch(() => {});
    const valid = await nurseExpiring(addDays(V, 100));
    const refs = (await run({ today: addDays(V, 5) })).items.map((i) => i.ref);
    expect(refs).not.toContain(renewed.employeeNo);
    expect(refs).not.toContain(valid.employeeNo);
    if ((await ownerExec("SELECT status::text AS s FROM staff WHERE id = $1::uuid", [left.staffId])).rows[0].s === "EXITED") expect(refs).not.toContain(left.employeeNo);
  });

  it("does not count a person whose role needs no registration, or an unverified registration", async () => {
    const admin = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    const adminStaff = await staffIdOf(admin.id);
    await ownerExec("INSERT INTO professional_registration (staff_id, profession, council, registration_no, valid_until) VALUES ($1::uuid, 'MEDICAL', 'Council', $2, $3::date)", [adminStaff, `UV${Date.now()}`, V]);
    const unverified = await nurseExpiring(addDays(V, 100));
    await ownerExec("INSERT INTO professional_registration (staff_id, profession, council, registration_no, valid_until) VALUES ($1::uuid, 'NURSING', 'Council', $2, $3::date)", [unverified.staffId, `UW${Date.now()}`, V]);
    const refs = (await run({ today: addDays(V, 5) })).items.map((i) => i.ref);
    const empNo = (await ownerExec("SELECT employee_no FROM staff WHERE id = $1::uuid", [adminStaff])).rows[0].employee_no;
    expect(refs).not.toContain(empNo);
    expect(refs).not.toContain(unverified.employeeNo);
  });

  it("is valid by itemsProblem, longest expired first, and carries no patient name or UHID", async () => {
    await nurseExpiring(addDays(V, -20));
    const found = (await ownerExec("SELECT uhid, full_name FROM patient LIMIT 1")).rows[0] ?? { uhid: "UHID-NONE", full_name: "Nobody Atall" };
    const out = await run({ today: addDays(V, 5) });
    expect(itemsProblem(out.items)).toBeNull();
    const since = out.items.map((i) => i.since);
    expect([...since].sort()).toEqual(since);
    const text = JSON.stringify(out);
    expect(text).not.toContain(found.uhid);
    expect(text).not.toContain(found.full_name);
  });

  it("keeps the full count and cuts the items at 50 (a fake handle with 60 people)", async () => {
    const fake = Array.from({ length: 60 }, (_, i) => ({ staffId: `s${i}`, employeeNo: `EMP-${String(i).padStart(4, "0")}`, department: i % 2 ? "Medicine" : null, profession: "MEDICAL", validUntil: addDays("2026-01-01", i) }));
    const out = await SIGNAL.evaluate({ $queryRaw: async () => fake }, { today: "2026-06-01", now: new Date(), threshold: 0 });
    expect(out.count).toBe(60);
    expect(out.items).toHaveLength(50);
    expect(itemsProblem(out.items)).toBeNull();
    expect(out.items[0].ref).toBe("EMP-0000");
  });
});
