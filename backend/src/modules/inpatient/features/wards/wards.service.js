// The ward census (spec AD8): the beds of one unit with their patients, who is arriving, and the transfers in and out. Self-contained for
// a ward nurse whose grant is for the unit only: names, ages, the allergy marker and the MLC marker come with the census, so no patient
// page is needed. No money. 404 for a unit the caller is not granted.
import { hospitalDate } from "@his/shared/dates";
import { dayOfStay } from "@his/shared/inpatient-rules";
import { inScope } from "#platform/authz/permissions.js";
import { problems } from "#platform/http/problem.js";
import { bedRef, canSeeAllergyMarker, canSeeMlcMarker, iso, patientView, person, scopeOf } from "../../internal/common.js";
import { ADMISSION_COLUMNS, ADMISSION_FROM, toTransferRow, transferSql } from "../../internal/views.js";
import { CARE } from "../../internal/ward-care.js";
import { unitSummary as handoverSummary } from "../handover/handover.service.js";
import { dietSummaries } from "../../internal/diet-summary.js";
import { emptyFlags, wardFlags } from "../nursing/flags.js";

async function markers(db, patientId, requestId, caller) {
  const [allergy, mlc] = await Promise.all([
    canSeeAllergyMarker(caller)
      ? db.$queryRaw`SELECT EXISTS (SELECT 1 FROM patient_allergy x WHERE x.patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND x.status = 'ACTIVE') AS yes`
      : null,
    canSeeMlcMarker(caller)
      ? db.$queryRaw`SELECT EXISTS (SELECT 1 FROM admission_request q JOIN ed_case c ON c.encounter_id = q.source_encounter_id WHERE q.id = ${requestId}::uuid AND c.is_mlc) AS yes`
      : null,
  ]);
  return { hasAllergy: allergy ? allergy[0].yes === true : false, isMlc: mlc ? mlc[0].yes === true : false };
}

export async function census({ prisma, caller, unitId, now, today }) {
  const scope = scopeOf(caller, "inpatient.ward.care");
  if (!scope) throw problems.forbidden();
  if (!inScope(scope, unitId)) throw problems.notFound();
  const [unit] = await prisma.$queryRaw`SELECT id::text AS id, name FROM unit WHERE id = ${unitId}::uuid AND kind IN ('WARD', 'ICU')`;
  if (!unit) throw problems.notFound();

  const patients = await prisma.$queryRaw`
    SELECT ${ADMISSION_COLUMNS}
      ${ADMISSION_FROM} WHERE a.status IN ('ALLOTTED', 'IN_WARD') AND sb.unit_id = ${unitId}::uuid`;
  // The early-warning flags of every patient in one batch (slice 19): for those who may open a chart, else the empty flags.
  const flags = caller.perms?.has(CARE.CHART) ? await wardFlags(prisma, patients, { now, date: today }) : null;
  const diets = await dietSummaries(prisma, patients.filter((r) => r.status === "IN_WARD").map((r) => r.id), now); // slice 21: the diet in words, with its flags
  const patientOf = async (r) => ({
    admissionId: r.id,
    admissionNo: r.admissionNo,
    patient: patientView(r, today),
    consultant: person(r.consultantStaffId, r.consultantName),
    admittedOn: hospitalDate(r.wardArrivedAt ?? r.allottedAt ?? r.startedAt),
    dayOfStay: dayOfStay(r.stayStartedAt, now),
    ...(await markers(prisma, r.patientId, r.admissionRequestId, caller)),
    ...(flags?.get(r.id) ?? emptyFlags()),
    diet: diets.get(r.id) ?? null,
  });
  const byBed = new Map();
  const arriving = [];
  for (const r of patients) {
    const p = await patientOf(r);
    if (r.status === "IN_WARD") byBed.set(r.bedId, p);
    else arriving.push({ p, at: r.allottedAt });
  }
  const beds = await prisma.$queryRaw`
    SELECT b.id::text AS "bedId", b.code AS "bedCode", b.unit_id::text AS "bedUnitId", u.name AS "bedUnitName", c.code::text AS "bedClass", c.name AS "bedClassName",
           b.state::text AS state, b.state_since AS "stateSince"
      FROM bed b JOIN unit u ON u.id = b.unit_id JOIN bed_class c ON c.id = b.bed_class_id WHERE b.unit_id = ${unitId}::uuid AND b.active ORDER BY b.code`;

  const transferRows = await prisma.$queryRaw`
    SELECT ${transferSql.TRANSFER_COLUMNS} ${transferSql.TRANSFER_FROM}
     WHERE t.status IN ('REQUESTED', 'BED_HELD') AND (fb.unit_id = ${unitId}::uuid OR tb.unit_id = ${unitId}::uuid)
     ORDER BY (t.urgency = 'URGENT') DESC, t.requested_at, t.id`;
  const rows = transferRows.map((r) => ({ r, view: toTransferRow(r, { now, today }) }));
  return {
    now: iso(now),
    // unit.handover (slice 21): the nursing handover status, the one waiting, the flags; null without handover.write.
    unit: { ...unit, handover: await handoverSummary(prisma, caller, unit, now) },
    beds: beds.map((b) => ({
      bed: bedRef(b, "bed"),
      state: b.state,
      stateSince: iso(b.stateSince),
      patient: byBed.get(b.bedId) ?? null,
    })),
    arriving: arriving.sort((a, b) => a.at - b.at).map((a) => a.p),
    transfersIn: rows.filter((x) => x.r.heldUnitId === unitId && x.r.status === "BED_HELD").map((x) => x.view),
    transfersOut: rows.filter((x) => x.r.fromUnitId === unitId).map((x) => x.view),
  };
}
