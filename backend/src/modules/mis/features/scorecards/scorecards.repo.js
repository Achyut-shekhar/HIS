// The SQL of the doctor scorecards, their department figures and the queries (slice 37, M6, M8, M10). Rows are only ever inserted (HIS44 otherwise).

const num = (v) => (v === null || v === undefined ? null : Number(v));

const HEAD = `c.id::text AS id, c.pack_id::text AS "packId", p.month, p.audience, p.built_at AS "builtAt", p.release_at AS "releaseAt", r.released_at AS "releasedAt",
  c.staff_id::text AS "staffId", s.full_name AS "staffName", c.department_id::text AS "departmentId", d.name AS "departmentName"`;
const FROM = `FROM mis_scorecard c JOIN mis_monthly_pack p ON p.id = c.pack_id LEFT JOIN mis_monthly_release r ON r.pack_id = p.id LEFT JOIN staff s ON s.id = c.staff_id LEFT JOIN department d ON d.id = c.department_id`;

export async function scorecardById(db, id) {
  const [row] = await db.$queryRawUnsafe(`SELECT ${HEAD}, (SELECT count(*)::int FROM mis_scorecard_query q WHERE q.scorecard_id = c.id) AS "queryCount" ${FROM} WHERE c.id = $1::uuid`, id);
  return row ?? null;
}

/**
 * The scorecards of one scope. `own` is the caller's staff id (the doctor's own, from the build) or null; `packId` narrows to one pack or null; `scope` is "ALL" (every scorecard of the pack, the medical
 * superintendent), or { all, department } for the released-LIVE readers: `all` every released LIVE scorecard, `department` those of that department (a uuid or null). Newest month first, then doctor name; after
 * the cursor (month, name, id).
 */
export function scorecardPage(db, { packId, own, scope, now, after, limit }) {
  const everyone = scope === "ALL";
  return db.$queryRawUnsafe(
    `SELECT ${HEAD}, (SELECT count(*)::int FROM mis_scorecard_query q WHERE q.scorecard_id = c.id) AS "queryCount" ${FROM}
      WHERE ($1::uuid IS NULL OR c.pack_id = $1::uuid)
        AND ($2::boolean
             OR ($3::uuid IS NOT NULL AND c.staff_id = $3::uuid AND p.audience = 'LIVE')
             OR (p.audience = 'LIVE' AND (r.id IS NOT NULL OR p.release_at <= $4::timestamptz) AND ($5::boolean OR ($6::uuid IS NOT NULL AND c.department_id = $6::uuid))))
        AND ($7::text IS NULL OR p.month < $7::text OR (p.month = $7::text AND (coalesce(s.full_name, ''), c.id::text) > ($8::text, $9::text)))
      ORDER BY p.month DESC, coalesce(s.full_name, ''), c.id LIMIT $10::int`,
    packId ?? null,
    everyone,
    own ?? null,
    now,
    everyone || scope?.all === true,
    scope?.department ?? null,
    after?.month ?? null,
    after?.name ?? "",
    after?.id ?? "",
    limit,
  );
}

export async function valuesOfScorecard(db, scorecardId) {
  const rows = await db.$queryRaw`SELECT kpi_code AS code, status, value, numerator, denominator, definition_version AS "definitionVersion" FROM mis_scorecard_value WHERE scorecard_id = ${scorecardId}::uuid`;
  return rows.map((r) => ({ code: r.code, status: r.status, value: num(r.value), numerator: num(r.numerator), denominator: num(r.denominator), definitionVersion: r.definitionVersion }));
}

/** The department figures stored for a department of a pack, and how many doctors with a scorecard it has. */
export async function departmentValues(db, packId, departmentId) {
  if (!departmentId) return [];
  const rows = await db.$queryRaw`
    SELECT kpi_code AS code, value, numerator, denominator, doctor_count AS "doctorCount" FROM mis_scorecard_department_value WHERE pack_id = ${packId}::uuid AND department_id = ${departmentId}::uuid`;
  return rows.map((r) => ({ code: r.code, value: num(r.value), numerator: num(r.numerator), denominator: num(r.denominator), doctorCount: r.doctorCount }));
}

