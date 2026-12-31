// Device days and ICU occupancy of a month (slice 23, I5), from the frozen census rows (census_unit_count and census_device_count) of the
// latest SUCCEEDED version of each date; nothing is recomputed from the live chart, so the figures stay as the census froze them until the
// billing head runs that census again (the plan's restatement rule). A date with no successful census is "No census for this day". A date
// counted before device counts existed has occupancy but no device numbers (null). No patient data.
import { DEVICE_KINDS, deviceUtilisationRatio, monthDates, occupancyPercent } from "@his/shared/icu-rules";
import { inScope } from "#platform/authz/permissions.js";
import { problems } from "#platform/http/problem.js";
import { iso, scopeOf } from "../../internal/common.js";

export const DEVICE_DAYS_PERMISSION = "inpatient.device_days.read";
const FIELD = { VENTILATOR: "ventilatorPatients", CENTRAL_LINE: "centralLinePatients", URINARY_CATHETER: "urinaryCatheterPatients" };
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

/** The units of the report: ICU-kind units (all units that have a count in the month for scope ALL) inside the caller's scope; a unitId outside is a 404. */
async function unitsOf(db, { scope, month, caller, unitId }) {
  const allowed = scopeOf(caller, DEVICE_DAYS_PERMISSION);
  const first = `${month}-01`;
  const rows = await db.$queryRaw`
    WITH counted AS (
      SELECT DISTINCT c.unit_id FROM census_unit_count c JOIN census_run r ON r.id = c.run_id
       WHERE r.census_date >= ${first}::date AND r.census_date < (${first}::date + interval '1 month'))
    SELECT u.id::text AS id, u.name, u.kind::text AS kind FROM unit u
     WHERE (u.kind = 'ICU' AND (u.active OR u.id IN (SELECT unit_id FROM counted)))
        OR (${scope}::text = 'ALL' AND u.id IN (SELECT unit_id FROM counted))
     ORDER BY u.name, u.id`;
  const visible = rows.filter((u) => inScope(allowed, u.id));
  if (unitId === undefined) return visible;
  const one = visible.find((u) => u.id === unitId);
  if (!one) throw problems.notFound();
  return [one];
}

/** GET /device-days: { month, scope, dates, infectionEventsRecorded: false, units, generatedAt }. */
export async function deviceDays({ prisma, caller, query, now }) {
  const { month, scope, unitId } = query;
  const dates = monthDates(month);
  const units = await unitsOf(prisma, { scope, month, caller, unitId });
  const runs = await prisma.$queryRaw`
    SELECT DISTINCT ON (census_date) id::text AS id, census_date::text AS date FROM census_run
     WHERE status = 'SUCCEEDED' AND census_date >= ${dates[0]}::date AND census_date <= ${dates[dates.length - 1]}::date
     ORDER BY census_date, version DESC`;
  const runOf = new Map(runs.map((r) => [r.date, r.id]));
  const runIds = runs.map((r) => r.id);
  const unitIds = units.map((u) => u.id);
  const counts = runIds.length === 0 || unitIds.length === 0 ? [] : await prisma.$queryRaw`
    SELECT run_id::text AS "runId", unit_id::text AS "unitId", occupied, vacant_clean + reserved + to_clean + cleaning + occupied AS "inService"
      FROM census_unit_count WHERE run_id = ANY(${runIds}::uuid[]) AND unit_id = ANY(${unitIds}::uuid[])`;
  const devices = runIds.length === 0 || unitIds.length === 0 ? [] : await prisma.$queryRaw`
    SELECT run_id::text AS "runId", unit_id::text AS "unitId", kind, patients
      FROM census_device_count WHERE run_id = ANY(${runIds}::uuid[]) AND unit_id = ANY(${unitIds}::uuid[])`;
  const countOf = new Map(counts.map((c) => [`${c.runId}|${c.unitId}`, c]));
  const deviceOf = new Map();
  for (const d of devices) {
    const key = `${d.runId}|${d.unitId}`;
    deviceOf.set(key, { ...(deviceOf.get(key) ?? {}), [d.kind]: d.patients });
  }

  const out = units.map((unit) => {
    const days = dates.map((date) => {
      const runId = runOf.get(date);
      if (!runId) return { date, hasCensus: false, occupied: null, bedsInService: null, occupancyPercent: null, ventilatorPatients: null, centralLinePatients: null, urinaryCatheterPatients: null };
      const c = countOf.get(`${runId}|${unit.id}`);
      const d = deviceOf.get(`${runId}|${unit.id}`);
      const occupied = c ? c.occupied : 0;
      const inService = c ? c.inService : 0;
      const day = { date, hasCensus: true, occupied, bedsInService: inService, occupancyPercent: occupancyPercent(occupied, inService) };
      for (const kind of DEVICE_KINDS) day[FIELD[kind]] = d ? (d[kind] ?? 0) : c ? null : 0;
      return day;
    });
    const counted = days.filter((d) => d.hasCensus);
    const withDevices = counted.filter((d) => d.ventilatorPatients !== null);
    const patientDays = sum(counted.map((d) => d.occupied));
    const deviceDaysOf = (field) => sum(withDevices.map((d) => d[field]));
    const patientDaysWithDevices = sum(withDevices.map((d) => d.occupied));
    const [v, cl, uc] = DEVICE_KINDS.map((k) => deviceDaysOf(FIELD[k]));
    return {
      unit,
      days,
      totals: {
        daysWithCensus: counted.length,
        patientDays,
        ventilatorDays: v,
        centralLineDays: cl,
        urinaryCatheterDays: uc,
        ventilatorRatio: deviceUtilisationRatio(v, patientDaysWithDevices),
        centralLineRatio: deviceUtilisationRatio(cl, patientDaysWithDevices),
        urinaryCatheterRatio: deviceUtilisationRatio(uc, patientDaysWithDevices),
      },
    };
  });
  return { month, scope, dates, infectionEventsRecorded: false, units: out, generatedAt: iso(now) };
}

// ---- The CSV (RFC 4180: CRLF lines, quotes doubled; formula-like text gets a leading apostrophe)
const FORMULA_START = /^[=+\-@\t\r]/;
function cell(value) {
  let text = value === null || value === undefined ? "" : String(value);
  if (typeof value === "string" && FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
const line = (cells) => cells.map(cell).join(",");
export const CSV_HEADER = Object.freeze(["unit", "date", "occupied", "beds_in_service", "occupancy_percent", "ventilator_patients", "central_line_patients", "urinary_catheter_patients"]);

/** GET /device-days/csv: { filename, csv }. A day with no census has empty numbers; the TOTAL line holds patient days, bed days, the overall percent and the device days. */
export async function deviceDaysCsv({ prisma, caller, query, now }) {
  const report = await deviceDays({ prisma, caller, query, now });
  const lines = [line(CSV_HEADER)];
  for (const u of report.units) {
    for (const d of u.days) lines.push(line([u.unit.name, d.date, d.occupied, d.bedsInService, d.occupancyPercent, d.ventilatorPatients, d.centralLinePatients, d.urinaryCatheterPatients]));
    const counted = u.days.filter((d) => d.hasCensus);
    const bedDays = sum(counted.map((d) => d.bedsInService));
    lines.push(
      line([u.unit.name, "TOTAL", u.totals.patientDays, bedDays, occupancyPercent(u.totals.patientDays, bedDays), u.totals.ventilatorDays, u.totals.centralLineDays, u.totals.urinaryCatheterDays]),
    );
  }
  return { filename: `device-days-${report.month}-${report.scope.toLowerCase()}.csv`, csv: `${lines.join("\r\n")}\r\n` };
}
