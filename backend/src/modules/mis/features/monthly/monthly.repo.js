// The SQL of the monthly pack, its release, the audience setting and the scorecards' parts (slice 37, M5 to M9). A pack and everything in it is inserted once, in one transaction, by the system user, and never
// changes (HIS44). Values are BIGINT: read back as Numbers (a count, a number of paise or tenths stays far below 2^53).

const num = (v) => (v === null || v === undefined ? null : Number(v));

// ---- What the builder reads
/** The sum of each daily number over the month's frozen values: Map code -> sum (null when no day has a value for it). */
export async function dailySums(db, from, to) {
  const rows = await db.$queryRaw`
    SELECT measure_code AS code, sum(value)::bigint AS total, count(value)::int AS "withValue" FROM mis_daily_value WHERE date BETWEEN ${from}::date AND ${to}::date GROUP BY measure_code`;
  return new Map(rows.map((r) => [r.code, r.withValue > 0 ? num(r.total) : null]));
}

/** The signed version in force of each KPI: Map code -> { version, formulaVersion, target }. */
export async function signedVersions(db) {
  const rows = await db.$queryRaw`SELECT DISTINCT ON (code) code, version, formula_version AS "formulaVersion", target FROM mis_kpi_definition_version ORDER BY code, version DESC`;
  return new Map(rows.map((r) => [r.code, { version: r.version, formulaVersion: r.formulaVersion, target: r.target }]));
}

