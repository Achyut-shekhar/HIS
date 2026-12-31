// The ICU board (slice 23, I6): every active bed of one ICU-kind unit with its patient, the devices in place with their day, the hourly chart's
// state, the latest early-warning band, the last ventilator mode and "not seen today". Read from the rows as of now, never stored. The patient
// is shown by name, age, sex and UHID (the board is the unit's own screen, like the ward census), and opening it logs an ACCESS row per patient.
import { hospitalDate } from "@his/shared/dates";
import { deviceBoardText, deviceDay, ICU_BOARD_REFRESH_SECONDS, icuHourlyDue } from "@his/shared/icu-rules";
import { dayOfStay } from "@his/shared/inpatient-rules";
import { inScope } from "#platform/authz/permissions.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { problems } from "#platform/http/problem.js";
import { iso, patientView, person, scopeOf } from "../../internal/common.js";
import { ADMISSION_COLUMNS, ADMISSION_FROM, departmentOfStaff } from "../../internal/views.js";
import { CARE, careVisible, seenFlags, seesAllDepartments } from "../../internal/ward-care.js";
import { scoreSummaries } from "../nursing/flags.js";
import { unitArrivals } from "../../internal/icu-unit.js";

export const BOARD_PERMISSION = "inpatient.icu.board.read";
const ICU_RECORD = "inpatient.icu.chart.record";

/** The ICU-kind units the caller may see, by name: [{ id, name }]. */
async function visibleUnits(db, scope) {
  const rows = await db.$queryRaw`SELECT id::text AS id, name FROM unit WHERE kind = 'ICU' AND active ORDER BY name, id`;
  return rows.filter((u) => inScope(scope, u.id));
}

/** The devices in place (not removed, not in error) of these admissions: Map admission id -> episodes oldest first. */
async function devicesInPlace(db, ids) {
  const out = new Map(ids.map((id) => [id, []]));
  if (ids.length === 0) return out;
  const rows = await db.$queryRaw`
    SELECT admission_id::text AS "admissionId", id::text AS id, kind, detail, side, inserted_at AS "insertedAt"
      FROM ip_device_episode WHERE admission_id = ANY(${ids}::uuid[]) AND status = 'IN_PLACE' ORDER BY inserted_at, id`;
  for (const r of rows) out.get(r.admissionId).push(r);
  return out;
}

/** Per admission: the latest not-in-error entry time, and the latest ventilator mode and FiO2 of an entry that has one. */
async function entryFacts(db, ids) {
  const last = new Map();
  const vent = new Map();
  if (ids.length === 0) return { last, vent };
  const lastRows = await db.$queryRaw`
    SELECT admission_id::text AS "admissionId", max(observed_at) AS "lastAt" FROM ip_observation
     WHERE admission_id = ANY(${ids}::uuid[]) AND icu_entry AND status = 'ACTIVE' GROUP BY admission_id`;
  for (const r of lastRows) last.set(r.admissionId, r.lastAt);
  const ventRows = await db.$queryRaw`
    SELECT DISTINCT ON (o.admission_id) o.admission_id::text AS "admissionId", i.vent_mode AS mode, i.fio2
      FROM ip_observation o JOIN ip_icu_observation i ON i.id = o.id
     WHERE o.admission_id = ANY(${ids}::uuid[]) AND o.icu_entry AND o.status = 'ACTIVE' AND (i.vent_mode IS NOT NULL OR i.fio2 IS NOT NULL)
     ORDER BY o.admission_id, o.observed_at DESC, o.recorded_at DESC, o.id DESC`;
  for (const r of ventRows) vent.set(r.admissionId, { mode: r.mode, fio2: r.fio2 });
  return { last, vent };
}

/** GET /icu/board?unitId=: { units, unit, asOf, refreshSeconds, beds }. 404 for a unit outside the caller's scope or not an ICU unit. */
export async function board({ prisma, ctx, caller, query, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const scope = scopeOf(caller, BOARD_PERMISSION);
    if (!scope) throw problems.forbidden();
    const units = await visibleUnits(tx, scope);
    const unit = query.unitId === undefined ? (units[0] ?? null) : (units.find((u) => u.id === query.unitId) ?? null);
    if (query.unitId !== undefined && unit === null) throw problems.notFound();
    const base = { units, unit, asOf: iso(now), refreshSeconds: ICU_BOARD_REFRESH_SECONDS };
    if (unit === null) return { ...base, beds: [] };

    const today = hospitalDate(now);
    const beds = await tx.$queryRaw`SELECT b.id::text AS id, b.code, b.state::text AS state FROM bed b WHERE b.unit_id = ${unit.id}::uuid AND b.active ORDER BY b.code, b.id`;
    const rows = await tx.$queryRaw`SELECT ${ADMISSION_COLUMNS} ${ADMISSION_FROM} WHERE a.status = 'IN_WARD' AND sb.unit_id = ${unit.id}::uuid`;
    const ids = rows.map((r) => r.id);
    const [arrivals, devices, facts, scores, seen, departmentId] = await Promise.all([
      unitArrivals(tx, ids),
      devicesInPlace(tx, ids),
      entryFacts(tx, ids),
      scoreSummaries(tx, ids),
      seenFlags(tx, rows, { now, date: today }),
      scopeOf(caller, CARE.CHART)?.all && !seesAllDepartments(caller) ? departmentOfStaff(tx, caller.staffId) : null,
    ]);
    const recordScope = scopeOf(caller, ICU_RECORD);
    const byBed = new Map(rows.map((r) => [r.bedId, r]));
    for (const r of rows) await recordAccess(tx, "admission", r.id);

    return {
      ...base,
      beds: beds.map((b) => {
        const r = byBed.get(b.id);
        if (!r) return { bedId: b.id, code: b.code, state: b.state, patient: null };
        const lastAt = facts.last.get(r.id) ?? null;
        const arrivedAt = arrivals.get(r.id) ?? r.stayStartedAt;
        const due = icuHourlyDue({ lastEntryAt: lastAt, arrivedInUnitAt: arrivedAt, now });
        const score = scores.get(r.id);
        return {
          bedId: b.id,
          code: b.code,
          state: b.state,
          patient: {
            admissionId: r.id,
            patient: patientView(r, today),
            consultant: person(r.consultantStaffId, r.consultantName),
            department: { id: r.departmentId, name: r.departmentName },
            daysInUnit: arrivedAt ? dayOfStay(arrivedAt, now) : null,
            devices: devices.get(r.id).map((d) => {
              const day = deviceDay(d.insertedAt, now) ?? 1;
              return { id: d.id, kind: d.kind, detail: d.detail, side: d.side, day, text: deviceBoardText(d, day) };
            }),
            lastEntryAt: iso(lastAt),
            hourly: { dueAt: iso(due.dueAt), overdue: due.overdue, overdueSince: iso(due.overdueSince) },
            band: score.band,
            needsReview: score.needsReview,
            lastVent: facts.vent.get(r.id) ?? null,
            notSeenToday: seen.get(r.id).notSeenToday,
            youCan: { recordEntry: inScope(recordScope, unit.id), openChart: careVisible(caller, r, departmentId, CARE.CHART) },
          },
        };
      }),
    };
  });
}
