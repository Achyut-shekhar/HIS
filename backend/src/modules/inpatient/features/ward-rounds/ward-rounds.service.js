// Ward rounds (slice 19, W9): per admitted patient of a department on a hospital date, who last did a round, whether the patient was seen
// that day, and (added by the nursing part) the latest early-warning band and whether it needs review. Not-seen patients first. The HOD
// sees their own department, the medical superintendent every department (or one). Past dates are recomputed as of that day's due time.
// Computed from the rows, never stored: one query for the admissions, two for the round facts, whatever the count.
import { Prisma } from "@prisma/client";
import { dayOfStay } from "@his/shared/inpatient-rules";
import { roundDueInstant } from "@his/shared/ews-rules";
import { hospitalDate } from "@his/shared/dates";
import { problems } from "#platform/http/problem.js";
import { getRoundDueTime } from "#platform/settings/index.js";
import { iso, patientView, person } from "../../internal/common.js";
import { CARE, seenFlags, seesAllDepartments } from "../../internal/ward-care.js";
import { scopeOf } from "../../internal/common.js";
import { ADMISSION_COLUMNS, ADMISSION_FROM, departmentOfStaff } from "../../internal/views.js";

/** The admissions IN_WARD on `date` (reached the ward by the end of it), as ADMISSION_COLUMNS rows, optionally of one department. */
export function admittedOn(db, { date, departmentId, ownDepartmentId = null, units = null }) {
  const dept = departmentId ? Prisma.sql`AND a.department_id = ${departmentId}::uuid` : Prisma.empty;
  // Slice 23: a unit-scoped holder (the ICU doctor) sees the patients whose CURRENT bed is in their units, plus their own department's if they also hold it hospital-wide.
  const who =
    units === null
      ? Prisma.empty
      : ownDepartmentId
        ? Prisma.sql`AND (a.department_id = ${ownDepartmentId}::uuid OR sb.unit_id = ANY(${units}::uuid[]))`
        : Prisma.sql`AND sb.unit_id = ANY(${units}::uuid[])`;
  return db.$queryRaw`
    SELECT ${ADMISSION_COLUMNS} ${ADMISSION_FROM}
     WHERE a.status = 'IN_WARD' AND a.ward_arrived_at IS NOT NULL AND hospital_date(a.ward_arrived_at) <= ${date}::date ${dept} ${who}`;
}

/**
 * GET /inpatient/rounds?date=&departmentId=: { date, dueTime, asOf, departmentId, rows }. `extra(rows, { date, asOf })` lets the nursing part add
 * the early-warning fields to each row (a Map admission id -> { band, scoredAt, needsReview }): see WardRoundRow.
 */
export async function wardRounds({ prisma, caller, query, now, extra = null }) {
  const today = hospitalDate(now);
  const date = query.date ?? today;
  let departmentId = query.departmentId ?? null;
  const scope = scopeOf(caller, CARE.OVERSEE);
  const unitHeld = scope && scope.units.size > 0 ? [...scope.units] : null; // the ICU doctor's units
  let ownDepartmentId = null;
  if (!seesAllDepartments(caller) && scope && !scope.all) {
    // Unit grant only: the patients in the granted units' beds (an ICU doctor's); a department filter narrows them further.
    if (departmentId !== null) {
      const [d] = await prisma.$queryRaw`SELECT 1 AS yes FROM department WHERE id = ${departmentId}::uuid`;
      if (!d) throw problems.notFound();
    }
  } else if (!seesAllDepartments(caller)) {
    const own = await departmentOfStaff(prisma, caller.staffId);
    if (unitHeld === null) {
      if (own === null || (departmentId !== null && departmentId !== own)) throw problems.notFound(); // another department's rounds: nothing there for them
      departmentId = own;
    } else if (own !== null) {
      ownDepartmentId = own; // hospital-wide (own department) and unit grants together: the department's patients and the units'
    }
  } else if (departmentId !== null) {
    const [d] = await prisma.$queryRaw`SELECT 1 AS yes FROM department WHERE id = ${departmentId}::uuid`;
    if (!d) throw problems.notFound();
  }
  const dueTime = await getRoundDueTime(prisma);
  const asOf = date === today ? now : date > today ? now : roundDueInstant(date, dueTime);
  const unitsOnly = !seesAllDepartments(caller) && scope ? unitHeld : null;
  const admissions = await admittedOn(prisma, { date, departmentId, ownDepartmentId, units: unitsOnly });
  const flags = await seenFlags(prisma, admissions, { now, date });
  const more = extra ? await extra(admissions, { date, asOf, now }) : new Map();
  const rows = admissions.map((r) => {
    const f = flags.get(r.id);
    const e = more.get(r.id) ?? { band: null, scoredAt: null, needsReview: false };
    return {
      admissionId: r.id,
      admissionNo: r.admissionNo,
      patient: (({ id, uhid, fullName, sex, ageText }) => ({ id, uhid, fullName, sex, ageText }))(patientView(r, hospitalDate(asOf))),
      ward: r.bedUnitId ? { id: r.bedUnitId, name: r.bedUnitName } : null,
      bed: r.bedId ? { id: r.bedId, code: r.bedCode } : null,
      consultant: person(r.consultantStaffId, r.consultantName),
      department: { id: r.departmentId, name: r.departmentName },
      daysSinceAdmission: dayOfStay(r.wardArrivedAt, asOf),
      lastRoundAt: f.lastRoundAt,
      lastRoundBy: f.lastRoundBy,
      seenToday: f.seenToday,
      notSeenToday: f.notSeenToday,
      band: e.band,
      scoredAt: e.scoredAt === null ? null : iso(e.scoredAt),
      needsReview: e.needsReview,
      missedDoses24h: e.missedDoses24h ?? 0,
      rejectedByPharmacy: e.rejectedByPharmacy ?? 0,
      diet: e.diet ?? null,
    };
  });
  rows.sort(
    (a, b) =>
      Number(b.notSeenToday) - Number(a.notSeenToday) ||
      Number(b.needsReview) - Number(a.needsReview) ||
      (a.ward?.name ?? "").localeCompare(b.ward?.name ?? "") ||
      (a.bed?.code ?? "").localeCompare(b.bed?.code ?? "") ||
      a.admissionId.localeCompare(b.admissionId),
  );
  return { date, dueTime, asOf: iso(asOf), departmentId, rows };
}