/** The staff, their department and whether they have a live login: Map staffId -> { departmentId, hasLogin }. */
export async function staffFacts(db, ids) {
  if (ids.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT s.id::text AS id, s.department_id::text AS "departmentId",
           EXISTS (SELECT 1 FROM app_user u WHERE u.staff_id = s.id AND u.status = 'ACTIVE') AS "hasLogin"
      FROM staff s WHERE s.id = ANY(${ids}::uuid[])`;
  return new Map(rows.map((r) => [r.id, { departmentId: r.departmentId, hasLogin: r.hasLogin }]));
}

// ---- Writing a pack
export async function packIdOfMonth(db, month) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM mis_monthly_pack WHERE month = ${month}`;
  return row?.id ?? null;
}

/** Writes the pack; null when the month already has one. */
export async function insertPack(tx, { month, builtAt, audience, late, releaseAt }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO mis_monthly_pack (month, built_at, audience, late, release_at) VALUES (${month}, ${builtAt}::timestamptz, ${audience}, ${late}::boolean, ${releaseAt}::timestamptz)
    ON CONFLICT (month) DO NOTHING RETURNING id::text AS id`;
  return row?.id ?? null;
}

export function insertValue(tx, { packId, code, version, status, value, numerator, denominator }) {
  return tx.$executeRaw`
    INSERT INTO mis_monthly_value (pack_id, kpi_code, definition_version, status, value, numerator, denominator)
    VALUES (${packId}::uuid, ${code}, ${version}::int, ${status}, ${value}::bigint, ${numerator}::bigint, ${denominator}::bigint)`;
}

export async function insertScorecard(tx, { packId, staffId, departmentId }) {
  const [row] = await tx.$queryRaw`INSERT INTO mis_scorecard (pack_id, staff_id, department_id) VALUES (${packId}::uuid, ${staffId}::uuid, ${departmentId}::uuid) RETURNING id::text AS id`;
  return row.id;
}

export function insertScorecardValue(tx, { scorecardId, code, version, status, value, numerator, denominator }) {
  return tx.$executeRaw`
    INSERT INTO mis_scorecard_value (scorecard_id, kpi_code, definition_version, status, value, numerator, denominator)
    VALUES (${scorecardId}::uuid, ${code}, ${version}::int, ${status}, ${value}::bigint, ${numerator}::bigint, ${denominator}::bigint)`;
}

export function insertDepartmentValue(tx, { packId, departmentId, code, value, numerator, denominator, doctorCount }) {
  return tx.$executeRaw`
    INSERT INTO mis_scorecard_department_value (pack_id, department_id, kpi_code, value, numerator, denominator, doctor_count)
    VALUES (${packId}::uuid, ${departmentId}::uuid, ${code}, ${value}::bigint, ${numerator}::bigint, ${denominator}::bigint, ${doctorCount}::int)`;
}

// ---- Reading packs
const PACK = `p.id::text AS id, p.month, p.audience, p.built_at AS "builtAt", p.late, p.release_at AS "releaseAt", r.released_at AS "releasedAt", r.early AS "releaseEarly", r.reason AS "releaseReason",
  r.released_by_staff_id::text AS "releasedById", rb.full_name AS "releasedByName"`;
const FROM_PACK = `FROM mis_monthly_pack p LEFT JOIN mis_monthly_release r ON r.pack_id = p.id LEFT JOIN staff rb ON rb.id = r.released_by_staff_id`;

export async function packById(db, id) {
  const [row] = await db.$queryRawUnsafe(`SELECT ${PACK} ${FROM_PACK} WHERE p.id = $1::uuid`, id);
  return row ?? null;
}

export async function packByMonth(db, month) {
  const [row] = await db.$queryRawUnsafe(`SELECT ${PACK} ${FROM_PACK} WHERE p.month = $1`, month);
  return row ?? null;
}

/**
 * The packs the caller may see, newest month first, after the month `after`. `visibility`: "ALL" (every pack, the medical superintendent), or "RELEASED_LIVE" (a LIVE pack that is released: its release row exists, or its release time has come).
 * Each row has its KPI count and how many show no number.
 */
export function packPage(db, { visibility, audience, after, limit, now }) {
  return db.$queryRawUnsafe(
    `SELECT ${PACK},
            (SELECT count(*)::int FROM mis_monthly_value v WHERE v.pack_id = p.id) AS "kpiCount",
            (SELECT count(*)::int FROM mis_monthly_value v WHERE v.pack_id = p.id AND v.status <> 'SIGNED') AS "noNumberCount"
       ${FROM_PACK}
      WHERE ($1::text = 'ALL' OR (p.audience = 'LIVE' AND (r.id IS NOT NULL OR p.release_at <= $5::timestamptz)))
        AND ($2::text IS NULL OR p.audience = $2) AND ($3::text IS NULL OR p.month < $3)
      ORDER BY p.month DESC LIMIT $4::int`,
    visibility,
    audience ?? null,
    after ?? null,
    limit,
    now,
  );
}

/** The values of a pack: [{ code, status, value, numerator, denominator, definitionVersion }]. */
export async function valuesOfPack(db, packId) {
  const rows = await db.$queryRaw`SELECT kpi_code AS code, status, value, numerator, denominator, definition_version AS "definitionVersion" FROM mis_monthly_value WHERE pack_id = ${packId}::uuid`;
  return rows.map((r) => ({ code: r.code, status: r.status, value: num(r.value), numerator: num(r.numerator), denominator: num(r.denominator), definitionVersion: r.definitionVersion }));
}

/** The values of the pack of `month` for these codes (the "last month" column): Map code -> value. */
export async function valuesOfMonth(db, month) {
  const rows = await db.$queryRaw`
    SELECT v.kpi_code AS code, v.value FROM mis_monthly_value v JOIN mis_monthly_pack p ON p.id = v.pack_id WHERE p.month = ${month} AND v.status = 'SIGNED'`;
  return new Map(rows.map((r) => [r.code, num(r.value)]));
}

/** The target of the version each KPI was signed under: Map "code|version" -> target. */
export async function versionTargets(db) {
  const rows = await db.$queryRaw`SELECT code, version, target FROM mis_kpi_definition_version`;
  return new Map(rows.map((r) => [`${r.code}|${r.version}`, r.target]));
}

// ---- Release
export async function insertRelease(tx, { packId, releasedAt, early, reason, releasedById }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO mis_monthly_release (pack_id, released_at, early, reason, released_by_staff_id) VALUES (${packId}::uuid, ${releasedAt}::timestamptz, ${early}::boolean, ${reason}, ${releasedById}::uuid)
    ON CONFLICT (pack_id) DO NOTHING RETURNING id::text AS id`;
  return row?.id ?? null;
}

/** LIVE packs past their release time with no release row, oldest first. */
export function duePacks(db, now) {
  return db.$queryRaw`
    SELECT p.id::text AS id, p.month FROM mis_monthly_pack p
     WHERE p.audience = 'LIVE' AND p.release_at <= ${now}::timestamptz AND NOT EXISTS (SELECT 1 FROM mis_monthly_release r WHERE r.pack_id = p.id) ORDER BY p.month`;
}

// ---- The audience setting
const SETTING = `s.id::text AS id, s.live_from_month AS "liveFromMonth", s.reason, s.set_at AS "setAt", s.set_by_staff_id::text AS "setById", st.full_name AS "setByName"`;

export function settings(db) {
  return db.$queryRawUnsafe(`SELECT ${SETTING} FROM mis_monthly_setting s LEFT JOIN staff st ON st.id = s.set_by_staff_id ORDER BY s.set_at DESC, s.created_at DESC, s.id`);
}

export async function settingInForce(db, at) {
  const [row] = await db.$queryRawUnsafe(`SELECT ${SETTING} FROM mis_monthly_setting s LEFT JOIN staff st ON st.id = s.set_by_staff_id WHERE s.set_at <= $1::timestamptz ORDER BY s.set_at DESC, s.created_at DESC, s.id LIMIT 1`, at);
  return row ?? null;
}

export async function settingById(db, id) {
  const [row] = await db.$queryRawUnsafe(`SELECT ${SETTING} FROM mis_monthly_setting s LEFT JOIN staff st ON st.id = s.set_by_staff_id WHERE s.id = $1::uuid`, id);
  return row ?? null;
}

export async function insertSetting(tx, { liveFromMonth, reason, setAt, setById }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO mis_monthly_setting (live_from_month, reason, set_at, set_by_staff_id) VALUES (${liveFromMonth}, ${reason}, ${setAt}::timestamptz, ${setById}::uuid) RETURNING id::text AS id`;
  return row.id;
}
