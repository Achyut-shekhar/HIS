// Reads and writes of bed setup and room classes and deposits (slice 17, W12). Raw SQL, money as text. The writers are the approval kinds'
// apply only; the database (HIS23: bed_guard, bed_class_guard, deposit_rule_guard, unit_setup_guard) is the backstop.
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";

export const BED_KIND = "inpatient.bed_setup";
export const MONEY_KIND = "inpatient.money_setup";

// ---- wards and beds
export const departments = (db) => db.$queryRaw`SELECT id::text AS id, name FROM department WHERE active ORDER BY name, id`;
export const activeDepartment = async (db, id) => (await db.$queryRaw`SELECT id::text AS id, name FROM department WHERE id = ${id}::uuid AND active`)[0] ?? null;
export const classes = (db) => db.$queryRaw`SELECT id::text AS id, code::text AS code, name FROM bed_class WHERE active ORDER BY code`;
export const classByCode = async (db, code) => (await db.$queryRaw`SELECT id::text AS id, code::text AS code, name, active FROM bed_class WHERE code = ${code}::inpatient_ward_type`)[0] ?? null;

export const wardRows = (db) => db.$queryRaw`
  SELECT u.id::text AS id, u.code, u.name, u.kind::text AS kind, u.active, u.version, d.id::text AS "departmentId", d.name AS "departmentName"
    FROM unit u LEFT JOIN department d ON d.id = u.department_id WHERE u.kind IN ('WARD', 'ICU') ORDER BY u.name, u.code`;
export const bedRows = (db) => db.$queryRaw`
  SELECT b.id::text AS id, b.unit_id::text AS "unitId", b.code, c.code::text AS "bedClass", c.name AS "className", b.state::text AS state, b.active, b.version
    FROM bed b JOIN bed_class c ON c.id = b.bed_class_id JOIN unit u ON u.id = b.unit_id WHERE u.kind IN ('WARD', 'ICU') ORDER BY b.code`;

export const unitById = async (db, id) =>
  (await db.$queryRaw`SELECT id::text AS id, code, name, kind::text AS kind, active, version FROM unit WHERE id = ${id}::uuid AND kind IN ('WARD', 'ICU')`)[0] ?? null;
export const lockUnit = async (db, id) =>
  (await db.$queryRaw`SELECT id::text AS id, code, name, kind::text AS kind, active, version FROM unit WHERE id = ${id}::uuid AND kind IN ('WARD', 'ICU') FOR UPDATE`)[0] ?? null;
export const unitCodeTaken = async (db, code) => (await db.$queryRaw`SELECT 1 AS one FROM unit WHERE code = ${code}`).length > 0;
export const activeBedCount = async (db, unitId) => (await db.$queryRaw`SELECT count(*)::int AS n FROM bed WHERE unit_id = ${unitId}::uuid AND active`)[0].n;

export const bedById = async (db, id) =>
  (await db.$queryRaw`SELECT b.id::text AS id, b.code, b.unit_id::text AS "unitId", c.code::text AS "bedClass", c.name AS "className", b.state::text AS state, b.active, b.version
    FROM bed b JOIN bed_class c ON c.id = b.bed_class_id WHERE b.id = ${id}::uuid`)[0] ?? null;
export const lockBed = async (db, id) =>
  (await db.$queryRaw`SELECT b.id::text AS id, b.code, b.unit_id::text AS "unitId", c.code::text AS "bedClass", c.name AS "className", b.state::text AS state, b.active, b.version
    FROM bed b JOIN bed_class c ON c.id = b.bed_class_id WHERE b.id = ${id}::uuid FOR UPDATE OF b`)[0] ?? null;
export const takenBedCodes = async (db, codes) => (await db.$queryRaw`SELECT code FROM bed WHERE code = ANY(${codes}::text[]) ORDER BY code`).map((r) => r.code);

