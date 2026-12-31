// Designations (with the roles each suggests) and departments.

/** Every designation by name, active or not, each with its suggested roles by name: [{ id, code, name, active, suggestedRoles }]. */
export function designationsWithRoles(db) {
  return db.designation.findMany({
    orderBy: [{ name: "asc" }, { code: "asc" }],
    select: {
      id: true,
      code: true,
      name: true,
      active: true,
      suggestedRoles: { select: { role: { select: { id: true, code: true, name: true } } } },
    },
  });
}

/** Active departments by name: [{ id, code, name }]. */
export function activeDepartments(db) {
  return db.department.findMany({ where: { active: true }, orderBy: [{ name: "asc" }, { code: "asc" }], select: { id: true, code: true, name: true } });
}

/** One department by id: { id, code, name } | null. */
export function findDepartment(db, id) {
  return db.department.findUnique({ where: { id }, select: { id: true, code: true, name: true } });
}

/** Whether any department (active or retired) already uses `code`. */
export function departmentCodeTaken(db, code) {
  return db.department.findUnique({ where: { code }, select: { id: true } }).then(Boolean);
}

/** Whether an active department already uses `name`, ignoring case. */
export async function activeDepartmentNameTaken(db, name) {
  const rows = await db.$queryRaw`SELECT 1 FROM department WHERE active = true AND lower(name) = lower(${name}) LIMIT 1`;
  return rows.length > 0;
}

/** Create an active department; returns { id, code, name }. */
export function insertDepartment(tx, { code, name }) {
  return tx.department.create({ data: { code, name, active: true }, select: { id: true, code: true, name: true } });
}
