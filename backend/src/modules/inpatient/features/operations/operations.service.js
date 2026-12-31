// The bed operations board (spec AD10): occupancy by ward, beds to clean, today's turnaround, who waits for a bed, transfers waiting and
// reservations about to expire. For the admission desk and the medical superintendent. No patient data beyond the waiting list.
import { OPERATIONS_REFRESH_SECONDS } from "@his/shared/inpatient-rules";
import { iso, minutesSince, patientView } from "../../internal/common.js";
import { transferSql, toTransferRow } from "../../internal/views.js";
import { allBedRows, toTile } from "../beds/beds.service.js";

const EXPIRING_WITHIN_MINUTES = 60;

export async function operationsBoard({ prisma, caller, now, today }) {
  const rows = await allBedRows(prisma);
  const tiles = rows.map((r) => ({ r, t: toTile(r, { now, chooseFor: null, caller }) }));
  const byUnit = new Map();
  for (const { r, t } of tiles) {
    if (!byUnit.has(r.unitId)) byUnit.set(r.unitId, { unitId: r.unitId, name: r.unitName, total: 0, occupied: 0, available: 0, blocked: 0 });
    const w = byUnit.get(r.unitId);
    w.total += 1;
    if (t.state === "OCCUPIED") w.occupied += 1;
    if (t.available) w.available += 1;
    if (t.state === "BLOCKED") w.blocked += 1;
  }
  const wards = [...byUnit.values()].map((w) => {
    const usable = w.total - w.blocked;
    return { unitId: w.unitId, name: w.name, occupied: w.occupied, available: w.available, blocked: w.blocked, occupancyPercent: usable > 0 ? Math.round((w.occupied / usable) * 100) : null };
  });
  const toClean = tiles
    .filter(({ t }) => t.state === "VACANT_DIRTY" || t.state === "CLEANING")
    .map(({ r, t }) => ({ id: r.id, code: r.code, unitId: r.unitId, unitName: r.unitName, bedClass: r.bedClass, className: r.className, state: t.state, stateSince: t.stateSince, waitingMinutes: minutesSince(r.stateSince, now) }))
    .sort((a, b) => b.waitingMinutes - a.waitingMinutes);

  const [turn] = await prisma.$queryRaw`
    SELECT count(*)::int AS n, avg(m)::float8 AS average, max(m)::float8 AS longest FROM (
      SELECT extract(epoch FROM (r.at - v.at)) / 60 AS m
        FROM bed_state_event r
        JOIN LATERAL (SELECT e.at FROM bed_state_event e WHERE e.bed_id = r.bed_id AND e.to_state = 'VACANT_DIRTY' AND e.via = 'STAY_ENDED' AND e.at <= r.at AND NOT EXISTS (SELECT 1 FROM bed_state_event m WHERE m.bed_id = r.bed_id AND m.via = 'MARK_READY' AND m.at > e.at AND m.at < r.at) ORDER BY e.at DESC LIMIT 1) v ON true
       WHERE r.via = 'MARK_READY' AND (r.at AT TIME ZONE 'Asia/Kolkata')::date = ${today}::date) x`;
  const waiting = await prisma.$queryRaw`
    SELECT q.id::text AS "admissionRequestId", q.ward_type::text AS "wardType", q.urgency::text AS urgency, q.requested_at AS "requestedAt",
           p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex, p.birth_date::text AS "birthDate",
           p.birth_date_estimated AS "birthDateEstimated", p.is_unknown AS "isUnknown"
      FROM admission_request q JOIN patient p ON p.id = q.patient_id WHERE q.status = 'REQUESTED'
     ORDER BY (q.urgency = 'URGENT') DESC, q.requested_at, q.id LIMIT 100`;
  const transfers = await prisma.$queryRaw`
    SELECT ${transferSql.TRANSFER_COLUMNS} ${transferSql.TRANSFER_FROM} WHERE t.status = 'REQUESTED' ORDER BY (t.urgency = 'URGENT') DESC, t.requested_at, t.id LIMIT 100`;
  const expiring = tiles
    .filter(({ r }) => r.reservationId && r.reservationAdmissionId && r.expiresAt)
    .map(({ r }) => ({
      reservationId: r.reservationId,
      bed: { id: r.id, code: r.code, unitId: r.unitId, unitName: r.unitName, bedClass: r.bedClass, className: r.className },
      admissionId: r.reservationAdmissionId,
      expiresAt: iso(r.expiresAt),
      minutesLeft: Math.floor((new Date(r.expiresAt).getTime() - new Date(now).getTime()) / 60_000),
    }))
    .filter((e) => e.minutesLeft <= EXPIRING_WITHIN_MINUTES)
    .sort((a, b) => a.minutesLeft - b.minutesLeft)
    .map((e) => ({ ...e, expired: e.minutesLeft < 0, minutesLeft: Math.max(0, e.minutesLeft) }));

  return {
    now: iso(now),
    refreshSeconds: OPERATIONS_REFRESH_SECONDS,
    wards,
    toClean,
    turnaround: { date: today, count: turn.n, averageMinutes: turn.average === null ? null : Math.round(turn.average), longestMinutes: turn.longest === null ? null : Math.round(turn.longest) },
    waitingForBed: waiting.map((w) => ({ admissionRequestId: w.admissionRequestId, patient: patientView(w, today), wardType: w.wardType, urgency: w.urgency, waitingMinutes: minutesSince(w.requestedAt, now) })),
    transfersWaiting: transfers.map((r) => toTransferRow(r, { now, today })),
    expiringReservations: expiring,
  };
}
