// A medicine order as the screens show it, shared by the doctor's Medicines tab (modules/inpatient) and the pharmacist's lists (slice 20,
// M4, M5, M8). It lives here because inpatient depends on pharmacy and never the reverse: inpatient imports these functions through
// pharmacy/index.js, and the pharmacy features read the same rows. Decimals are read as text, timestamps as Dates. No prices.
import { Prisma } from "@prisma/client";
import { generateSlots, inpatientDoseCheck, isActiveOrder, orderStatusAt, slotState, windowEnd } from "@his/shared/medication-rules";

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const person = (staffId, fullName) => (fullName === null || fullName === undefined ? null : { staffId: staffId ?? null, fullName });

/** The reason a doctor's new order writes on a finished course of the same drug that was never stopped (the duplicate index counts stored statuses). */
export const AUTO_CLOSE_REASON = "Completed (course finished)";
/** A one-off STAT order counts for the interaction check for this long after its start (it has no stop time). */
export const STAT_INTERACTION_HOURS = 24;

/** Whether another order counts for the duplicate and interaction checks at `now`. */
export function countsAsActive(o, now) {
  if (!isActiveOrder(o, now)) return false;
  if (o.frequency === "STAT") return new Date(o.startAt).getTime() + STAT_INTERACTION_HOURS * 3_600_000 > new Date(now).getTime();
  return true;
}

// ---- The rows
/** The columns of an order joined with its item, generic, rule, interaction set and the people (aliases o, i, g, r, s and the staff). */
export const ORDER_COLUMNS = Prisma.sql`
  o.id::text AS id, o.version, o.admission_id::text AS "admissionId", o.encounter_id::text AS "encounterId", o.patient_id::text AS "patientId",
  o.item_id::text AS "itemId", o.generic_id::text AS "genericId", o.high_alert AS "highAlert", o.dose::text AS dose, o.dose_unit::text AS "doseUnit",
  o.route::text AS route, o.frequency::text AS frequency, o.start_at AS "startAt", o.stop_at AS "stopAt", o.days, o.first_dose_now AS "firstDoseNow",
  o.indication, o.min_interval_hours AS "minIntervalHours", o.instructions,
  o.allergy_check::text AS "allergyCheck", o.allergy_override_reason AS "allergyOverrideReason", o.dose_check::text AS "doseCheck",
  o.dose_rule_id::text AS "doseRuleId", o.dose_override_reason AS "doseOverrideReason", o.interaction_set_id::text AS "interactionSetId",
  o.replaces_order_id::text AS "replacesOrderId", o.status::text AS status, o.ordered_at AS "orderedAt",
  o.ordered_by_staff_id::text AS "orderedById", ob.full_name AS "orderedByName",
  o.verified_by_staff_id::text AS "verifiedById", vb.full_name AS "verifiedByName", o.verified_at AS "verifiedAt",
  o.second_checked_by_staff_id::text AS "secondCheckedById", sb.full_name AS "secondCheckedByName", o.second_checked_at AS "secondCheckedAt",
  o.rejected_by_staff_id::text AS "rejectedById", rb.full_name AS "rejectedByName", o.rejected_at AS "rejectedAt", o.rejection_reason AS "rejectionReason",
  o.stopped_by_staff_id::text AS "stoppedById", xb.full_name AS "stoppedByName", o.stopped_at AS "stoppedAt", o.stop_reason AS "stopReason",
  i.code AS "itemCode", i.brand_name AS "brandName", i.strength, i.form::text AS form, g.name AS "genericName", g.allergy_terms AS "allergyTerms",
  r.min_single::text AS "ruleMinSingle", r.max_single::text AS "ruleMaxSingle", r.max_daily::text AS "ruleMaxDaily",
  s.version AS "setVersion", s.status::text AS "setStatus"`;