export async function insertUnit(tx, { code, name, kind, departmentId }) {
  const [row] = await tx.$queryRaw`INSERT INTO unit (code, name, kind, department_id) VALUES (${code}, ${name}, ${kind}::platform_unit_kind, ${departmentId}::uuid) RETURNING id::text AS id`;
  return row.id;
}
/** 1 when the unit was at `baseVersion`, else 0. */
export const renameUnit = (tx, { id, name, baseVersion }) =>
  tx.$executeRaw`UPDATE unit SET name = ${name}, version = version + 1 WHERE id = ${id}::uuid AND version = ${baseVersion}`;
export const setUnitActive = (tx, { id, active, baseVersion }) =>
  tx.$executeRaw`UPDATE unit SET active = ${active}, version = version + 1 WHERE id = ${id}::uuid AND version = ${baseVersion}`;
export const insertBeds = (tx, { unitId, bedClassId, codes }) =>
  tx.$executeRaw`INSERT INTO bed (code, unit_id, bed_class_id) SELECT c, ${unitId}::uuid, ${bedClassId}::uuid FROM unnest(${codes}::text[]) AS c ORDER BY c`;
/** Names the approved request to the bed trigger (it checks the request itself), then moves the bed's class. */
export async function setBedClass(tx, { id, bedClassId, baseVersion, requestId }) {
  await tx.$executeRaw`SELECT set_config('app.setup_request_id', ${requestId}, true)`;
  return tx.$executeRaw`UPDATE bed SET bed_class_id = ${bedClassId}::uuid, version = version + 1 WHERE id = ${id}::uuid AND version = ${baseVersion}`;
}
export async function setBedActive(tx, { id, active, baseVersion, requestId }) {
  await tx.$executeRaw`SELECT set_config('app.setup_request_id', ${requestId}, true)`;
  return tx.$executeRaw`UPDATE bed SET active = ${active}, version = version + 1 WHERE id = ${id}::uuid AND version = ${baseVersion}`;
}

// ---- room classes and deposit rules
export const services = (db) => db.$queryRaw`SELECT id::text AS id, code, name FROM billable_service WHERE active AND category = 'ACCOMMODATION' ORDER BY name, code`;
export const accommodationService = async (db, id) =>
  (await db.$queryRaw`SELECT id::text AS id, code, name FROM billable_service WHERE id = ${id}::uuid AND active AND category = 'ACCOMMODATION'`)[0] ?? null;

export const moneyClasses = async (db) =>
  (await db.$queryRaw`
    SELECT c.id::text AS id, c.code::text AS code, c.name, c.version, s.id::text AS "serviceId", s.code AS "serviceCode", s.name AS "serviceName",
           r.id::text AS "ruleId", r.minimum_paise::text AS minimum, r.low_balance_paise::text AS low, r.status AS "ruleStatus", r.version AS "ruleVersion"
      FROM bed_class c JOIN billable_service s ON s.id = c.service_id LEFT JOIN deposit_rule r ON r.bed_class_id = c.id
     WHERE c.active ORDER BY c.code`).map(moneyClassView);
export function moneyClassView(r) {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    version: r.version,
    service: { id: r.serviceId, code: r.serviceCode, name: r.serviceName },
    rule: r.ruleId ? { id: r.ruleId, minimumPaise: fromDbPaise(r.minimum), lowBalancePaise: fromDbPaise(r.low), status: r.ruleStatus, version: r.ruleVersion } : null,
  };
}
export const moneyClassByCode = async (db, code, { lock = false } = {}) => {
  const rows = lock
    ? await db.$queryRaw`
        SELECT c.id::text AS id, c.code::text AS code, c.name, c.version, s.id::text AS "serviceId", s.code AS "serviceCode", s.name AS "serviceName",
               r.id::text AS "ruleId", r.minimum_paise::text AS minimum, r.low_balance_paise::text AS low, r.status AS "ruleStatus", r.version AS "ruleVersion"
          FROM bed_class c JOIN billable_service s ON s.id = c.service_id LEFT JOIN deposit_rule r ON r.bed_class_id = c.id
         WHERE c.code = ${code}::inpatient_ward_type AND c.active FOR UPDATE OF c`
    : await db.$queryRaw`
        SELECT c.id::text AS id, c.code::text AS code, c.name, c.version, s.id::text AS "serviceId", s.code AS "serviceCode", s.name AS "serviceName",
               r.id::text AS "ruleId", r.minimum_paise::text AS minimum, r.low_balance_paise::text AS low, r.status AS "ruleStatus", r.version AS "ruleVersion"
          FROM bed_class c JOIN billable_service s ON s.id = c.service_id LEFT JOIN deposit_rule r ON r.bed_class_id = c.id
         WHERE c.code = ${code}::inpatient_ward_type AND c.active`;
  return rows[0] ? moneyClassView(rows[0]) : null;
};
export const updateClass = (tx, { id, name, serviceId, baseVersion, requestId }) =>
  tx.$executeRaw`UPDATE bed_class SET name = ${name}, service_id = ${serviceId}::uuid, approval_request_id = ${requestId}::uuid, version = version + 1 WHERE id = ${id}::uuid AND version = ${baseVersion}`;
