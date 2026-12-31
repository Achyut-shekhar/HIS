// Result reads for a doctor who holds the read permission for a UNIT only (the ICU doctor, slice 23 F4): allowed for the visits of the
// admissions the database says they are a doctor of (ipd_doctor_may: the admission's current bed is in their unit); anything else is a 404.
// A hospital-wide holder passes untouched, as before.
import { problems } from "#platform/http/problem.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A route parameter as a uuid, or null: the lookups compare uuid to uuid so the primary key index is used. */
export const asUuid = (v) => (typeof v === "string" && UUID.test(v) ? v : null);

/**
 * Route guard. `encounterOf(prisma, params)` answers the visit's encounter id (or null). Sets `req.unitDoctor = true` for a unit-scoped doctor.
 * `alsoPass`: permission codes any of which, held hospital-wide, lets the caller through (the words-only status reads).
 * `recordsEnded` (slice 26, MR-A2): the medical records department (records.chart.read) reads the visit of an ENDED admission, in full, so an officer can code the stay from its reports.
 */
export function unitDoctorReader({ prisma, code, encounterOf, alsoPass = [], recordsEnded = true }) {
  return async (req, _res, next) => {
    const permissions = req.auth?.permissions;
    if ([code, ...alsoPass].some((c) => permissions?.get(c)?.all === true)) return next();
    const recordsReader = recordsEnded && permissions?.get("records.chart.read")?.all === true;
    if (!permissions?.get(code) && !recordsReader) throw problems.forbidden();
    const encounterId = await encounterOf(prisma, req.params);
    if (!encounterId || !UUID.test(encounterId)) throw problems.notFound();
    if (!permissions?.get(code)) {
      const [e] = await prisma.$queryRaw`SELECT EXISTS (SELECT 1 FROM admission a WHERE a.encounter_id = ${encounterId}::uuid AND a.status = 'ENDED') AS ok`;
      if (e?.ok !== true) throw problems.notFound();
      req.unitDoctor = true;
      return next();
    }
    const [r] = await prisma.$queryRaw`SELECT ipd_doctor_may(${encounterId}::uuid, ${req.auth.userId}::uuid, ${code}) AS ok`;
    if (r?.ok !== true) throw problems.notFound();
    req.unitDoctor = true;
    next();
  };
}