export const ORDER_FROM = Prisma.sql`
  FROM ip_med_order o
  JOIN drug_item i ON i.id = o.item_id
  JOIN drug_generic g ON g.id = o.generic_id
  JOIN drug_interaction_set s ON s.id = o.interaction_set_id
  JOIN staff ob ON ob.id = o.ordered_by_staff_id
  LEFT JOIN dose_rule r ON r.id = o.dose_rule_id
  LEFT JOIN staff vb ON vb.id = o.verified_by_staff_id
  LEFT JOIN staff sb ON sb.id = o.second_checked_by_staff_id
  LEFT JOIN staff rb ON rb.id = o.rejected_by_staff_id
  LEFT JOIN staff xb ON xb.id = o.stopped_by_staff_id`;

/** Every order of the admission, active ones first, then newest first. */
export function ordersOfAdmission(db, admissionId) {
  return db.$queryRaw`
    SELECT ${ORDER_COLUMNS} ${ORDER_FROM} WHERE o.admission_id = ${admissionId}::uuid
     ORDER BY (o.status IN ('PENDING_VERIFY', 'AWAITING_SECOND_CHECK', 'VERIFIED')) DESC, o.ordered_at DESC, o.id`;
}

/** The orders with these ids (any admission), in the same shape. */
export function ordersByIds(db, ids) {
  if (ids.length === 0) return [];
  return db.$queryRaw`SELECT ${ORDER_COLUMNS} ${ORDER_FROM} WHERE o.id = ANY(${ids}::uuid[]) ORDER BY o.ordered_at, o.id`;
}

/** The findings stored for these orders: Map order id -> rows (with the other order's drug name). */
export async function findingsOf(db, orderIds) {
  const out = new Map(orderIds.map((id) => [id, []]));
  if (orderIds.length === 0) return out;
  const rows = await db.$queryRaw`
    SELECT f.order_id::text AS "orderId", f.other_order_id::text AS "otherOrderId", f.interaction_id::text AS "interactionId", f.severity::text AS severity,
           f.override_reason AS "overrideReason", x.advice, coalesce(oi.brand_name, og.name) AS "otherItemName"
      FROM ip_med_order_interaction f
      JOIN drug_interaction x ON x.id = f.interaction_id
      JOIN ip_med_order oo ON oo.id = f.other_order_id
      JOIN drug_item oi ON oi.id = oo.item_id JOIN drug_generic og ON og.id = oo.generic_id
     WHERE f.order_id = ANY(${orderIds}::uuid[]) ORDER BY (f.severity = 'MAJOR') DESC, f.other_order_id`;
  for (const r of rows) out.get(r.orderId).push(r);
  return out;
}

// ---- The view
/** The effective end of an order: its stop time or the moment it was stopped, whichever is first (null: none). A STAT order has no end. */
export function effectiveStop(o) {
  if (o.frequency === "STAT") return null;
  const ends = [o.stopAt, o.stoppedAt].filter(Boolean).map((d) => new Date(d).getTime());
  return ends.length === 0 ? null : iso(new Date(Math.min(...ends)));
}

/** The order's dose instants in [from, to) as ISO strings (the shared rule, with the times as data and the stop applied). */
export function slotsOf(o, { from, to, times }) {
  if (o.frequency === "SOS") return [];
  if (o.frequency === "STAT" && o.stoppedAt && new Date(o.startAt).getTime() >= new Date(o.stoppedAt).getTime()) return [];
  return generateSlots({ frequency: o.frequency, startAt: iso(o.startAt), stopAt: effectiveStop(o), firstDoseNow: o.firstDoseNow, from, to, times });
}

/** The status the screens show: COMPLETED once the stop time passed (or a course closed by a later order), else the stored one. */
export function shownStatus(o, now) {
  if (o.status === "STOPPED" && o.stopReason === AUTO_CLOSE_REASON) return "COMPLETED";
  return orderStatusAt({ status: o.status, stopAt: o.frequency === "STAT" ? null : o.stopAt }, now);
}

/** The daily dose of an order (SOS: its most doses a day), from the stored rule when there is one; null when it has none. */
function dailyDoseOf(o) {
  const rule = o.doseRuleId ? { minSingle: o.ruleMinSingle, maxSingle: o.ruleMaxSingle, maxDaily: o.ruleMaxDaily } : null;
  const { dailyDose } = inpatientDoseCheck({ dose: Number(o.dose), frequency: o.frequency, minIntervalHours: o.minIntervalHours, rule, adult: true });
  return dailyDose === null || dailyDose === undefined ? null : Number(dailyDose);
}