export const approveRule = (tx, { ruleId, minimumPaise, lowBalancePaise, baseVersion, requestId }) =>
  tx.$executeRaw`UPDATE deposit_rule SET minimum_paise = ${toDbPaise(minimumPaise)}, low_balance_paise = ${toDbPaise(lowBalancePaise)}, status = 'APPROVED',
                        approval_request_id = ${requestId}::uuid, version = version + 1 WHERE id = ${ruleId}::uuid AND version = ${baseVersion}`;

// ---- pending proposals
/** Whether a PENDING request of `kind` is about `targetId` (any op, or only `ops`). */
export async function pendingOnTarget(db, kind, targetId, ops = null) {
  const rows = await db.$queryRaw`
    SELECT 1 AS one FROM approval_request r JOIN master_change c ON c.id = r.subject_id AND c.kind = r.kind
     WHERE r.kind = ${kind} AND r.status = 'PENDING' AND c.target_id = ${targetId}::uuid AND (${ops}::text[] IS NULL OR c.op = ANY(${ops}::text[])) LIMIT 1`;
  return rows.length > 0;
}
/** Whether a PENDING WARD_CREATE asks for this ward code. */
export async function pendingWardCode(db, code) {
  const rows = await db.$queryRaw`
    SELECT 1 AS one FROM approval_request r JOIN master_change c ON c.id = r.subject_id AND c.kind = r.kind
     WHERE r.kind = ${BED_KIND} AND r.status = 'PENDING' AND c.op = 'WARD_CREATE' AND c.payload #>> '{change,code}' = ${code} LIMIT 1`;
  return rows.length > 0;
}

/** The proposals of `kind` with their staff names: PENDING ones, or only request `id` whatever its status. */
export function pendingRows(db, kind, id = null) {
  return db.$queryRaw`
    SELECT r.id::text AS "approvalId", c.op, c.target_id::text AS "targetId", c.payload, r.created_at AS "requestedAt",
           his_user_staff_id(r.created_by_id)::text AS "staffId", his_user_staff_name(r.created_by_id) AS "fullName"
      FROM approval_request r JOIN master_change c ON c.id = r.subject_id AND c.kind = r.kind
     WHERE r.kind = ${kind} AND ((${id}::uuid IS NULL AND r.status = 'PENDING') OR r.id = ${id}::uuid)
     ORDER BY r.created_at, r.id`;
}
export const unitsByIds = (db, ids) => db.$queryRaw`SELECT id::text AS id, code, name FROM unit WHERE id = ANY(${ids}::uuid[])`;
export const bedsByIds = (db, ids) => db.$queryRaw`SELECT id::text AS id, code, unit_id::text AS "unitId" FROM bed WHERE id = ANY(${ids}::uuid[])`;
export const classesByIds = (db, ids) => db.$queryRaw`SELECT id::text AS id, code::text AS code, name FROM bed_class WHERE id = ANY(${ids}::uuid[])`;
