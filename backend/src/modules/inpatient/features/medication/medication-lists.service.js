// What the ward and the doctors watch about medicines (slice 20, M8): doses due and overdue now, doses missed in this and the previous shift (not
// yet closed), and the counts the lists gain (My ward, the doctor's Inpatients, Ward rounds, the chart). Computed from the rows with the shared slot
// and shift rules, never stored; a fixed number of queries whatever the page. A dose whose due window ended before its order was verified is not a dose of the ward.
import { hospitalDate } from "@his/shared/dates";
import { generateSlots, shiftOf, slotState, windowEnd } from "@his/shared/medication-rules";
import { inScope } from "#platform/authz/permissions.js";
import { withTx } from "#platform/db/tx.js";
import { problems } from "#platform/http/problem.js";
import { bedRef, iso, patientView, scopeOf } from "../../internal/common.js";
import { ADMISSION_COLUMNS, ADMISSION_FROM } from "../../internal/views.js";
import { CARE } from "../../internal/ward-care.js";
import * as repo from "./medication.repo.js";

export const EMPTY_MEDICATION_FLAGS = Object.freeze({ dosesDue: 0, dosesOverdue: 0, dosesMissedThisShift: 0, missedDoses24h: 0, rejectedByPharmacy: 0 });
export const emptyMedicationFlags = () => ({ ...EMPTY_MEDICATION_FLAGS });

const HOUR = 3_600_000;
const LOOK_BACK_HOURS = 26; // the previous shift and this one are at most 24 hours; a little over for the 24-hour count
const LOOK_AHEAD_MINUTES = 61;

/** The verified orders (and the ones stopped after verification) of these admissions, with their item. */
function ordersOf(db, admissionIds) {
  return db.$queryRaw`
    SELECT o.id::text AS id, o.admission_id::text AS "admissionId", o.frequency::text AS frequency, o.start_at AS "startAt", o.stop_at AS "stopAt", o.stopped_at AS "stoppedAt",
           o.first_dose_now AS "firstDoseNow", o.verified_at AS "verifiedAt", o.dose::float8 AS dose, o.dose_unit::text AS "doseUnit", o.route::text AS route,
           o.instructions, i.id::text AS "itemId", i.code AS "itemCode", coalesce(i.brand_name, g.name) AS "itemName", g.id::text AS "genericId", g.name AS "genericName",
           i.strength, i.form::text AS form, g.high_alert AS "highAlert"
      FROM ip_med_order o JOIN drug_item i ON i.id = o.item_id JOIN drug_generic g ON g.id = o.generic_id
     WHERE o.admission_id = ANY(${admissionIds}::uuid[]) AND o.verified_at IS NOT NULL AND (o.status = 'VERIFIED' OR (o.status = 'STOPPED' AND (NOT o.high_alert OR o.second_checked_at IS NOT NULL))) AND o.frequency NOT IN ('SOS')
     ORDER BY o.id`;
}

function chartedOutcomes(db, orderIds, from, to) {
  return db.$queryRaw`
    SELECT order_id::text AS "orderId", scheduled_for AS "scheduledFor", outcome::text AS outcome FROM ip_med_administration
     WHERE order_id = ANY(${orderIds}::uuid[]) AND status = 'ACTIVE' AND scheduled_for >= ${from}::timestamptz AND scheduled_for < ${to}::timestamptz`;
}

/**
 * Every dose time of the admissions' orders from 26 hours ago to an hour ahead, each with its state at `now` (the shared slotState: NOT_DUE, DUE,
 * OVERDUE, MISSED, or the charted outcome). Returns [{ admissionId, order, scheduledFor, state }].
 */
export async function slotFacts(db, admissionIds, now) {
  if (admissionIds.length === 0) return [];
  const [orders, times] = await Promise.all([ordersOf(db, admissionIds), repo.frequencyTimes(db)]);
  if (orders.length === 0) return [];
  const from = new Date(now.getTime() - LOOK_BACK_HOURS * HOUR).toISOString();
  const to = new Date(now.getTime() + LOOK_AHEAD_MINUTES * 60_000).toISOString();
  const charted = new Map();
  for (const r of await chartedOutcomes(db, orders.map((o) => o.id), from, to)) charted.set(`${r.orderId}|${iso(r.scheduledFor)}`, r.outcome);
  const out = [];
  for (const o of orders) {
    const ends = [o.stopAt, o.stoppedAt].filter(Boolean).map((d) => new Date(d).getTime());
    const stopAt = o.frequency === "STAT" || ends.length === 0 ? null : iso(new Date(Math.min(...ends)));
    if (o.frequency === "STAT" && o.stoppedAt && new Date(o.startAt) >= new Date(o.stoppedAt)) continue;
    for (const scheduledFor of generateSlots({ frequency: o.frequency, startAt: iso(o.startAt), stopAt, firstDoseNow: o.firstDoseNow, from, to, times })) {
      const isFirstDoseNow = o.firstDoseNow && Date.parse(scheduledFor) === new Date(o.startAt).getTime(); // like STAT, the first dose now is never dropped for late verification
      if (o.frequency !== "STAT" && !isFirstDoseNow && windowEnd(scheduledFor, o.frequency) < new Date(o.verifiedAt).getTime()) continue; // it could never have been given on time: the pharmacy had not verified yet
      const outcome = charted.get(`${o.id}|${scheduledFor}`) ?? null;
      out.push({ admissionId: o.admissionId, order: o, scheduledFor, state: slotState({ scheduledFor, frequency: o.frequency, now, outcome }) });
    }
  }
  return out;
}

