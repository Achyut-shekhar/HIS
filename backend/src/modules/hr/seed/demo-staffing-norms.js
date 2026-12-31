// The default staffing norms (slice 30, E2, WF3), for the demo and for a hospital that starts from the defaults: ward MORNING and EVENING 1 nurse per 6 beds, NIGHT 1 per 8; the ICU 1 per
// bed every shift and the HDU 1 per 2; emergency at least 3 by day and 2 at night; the OT at least 2 MORNING and EVENING, 1 NIGHT; an OPD unit at least 2 MORNING; a department at least
// 1 doctor at NIGHT and 2 GENERAL. The hospital confirms them (open decision WF3); each is a row the nursing superintendent or the head of department changes through the app, with history.
//
// Written as the system user, once per unit or department: a scope that already has any norm is left alone (so a re-run, a later day or an older database adds nothing and never undoes a change
// made through the app). `validFrom` is a fixed date, not today, so a roster for this week has the norm for every day of it. Idempotent.
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";

/** The first day the seeded norms apply from. */
export const DEFAULT_NORMS_FROM = "2026-01-01";

const SHIFT_NORMS = {
  WARD: [["MORNING", 6, 1], ["EVENING", 6, 1], ["NIGHT", 8, 1]],
  ICU: [["MORNING", 1, 1], ["EVENING", 1, 1], ["NIGHT", 1, 1]],
  HDU: [["MORNING", 2, 1], ["EVENING", 2, 1], ["NIGHT", 2, 1]],
  EMERGENCY: [["MORNING", null, 3], ["EVENING", null, 3], ["NIGHT", null, 2]],
  OT: [["MORNING", null, 2], ["EVENING", null, 2], ["NIGHT", null, 1]],
  OPD: [["MORNING", null, 2]],
  DEPARTMENT: [["NIGHT", null, 1], ["GENERAL", null, 2]],
};

/** The norm set (key of SHIFT_NORMS) of a unit: the HDU by its code, an ICU or a ward by its kind. */
const setOf = (unit) => (unit.code === "HDU" ? "HDU" : unit.kind);

/**
 * Seeds the defaults for every active unit of a nursing roster kind and for the departments named (default MEDICINE) that have no norm yet.
 * Returns { units, departments }: the codes that got norms.
 */
export async function seedDemoStaffingNorms(prisma, { departmentCodes = ["MEDICINE"], validFrom = DEFAULT_NORMS_FROM } = {}) {
  const report = { units: [], departments: [] };
  await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    const units = await tx.$queryRaw`
      SELECT u.id::text AS id, u.code, u.kind::text AS kind FROM unit u
       WHERE u.active AND u.kind::text IN ('WARD', 'ICU', 'EMERGENCY', 'OT', 'OPD')
         AND NOT EXISTS (SELECT 1 FROM hr_staffing_norm n WHERE n.unit_id = u.id) ORDER BY u.code`;
    for (const u of units) {
      for (const [shift, ratio, minimum] of SHIFT_NORMS[setOf(u)] ?? []) {
        await tx.$executeRaw`
          INSERT INTO hr_staffing_norm (unit_id, shift, patients_per_staff, minimum_staff, valid_from)
          VALUES (${u.id}::uuid, ${shift}::hr_roster_shift, ${ratio}::int, ${minimum}::int, ${validFrom}::date)`;
      }
      report.units.push(u.code);
    }
    const departments = await tx.$queryRaw`
      SELECT d.id::text AS id, d.code FROM department d
       WHERE d.active AND d.code = ANY(${departmentCodes}::text[]) AND NOT EXISTS (SELECT 1 FROM hr_staffing_norm n WHERE n.department_id = d.id) ORDER BY d.code`;
    for (const d of departments) {
      for (const [shift, ratio, minimum] of SHIFT_NORMS.DEPARTMENT) {
        await tx.$executeRaw`
          INSERT INTO hr_staffing_norm (department_id, shift, patients_per_staff, minimum_staff, valid_from)
          VALUES (${d.id}::uuid, ${shift}::hr_roster_shift, ${ratio}::int, ${minimum}::int, ${validFrom}::date)`;
      }
      report.departments.push(d.code);
    }
  });
  return report;
}
