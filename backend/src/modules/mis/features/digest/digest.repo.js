// The SQL of the digest and its audience setting (slice 36, E6). A digest and its flags are inserted once, in one transaction, and never change (HIS44). JSON columns hold numbers, codes, names of staff and
// record numbers; never a patient.


export async function digestIdOfDate(db, date) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM mis_digest WHERE date = ${date}::date`;
  return row?.id ?? null;
}

/** The date of the latest digest before `date`, or null. */
export async function previousDigestDate(db, date) {
  const [row] = await db.$queryRaw`SELECT to_char(max(date), 'YYYY-MM-DD') AS d FROM mis_digest WHERE date < ${date}::date`;
  return row?.d ?? null;
}

/** Writes the digest; null when the date already has one (another run built it first). */
export async function insertDigest(tx, { date, builtAt, audience, late, numbers, restatements, derived }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO mis_digest (date, built_at, audience, late, numbers, restatements, derived)
    VALUES (${date}::date, ${builtAt}::timestamptz, ${audience}, ${late}::boolean, ${JSON.stringify(numbers)}::jsonb, ${JSON.stringify(restatements)}::jsonb, ${derived === null || derived === undefined ? null : JSON.stringify(derived)}::jsonb)
    ON CONFLICT (date) DO NOTHING RETURNING id::text AS id`;
  return row?.id ?? null;
}

export function insertFlag(tx, { digestId, flag }) {
  return tx.$executeRaw`
    INSERT INTO mis_digest_flag (digest_id, signal_code, rule_version_id, severity, owner, count, items)
    VALUES (${digestId}::uuid, ${flag.code}, ${flag.rule.id}::uuid, ${flag.severity}, ${JSON.stringify(flag.owner)}::jsonb, ${flag.count}::int, ${JSON.stringify(flag.items)}::jsonb)`;
}

const HEAD = `d.id::text AS id, to_char(d.date, 'YYYY-MM-DD') AS date, d.audience, d.built_at AS "builtAt", d.late`;

/** One digest row with its numbers and restatements, or null. */
export async function digestById(db, id) {
  const [row] = await db.$queryRawUnsafe(`SELECT ${HEAD}, d.numbers, d.restatements, d.derived FROM mis_digest d WHERE d.id = $1::uuid`, id);
  return row ?? null;
}

/** The flags of a digest with the rule version each fired under. */
export function flagsOf(db, digestId) {
  return db.$queryRaw`
    SELECT f.signal_code AS code, f.severity, f.owner, f.count, f.items, v.id::text AS "ruleId", v.version AS "ruleVersion", v.valid_from AS "ruleValidFrom"
      FROM mis_digest_flag f JOIN mis_red_flag_rule_version v ON v.id = f.rule_version_id
     WHERE f.digest_id = ${digestId}::uuid ORDER BY f.created_at, f.signal_code`;
}

/** The digests newest first, up to `limit`, starting after the date `after` (exclusive; null for the first page), of one audience or both. */
export async function digestPage(db, { audience, after, limit }) {
  const rows = await db.$queryRawUnsafe(
    `SELECT ${HEAD},
            (SELECT count(*)::int FROM mis_digest_flag f WHERE f.digest_id = d.id) AS "flagCount",
            (SELECT count(*)::int FROM mis_digest_flag f WHERE f.digest_id = d.id AND f.severity = 'HIGH') AS "highCount"
       FROM mis_digest d
      WHERE ($1::text IS NULL OR d.audience = $1) AND ($2::date IS NULL OR d.date < $2::date)
      ORDER BY d.date DESC LIMIT $3::int`,
    audience ?? null,
    after ?? null,
    limit,
  );
  return rows;
}

// ---- The audience setting
const SETTING = `s.id::text AS id, to_char(s.live_from, 'YYYY-MM-DD') AS "liveFrom", s.reason, s.set_at AS "setAt", s.set_by_staff_id::text AS "setById", st.full_name AS "setByName"`;

/** The settings, newest first. */
export function settings(db) {
  return db.$queryRawUnsafe(`SELECT ${SETTING} FROM mis_digest_setting s LEFT JOIN staff st ON st.id = s.set_by_staff_id ORDER BY s.set_at DESC, s.created_at DESC, s.id`);
}

/** The setting in force at `at`: the latest made at or before it, or null. */
export async function settingInForce(db, at) {
  const [row] = await db.$queryRawUnsafe(`SELECT ${SETTING} FROM mis_digest_setting s LEFT JOIN staff st ON st.id = s.set_by_staff_id WHERE s.set_at <= $1::timestamptz ORDER BY s.set_at DESC, s.created_at DESC, s.id LIMIT 1`, at);
  return row ?? null;
}

export async function settingById(db, id) {
  const [row] = await db.$queryRawUnsafe(`SELECT ${SETTING} FROM mis_digest_setting s LEFT JOIN staff st ON st.id = s.set_by_staff_id WHERE s.id = $1::uuid`, id);
  return row ?? null;
}

export async function insertSetting(tx, { liveFrom, reason, setAt, setById }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO mis_digest_setting (live_from, reason, set_at, set_by_staff_id) VALUES (${liveFrom}::date, ${reason}, ${setAt}::timestamptz, ${setById}::uuid) RETURNING id::text AS id`;
  return row.id;
}

