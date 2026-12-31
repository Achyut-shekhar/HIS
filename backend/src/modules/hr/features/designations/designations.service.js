// The reference lists the staff and grant screens need: designations, each
// with the roles it suggests (D11: IT still chooses what to grant), and the
// active departments, plus direct department creation by IT administrators.
import { PROBLEM } from "@his/shared/problems";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import * as repo from "./designations.repo.js";

/** The Idempotency-Key scope of POST /hr/departments. */
export const CREATE_DEPARTMENT_SCOPE = "hr.department_create";
/** Advisory lock serializing direct department creation across transactions. */
export const DEPARTMENT_LOCK = "hr.department";
/** How long a create waits if another department write holds the lock, before 503 try_again. */
export const DEPARTMENT_LOCK_TIMEOUT = "3s";

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0);

/** GET /hr/designations: [{ id, code, name, active, suggestedRoles: [{ id, code, name }] }]. */
export async function listDesignations(db) {
  const rows = await repo.designationsWithRoles(db);
  return rows.map((d) => ({
    id: d.id,
    code: d.code,
    name: d.name,
    active: d.active,
    suggestedRoles: d.suggestedRoles.map((s) => ({ id: s.role.id, code: s.role.code, name: s.role.name })).sort(byName),
  }));
}

/** GET /hr/departments: active departments by name, [{ id, code, name }]. */
export const listDepartments = (db) => repo.activeDepartments(db);

/**
 * POST /hr/departments: add one active department, once per Idempotency-Key.
 * Enforces unique code across active and retired departments and unique name
 * (ignoring case) among active departments. Returns { status: 201, replayed, department }.
 */
export async function createDepartment({ prisma, ctx, idem, body }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${DEPARTMENT_LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      await lockByName(tx, DEPARTMENT_LOCK);
      if (await repo.departmentCodeTaken(tx, body.code)) {
        throw new HttpProblem(409, PROBLEM.DUPLICATE, "A department with this code already exists", { fields: ["code"] });
      }
      if (await repo.activeDepartmentNameTaken(tx, body.name)) {
        throw new HttpProblem(409, PROBLEM.DUPLICATE, "A department with this name already exists", { fields: ["name"] });
      }
      const department = await repo.insertDepartment(tx, { code: body.code, name: body.name });
      return { status: 201, resourceId: department.id, department };
    });
  });
  const department = out.department ?? (await repo.findDepartment(prisma, out.resourceId));
  return { status: out.status, replayed: out.replayed, department };
}
