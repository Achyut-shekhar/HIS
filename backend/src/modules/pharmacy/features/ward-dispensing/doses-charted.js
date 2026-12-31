// The two facts about a ward label's dispense line that only charting knows: the administration table (ip_med_administration, owned by the
// inpatient module; pharmacy never imports inpatient, so it reads the table by raw SQL). The database says the same through
// ip_line_doses_charted(line) and ip_line_given_milli(line) (migration 20261219156000):
//   cancel of a line is refused while any dose record names it (a record of a dose given from the label, even one entered in error: the
//   medicine has left the label), and a return is limited by the units left = supplied - given - returned, where given is the sum of the
//   GIVEN doses of the line in thousandths (entered in error too: a GIVEN in error does not put units back).
//
// chartedLineIds(db, lineIds)   -> Set of the line ids that have a dose record
// givenMilliByLine(db, lineIds) -> Map line id -> thousandths of a unit charted GIVEN from the line (0 when none)

/** The line ids (of `lineIds`) that a dose was charted from. */
export async function chartedLineIds(db, lineIds) {
  if (lineIds.length === 0) return new Set();
  const rows = await db.$queryRaw`SELECT DISTINCT line_id::text AS id FROM ip_med_administration WHERE line_id = ANY(${lineIds}::uuid[])`;
  return new Set(rows.map((r) => r.id));
}

/** Map line id -> thousandths of a unit given from the line. */
export async function givenMilliByLine(db, lineIds) {
  const out = new Map(lineIds.map((id) => [id, 0]));
  if (lineIds.length === 0) return out;
  const rows = await db.$queryRaw`
    SELECT line_id::text AS id, sum(dose_milli)::float8 AS milli FROM ip_med_administration
     WHERE line_id = ANY(${lineIds}::uuid[]) AND outcome = 'GIVEN' GROUP BY line_id`;
  for (const r of rows) out.set(r.id, Number(r.milli));
  return out;
}