/**
 * MedicationOrder (shared/contracts/medication.js header) from an order row (ORDER_COLUMNS), its findings and the pieces other parts of the slice
 * fill in (supply, sos, records by slot, youCan). Without `window` there are no slots (the pharmacist's lists).
 */
export function toOrderView(o, { findings = [], substances = [], now, window = null, times = null, supply = null, sos = null, records = new Map(), youCan = null }) {
  const slots =
    window && times && o.frequency !== "SOS"
      ? slotsOf(o, { ...window, times })
          // A dose time whose window ended before the pharmacy verified the order could never be given on time: the ward lists leave it out, so
          // the tab does too (F9), unless something was charted on it.
          .filter((scheduledFor) => o.frequency === "STAT" || (o.firstDoseNow && Date.parse(scheduledFor) === new Date(o.startAt).getTime()) || records.has(scheduledFor) || !o.verifiedAt || windowEnd(scheduledFor, o.frequency) >= new Date(o.verifiedAt).getTime())
          .map((scheduledFor) => {
            const record = records.get(scheduledFor) ?? null;
            // A record entered in error is shown (struck through) but the dose is as if uncharted: its time state, and Give again.
            return { scheduledFor, state: slotState({ scheduledFor, frequency: o.frequency, now, outcome: record?.status === "ACTIVE" ? record.outcome : null }), record };
          })
      : [];
  return {
    id: o.id,
    version: o.version,
    admissionId: o.admissionId,
    patientId: o.patientId,
    item: { id: o.itemId, code: o.itemCode, name: o.brandName ?? o.genericName, genericId: o.genericId, genericName: o.genericName, strength: o.strength, form: o.form, doseUnit: o.doseUnit, highAlert: o.highAlert },
    dose: Number(o.dose),
    doseUnit: o.doseUnit,
    route: o.route,
    frequency: o.frequency,
    startAt: iso(o.startAt),
    stopAt: iso(o.stopAt),
    days: o.days,
    firstDoseNow: o.firstDoseNow,
    indication: o.indication,
    minIntervalHours: o.minIntervalHours,
    instructions: o.instructions,
    status: shownStatus(o, now),
    orderedBy: person(o.orderedById, o.orderedByName),
    orderedAt: iso(o.orderedAt),
    replacesOrderId: o.replacesOrderId,
    checks: {
      allergy: { result: o.allergyCheck, substances, overrideReason: o.allergyOverrideReason },
      dose: {
        result: o.doseCheck,
        dailyDose: dailyDoseOf(o),
        rule: o.doseRuleId ? { minSingle: Number(o.ruleMinSingle), maxSingle: Number(o.ruleMaxSingle), maxDaily: Number(o.ruleMaxDaily), unit: o.doseUnit } : null,
        overrideReason: o.doseOverrideReason,
      },
      interactions: findings.map((f) => ({ otherOrderId: f.otherOrderId, otherItemName: f.otherItemName, interactionId: f.interactionId, severity: f.severity, advice: f.advice, overrideReason: f.overrideReason })),
      interactionSet: { version: o.setVersion, status: o.setStatus, provisional: o.setStatus === "PROVISIONAL" },
    },
    verification: {
      verifiedBy: person(o.verifiedById, o.verifiedByName),
      verifiedAt: iso(o.verifiedAt),
      secondCheckedBy: person(o.secondCheckedById, o.secondCheckedByName),
      secondCheckedAt: iso(o.secondCheckedAt),
      rejectedBy: person(o.rejectedById, o.rejectedByName),
      rejectedAt: iso(o.rejectedAt),
      rejectionReason: o.rejectionReason,
    },
    stop: o.stoppedAt ? { stoppedAt: iso(o.stoppedAt), stoppedBy: person(o.stoppedById, o.stoppedByName), reason: o.stopReason } : null,
    supply,
    sos,
    slots,
    youCan,
  };
}