export async function doctorsInDepartment(db, packId, departmentId) {
  if (!departmentId) return 0;
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n FROM mis_scorecard WHERE pack_id = ${packId}::uuid AND department_id = ${departmentId}::uuid`;
  return row.n;
}

/** The department of a staff record, or null. */
export async function departmentOfStaff(db, staffId) {
  if (!staffId) return null;
  const [row] = await db.$queryRaw`SELECT department_id::text AS id FROM staff WHERE id = ${staffId}::uuid`;
  return row?.id ?? null;
}

// ---- Queries
const QUERY = `q.id::text AS id, q.text, q.raised_at AS "raisedAt", q.raised_by_staff_id::text AS "raisedById", rb.full_name AS "raisedByName", q.scorecard_id::text AS "scorecardId",
  a.id::text AS "answerId", a.text AS "answerText", a.answered_at AS "answeredAt", a.answered_by_staff_id::text AS "answeredById", ab.full_name AS "answeredByName"`;
const FROM_QUERY = `FROM mis_scorecard_query q LEFT JOIN mis_scorecard_query_answer a ON a.query_id = q.id LEFT JOIN staff rb ON rb.id = q.raised_by_staff_id LEFT JOIN staff ab ON ab.id = a.answered_by_staff_id`;

export function queriesOfScorecard(db, scorecardId) {
  return db.$queryRawUnsafe(`SELECT ${QUERY} ${FROM_QUERY} WHERE q.scorecard_id = $1::uuid ORDER BY q.raised_at, q.id`, scorecardId);
}

export async function queryById(db, id) {
  const [row] = await db.$queryRawUnsafe(`SELECT ${QUERY} ${FROM_QUERY} WHERE q.id = $1::uuid`, id);
  return row ?? null;
}

export async function countQueries(db, scorecardId) {
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n FROM mis_scorecard_query WHERE scorecard_id = ${scorecardId}::uuid`;
  return row.n;
}

export async function insertQuery(tx, { scorecardId, text, raisedAt, raisedById }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO mis_scorecard_query (scorecard_id, text, raised_at, raised_by_staff_id) VALUES (${scorecardId}::uuid, ${text}, ${raisedAt}::timestamptz, ${raisedById}::uuid) RETURNING id::text AS id`;
  return row.id;
}

export async function insertAnswer(tx, { queryId, text, answeredAt, answeredById }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO mis_scorecard_query_answer (query_id, text, answered_at, answered_by_staff_id) VALUES (${queryId}::uuid, ${text}, ${answeredAt}::timestamptz, ${answeredById}::uuid)
    ON CONFLICT (query_id) DO NOTHING RETURNING id::text AS id`;
  return row?.id ?? null;
}

/** The pack lock the database's query and release guards take: serialises the count of queries with the release. */
export function lockPack(tx, packId) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${packId}::text, 0)) WHERE coalesce(current_setting('app.user_id', true), '') <> ''`;
}

/** Queries for the medical superintendent's list: newest first, after the cursor (raised_at, id), of one state or both. */
export function queryPage(db, { state, after, limit }) {
  return db.$queryRawUnsafe(
    `SELECT ${QUERY}, p.month, c.staff_id::text AS "doctorId", ds.full_name AS "doctorName"
       ${FROM_QUERY} JOIN mis_scorecard c ON c.id = q.scorecard_id JOIN mis_monthly_pack p ON p.id = c.pack_id LEFT JOIN staff ds ON ds.id = c.staff_id
      WHERE ($1::text IS NULL OR ($1 = 'OPEN' AND a.id IS NULL) OR ($1 = 'ANSWERED' AND a.id IS NOT NULL))
        AND ($2::timestamptz IS NULL OR (q.raised_at, q.id::text) < ($2::timestamptz, $3::text))
      ORDER BY q.raised_at DESC, q.id DESC LIMIT $4::int`,
    state ?? null,
    after?.raisedAt ?? null,
    after?.id ?? "",
    limit,
  );
}

export async function scorecardOfQuery(db, queryId) {
  const [row] = await db.$queryRaw`
    SELECT c.id::text AS "scorecardId", c.staff_id::text AS "doctorId" FROM mis_scorecard_query q JOIN mis_scorecard c ON c.id = q.scorecard_id WHERE q.id = ${queryId}::uuid`;
  return row ?? null;
}
