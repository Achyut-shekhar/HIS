// The inpatient chart's summary (slice 19, W10). The doctor part builds the banner and the round facts; the nursing part adds the
// early-warning fields (latest score, needs review, observations due, fluid balance, risks due) where marked, through `chartExtra`.
// Opening the chart writes an ACCESS row for the admission (the existing access log: once per user and 15 minutes).
import { dayOfStay } from "@his/shared/inpatient-rules";
import { hospitalDate } from "@his/shared/dates";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { bedRef, iso, patientView, person } from "../../internal/common.js";
import { CARE, careRowOr404, seenFlags } from "../../internal/ward-care.js";

/** Whether the encounter has an allergy review (the list digest is re-checked when it is used: orders and the first note). */
async function allergyReviewed(db, encounterId) {
  const [r] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM allergy_review WHERE encounter_id = ${encounterId}::uuid) AS yes`;
  return r.yes === true;
}

/** Slice 26: when the medical records department closed the record of the stay (CLOSED only), or null. A closed record refuses the stay's clinical writes (the database's lock, HIS34). */
async function recordClosedAt(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT closed_at AS "closedAt" FROM mrd_chart WHERE admission_id = ${admissionId}::uuid AND status = 'CLOSED'`;
  return iso(r?.closedAt ?? null);
}

/** The notes of the admission the caller may amend (their own, while IN_WARD). */
async function amendableNoteIds(db, admissionId, caller) {
  if (!caller.staffId || !caller.perms?.has(CARE.ROUND)) return [];
  const rows = await db.$queryRaw`SELECT id::text AS id FROM ip_round_note WHERE admission_id = ${admissionId}::uuid AND author_staff_id = ${caller.staffId}::uuid ORDER BY first_signed_at DESC LIMIT 100`;
  return rows.map((r) => r.id);
}

/**
 * GET /admissions/:id/chart -> { chart }. `chartExtra(tx, row, { caller, now })` (the nursing part) returns the fields it owns, merged over the
 * placeholders below.
 */
export async function getChart({ prisma, ctx, caller, id, now, chartExtra = null }) {
  return withTx(prisma, ctx, async (tx) => {
    const r = await careRowOr404(tx, id, caller, CARE.CHART);
    await recordAccess(tx, "admission", id);
    const today = hospitalDate(now);
    const inWard = r.status === "IN_WARD";
    const seen = (await seenFlags(tx, [r], { now, date: today })).get(r.id);
    const bed = bedRef(r, "bed");
    const chart = {
      admissionId: r.id,
      admissionNo: r.admissionNo,
      status: r.status,
      patient: (({ id: pid, uhid, fullName, sex, ageText, ageYears }) => ({ id: pid, uhid, fullName, sex, ageText, ageYears }))(patientView(r, today)),
      ipNo: r.admissionNo,
      department: { id: r.departmentId, name: r.departmentName },
      consultant: person(r.consultantStaffId, r.consultantName),
      bed: bed ? { id: bed.id, code: bed.code, unitId: bed.unitId, unitName: bed.unitName } : null,
      wardArrivedAt: iso(r.wardArrivedAt),
      dayOfStay: bed && inWard ? dayOfStay(r.stayStartedAt, now) : null,
      allergies: { reviewed: await allergyReviewed(tx, r.encounterId), noKnownAllergies: false, items: [] }, // the nursing part fills the items for readers of allergies
      seenToday: seen.seenToday,
      notSeenToday: seen.notSeenToday,
      lastRoundAt: seen.lastRoundAt,
      lastRoundBy: seen.lastRoundBy,
      recordClosedAt: r.status === "ENDED" ? await recordClosedAt(tx, r.id) : null, // slice 26: "Medical record closed on ..." (the writes it locks are refused)
      // Owned by the nursing part (observations, early-warning score, fluids, risks): placeholders until it completes the chart.
      latest: null,
      scale: null,
      needsReview: false,
      observationsDueAt: null,
      observationsOverdue: false,
      fluidBalanceTodayMl: 0,
      risksDue: [],
      youCan: {
        writeRound: inWard && caller.perms?.has(CARE.ROUND) === true,
        placeOrders: inWard && caller.perms?.has(CARE.ORDER) === true,
        recordObservations: false,
        review: false,
        amendableNoteIds: inWard ? await amendableNoteIds(tx, r.id, caller) : [],
      },
    };
    if (chartExtra) {
      const extra = await chartExtra(tx, r, { caller, now });
      // youCan and allergies are filled in by both parts: the nursing part's keys are laid over the doctor part's.
      Object.assign(chart, extra, { youCan: { ...chart.youCan, ...extra.youCan }, allergies: { ...chart.allergies, ...extra.allergies } });
    }
    return { chart };
  });
}
