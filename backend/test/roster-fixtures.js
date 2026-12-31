// Fixtures for the roster tests (slice 30, part 1): a ward with beds, departments, people who can be rostered (nurses, doctors), a nursing superintendent, heads of
// department, an HR manager and a ward nurse. Every unit, department and person is new per call, with a unique code, so files that share a database never meet.
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { mondayOf } from "@his/shared/roster-rules";
import { BED_CLASS_SEED, ensureBeds, seedInpatientReference } from "#modules/inpatient/index.js";
import { asSystem, createDepartment, createService, createStaffUser, createUnit, loginAs, ownerExec } from "./helpers.js";

export const HR = "/api/v1/hr";
export const key = () => ({ "Idempotency-Key": randomUUID() });

/** This week's Monday (hospital date, from the real clock) and the Monday `n` weeks on. */
export const monday = (n = 0, now = new Date()) => addDays(mondayOf(hospitalDate(now)), 7 * n);

/** A GENERAL bed class exists (a bed needs one). */
export async function ensureBedClass(ctx) {
  const have = (await ownerExec("SELECT 1 FROM bed_class WHERE code = 'GENERAL'")).rows;
  if (have.length > 0) return;
  const exists = (await ownerExec("SELECT 1 FROM billable_service WHERE code = 'BED-GENERAL'")).rows;
  if (exists.length === 0) await createService(ctx.prisma, { code: "BED-GENERAL", category: "ACCOMMODATION", name: "Room GENERAL" });
  await seedInpatientReference(ctx.prisma, { seed: { GENERAL: BED_CLASS_SEED.GENERAL } });
}

/** A unit of `kind` with `beds` active beds: { id, code }. */
export async function unitWithBeds(ctx, { kind = "WARD", beds = 6 } = {}) {
  const unit = await createUnit(ctx.prisma, { kind });
  if (beds > 0) {
    await ensureBedClass(ctx);
    const tag = randomUUID().slice(0, 6).toUpperCase();
    await ensureBeds(ctx.prisma, [{ unitId: unit.id, bedClass: "GENERAL", codes: Array.from({ length: beds }, (_, i) => `R${tag}${i}`) }]);
  }
  return unit;
}

const designationIds = new Map();
async function designation(ctx, code) {
  if (!designationIds.has(code)) designationIds.set(code, (await ctx.prisma.designation.findUniqueOrThrow({ where: { code }, select: { id: true } })).id);
  return designationIds.get(code);
}

/** A staff record (no login): a staff nurse by default. { id, fullName }. */
export async function newStaff(ctx, { designationCode = "STAFF_NURSE", departmentId = null, status = "ACTIVE", lastWorkingDate = null, name } = {}) {
  const designationId = await designation(ctx, designationCode);
  const fullName = name ?? `Rostered ${randomUUID().slice(0, 6)}`;
  const staff = await asSystem(ctx.prisma, (tx) =>
    tx.staff.create({ data: { employeeNo: `RF-${randomUUID().slice(0, 8)}`, fullName, designationId, departmentId, status: "ACTIVE", joinedOn: new Date(Date.UTC(2026, 0, 1)) }, select: { id: true, fullName: true } }),
  );
  if (status !== "ACTIVE" || lastWorkingDate !== null) {
    await ownerExec("UPDATE staff SET status = $2::hr_staff_status, last_working_date = $3::date WHERE id = $1::uuid", [staff.id, status, lastWorkingDate]);
  }
  return staff;
}

/** A login whose staff record is a staff nurse of `departmentId` (the self-service person): { user, browser, staffId }. */
export async function nurseLogin(ctx, { departmentId = null } = {}) {
  const l = await loginAs(ctx, { roles: [], departmentId });
  const [row] = (await ownerExec("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [l.user.id])).rows;
  await ownerExec("UPDATE staff SET designation_id = $2::uuid WHERE id = $1::uuid", [row.id, await designation(ctx, "STAFF_NURSE")]);
  return { ...l, staffId: row.id };
}

/** The people every roster test needs: { ns, hod1, hod2, hrm, ms, dept1, dept2 }. Logins are hospital-wide (the heads of department too), as the seed grants Dr Panwar. */
export async function rosterWorld(ctx) {
  const [dept1, dept2] = await Promise.all([createDepartment(ctx.prisma), createDepartment(ctx.prisma)]);
  const [ns, hod1, hod2, hrm, ms] = await Promise.all([
    loginAs(ctx, { roles: ["nursing_superintendent"] }),
    loginAs(ctx, { roles: ["head_of_department"], departmentId: dept1.id }),
    loginAs(ctx, { roles: ["head_of_department"], departmentId: dept2.id }),
    loginAs(ctx, { roles: ["hr_manager"] }),
    loginAs(ctx, { roles: ["medical_superintendent"] }),
  ]);
  return { ns, hod1, hod2, hrm, ms, dept1, dept2 };
}

/** The staff id of a login. */
export async function staffIdOf(userId) {
  return (await ownerExec("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [userId])).rows[0].id;
}

/** Makes an empty DRAFT roster through the API: the roster. */
export async function makeRoster(who, scope, weekStart) {
  const res = await who.browser.post(`${HR}/rosters`, { ...scope, weekStart }, key());
  if (res.status !== 201) throw new Error(`makeRoster: ${res.status} ${res.body?.code}`);
  return res.body.roster;
}
/** Adds shifts through the API (a list of { staffId, date, shift }): the roster. */
export async function addShifts(who, roster, entries) {
  const res = await who.browser.post(`${HR}/rosters/${roster.id}/entries`, { version: roster.version, entries }, key());
  if (res.status !== 200) throw new Error(`addShifts: ${res.status} ${res.body?.code}`);
  return res.body.roster;
}
/** Sets a norm through the API. */
export async function setNorm(who, scope, over) {
  const res = await who.browser.post(`${HR}/staffing-norms`, { ...scope, patientsPerStaff: null, minimumStaff: 1, ...over }, key());
  if (res.status !== 201) throw new Error(`setNorm: ${res.status} ${res.body?.code}`);
  return res.body.norm;
}

export { createStaffUser };

/** Two new departments, each with a head of department (hospital-wide login in the department): { dept1, hod1, dept2, hod2 }. */
export async function deptWorld(ctx) {
  const [dept1, dept2] = await Promise.all([createDepartment(ctx.prisma), createDepartment(ctx.prisma)]);
  const [hod1, hod2] = await Promise.all([
    loginAs(ctx, { roles: ["head_of_department"], departmentId: dept1.id }),
    loginAs(ctx, { roles: ["head_of_department"], departmentId: dept2.id }),
  ]);
  return { dept1, hod1, dept2, hod2 };
}