/** The counts of the lists for admissions (rows with id): Map admission id -> { dosesDue, dosesOverdue, dosesMissedThisShift, missedDoses24h, rejectedByPharmacy }. */
export async function medicationFlags(db, admissions, { now }) {
  const out = new Map(admissions.map((a) => [a.id, emptyMedicationFlags()]));
  const ids = admissions.filter((a) => a.status === undefined || a.status === "IN_WARD").map((a) => a.id);
  if (ids.length === 0) return out;
  const cur = shiftOf(now);
  const prev = shiftOf(new Date(Date.parse(cur.start) - 1));
  const dayAgo = now.getTime() - 24 * HOUR;
  for (const f of await slotFacts(db, ids, now)) {
    const flags = out.get(f.admissionId);
    const t = Date.parse(f.scheduledFor);
    if (f.state === "DUE") flags.dosesDue += 1;
    else if (f.state === "OVERDUE") flags.dosesOverdue += 1;
    else if (f.state === "MISSED" && t >= Date.parse(prev.start)) flags.dosesMissedThisShift += 1;
    if ((f.state === "MISSED" || f.state === "MISSED_CLOSED") && t >= dayAgo) flags.missedDoses24h += 1;
  }
  const rejected = await db.$queryRaw`
    SELECT admission_id::text AS id, count(*)::int AS n FROM ip_med_order
     WHERE admission_id = ANY(${ids}::uuid[]) AND status = 'REJECTED' AND rejected_at >= ${new Date(dayAgo).toISOString()}::timestamptz GROUP BY admission_id`;
  for (const r of rejected) out.get(r.id).rejectedByPharmacy = r.n;
  return out;
}

// ---- The ward's two lists
async function wardPatients(db, unitId, today) {
  const rows = await db.$queryRaw`
    SELECT ${ADMISSION_COLUMNS} ${ADMISSION_FROM} WHERE a.status = 'IN_WARD' AND sb.unit_id = ${unitId}::uuid`;
  return new Map(rows.map((r) => [r.id, { patient: (({ id, uhid, fullName, sex, ageText }) => ({ id, uhid, fullName, sex, ageText }))(patientView(r, today)), bed: (({ id, code }) => ({ id, code }))(bedRef(r, "bed")) }]));
}

async function wardRead({ prisma, ctx, caller, unitId }, fn) {
  const scope = scopeOf(caller, "inpatient.ward.care");
  if (!scope || !caller.perms?.has(CARE.CHART)) throw problems.forbidden();
  if (!inScope(scope, unitId)) throw problems.notFound();
  return withTx(prisma, ctx, async (tx) => {
    const [unit] = await tx.$queryRaw`SELECT id::text AS id FROM unit WHERE id = ${unitId}::uuid AND kind IN ('WARD', 'ICU')`;
    if (!unit) throw problems.notFound();
    return fn(tx);
  });
}

const rowOf = (f, who) => ({
  admissionId: f.admissionId,
  patient: who.patient,
  bed: who.bed,
  orderId: f.order.id,
  item: { id: f.order.itemId, code: f.order.itemCode, name: f.order.itemName, genericId: f.order.genericId, genericName: f.order.genericName, strength: f.order.strength, form: f.order.form, doseUnit: f.order.doseUnit, highAlert: f.order.highAlert },
  dose: f.order.dose,
  doseUnit: f.order.doseUnit,
  route: f.order.route,
  frequency: f.order.frequency,
  scheduledFor: f.scheduledFor,
  instructions: f.order.instructions,
});

/** GET /wards/:unitId/medicines-due: { unitId, asOf, rows } the due and overdue doses of the ward's patients, soonest first. 404 for a unit not granted. */
export async function medicinesDue({ prisma, ctx, caller, unitId, now }) {
  return wardRead({ prisma, ctx, caller, unitId }, async (tx) => {
    const who = await wardPatients(tx, unitId, hospitalDate(now));
    const rows = (await slotFacts(tx, [...who.keys()], now)).filter((f) => f.state === "DUE" || f.state === "OVERDUE");
    rows.sort((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor) || a.order.id.localeCompare(b.order.id));
    return { unitId, asOf: iso(now), rows: rows.map((f) => ({ ...rowOf(f, who.get(f.admissionId)), state: f.state })) };
  });
}

/** GET /wards/:unitId/missed-doses: { unitId, asOf, shifts, rows } the doses missed in this and the previous shift, not yet closed, oldest first. */
export async function missedDoses({ prisma, ctx, caller, unitId, now }) {
  return wardRead({ prisma, ctx, caller, unitId }, async (tx) => {
    const cur = shiftOf(now);
    const prev = shiftOf(new Date(Date.parse(cur.start) - 1));
    const who = await wardPatients(tx, unitId, hospitalDate(now));
    const rows = (await slotFacts(tx, [...who.keys()], now)).filter((f) => f.state === "MISSED" && Date.parse(f.scheduledFor) >= Date.parse(prev.start));
    rows.sort((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor) || a.order.id.localeCompare(b.order.id));
    return {
      unitId,
      asOf: iso(now),
      shifts: [{ shift: prev.shift, start: prev.start, end: prev.end }, { shift: cur.shift, start: cur.start, end: cur.end }],
      rows: rows.map((f) => {
        const s = shiftOf(f.scheduledFor);
        return { ...rowOf(f, who.get(f.admissionId)), shift: s.shift, shiftStart: s.start };
      }),
    };
  });
}
