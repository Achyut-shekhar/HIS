// The admission and the transfer as the screens read them: one place builds both, so every write answers what GET answers. Instants are
// ISO strings, money is integer paise, and only the admission desk and the billing desk (canSeeMoney) get deposits or the estimate.
// An admission is visible to a caller by their inpatient.admission.read scope: hospital-wide holders see all (a doctor, only their
// department), a ward nurse the admissions whose open bed (or held transfer bed) is in a unit they are granted: anything else is a 404.
import { Prisma } from "@prisma/client";
import { dayOfStay, reservationState, canAllotBed } from "@his/shared/inpatient-rules";
import { fromDbPaise } from "#platform/db/money.js";
import {
  bedRef,
  canSeeAllergyMarker,
  canSeeMlcMarker,
  canSeeMoney,
  holds,
  iso,
  minutesSince,
  narrowsToDepartment,
  patientView,
  person,
  scopeOf,
} from "./common.js";
import { depositStateOf } from "./deposit-state.js";
import { depositAllowsAllotment } from "@his/shared/inpatient-rules";

const PATIENT_COLUMNS = Prisma.sql`
  p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex, p.birth_date::text AS "birthDate",
  p.birth_date_estimated AS "birthDateEstimated", p.is_unknown AS "isUnknown"`;

/** The columns of a bed joined as `${alias}` (bed), `${unitAlias}` (unit) and `${classAlias}` (bed_class), named for bedRef(row, prefix). */
const bedColumns = (b, u, c, p) => Prisma.raw(
  `${b}.id::text AS "${p}Id", ${b}.code AS "${p}Code", ${u}.id::text AS "${p}UnitId", ${u}.name AS "${p}UnitName", ${c}.code::text AS "${p}Class", ${c}.name AS "${p}ClassName"`,
);

export const ADMISSION_COLUMNS = Prisma.sql`
  a.id::text AS id, a.admission_no AS "admissionNo", a.version, a.status::text AS status, a.encounter_id::text AS "encounterId",
  a.admission_request_id::text AS "admissionRequestId", a.department_id::text AS "departmentId", d.name AS "departmentName",
  a.consultant_staff_id::text AS "consultantStaffId", cs.full_name AS "consultantName", a.payer_kind::text AS "payerKind",
  a.price_list_id::text AS "priceListId", pl.name AS "priceListName", a.panel_reference AS "panelReference", a.is_emergency AS "isEmergency",
  a.requested_ward_type::text AS "requestedWardType", a.urgency::text AS urgency, a.started_at AS "startedAt", a.allotted_at AS "allottedAt",
  a.ward_arrived_at AS "wardArrivedAt", a.cancelled_at AS "cancelledAt", a.cancel_reason AS "cancelReason",
  ${PATIENT_COLUMNS},
  ${bedColumns("sb", "su", "sc", "bed")}, st.started_at AS "stayStartedAt", st.id::text AS "stayId",
  ${bedColumns("hb", "hu", "hc", "held")}`;

export const ADMISSION_FROM = Prisma.sql`
  FROM admission a
  JOIN patient p ON p.id = a.patient_id
  JOIN department d ON d.id = a.department_id
  JOIN staff cs ON cs.id = a.consultant_staff_id
  JOIN price_list pl ON pl.id = a.price_list_id
  LEFT JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
  LEFT JOIN bed sb ON sb.id = st.bed_id LEFT JOIN unit su ON su.id = sb.unit_id LEFT JOIN bed_class sc ON sc.id = sb.bed_class_id
  LEFT JOIN bed_reservation hr ON hr.admission_id IS NULL AND hr.released_at IS NULL
        AND hr.transfer_id IN (SELECT t.id FROM transfer t WHERE t.admission_id = a.id AND t.status = 'BED_HELD')
  LEFT JOIN bed hb ON hb.id = hr.bed_id LEFT JOIN unit hu ON hu.id = hb.unit_id LEFT JOIN bed_class hc ON hc.id = hb.bed_class_id`;

/** The staff record's department of the caller (a doctor's own department), or null. */
export async function departmentOfStaff(db, staffId) {
  if (!staffId) return null;
  const [row] = await db.$queryRaw`SELECT department_id::text AS id FROM staff WHERE id = ${staffId}::uuid`;
  return row?.id ?? null;
}

/**
 * Whether the caller may use the admission row (ADMISSION_COLUMNS) under permission `code`: false when it is outside their scope (a 404
 * for them). Hospital-wide holders see all (a doctor, only their department); unit-scoped ones the admissions whose bed is in their unit.
 */
export function admissionVisible(caller, r, callerDepartmentId, code = "inpatient.admission.read") {
  const scope = scopeOf(caller, code);
  if (!scope) return false;
  if (scope.all && (narrowsToDepartment(caller) ? callerDepartmentId !== null && r.departmentId === callerDepartmentId : true)) return true;
  return (r.bedUnitId !== null && scope.units.has(r.bedUnitId)) || (r.heldUnitId !== null && scope.units.has(r.heldUnitId));
}

// ---- Transfer rows
const TRANSFER_COLUMNS = Prisma.sql`
  t.id::text AS id, t.admission_id::text AS "admissionId", a.admission_no AS "admissionNo", t.status::text AS status, t.version,
  t.requested_ward_type::text AS "requestedWardType", t.unit_id::text AS "requestedUnitId", tu.name AS "requestedUnitName", t.reason, t.urgency::text AS urgency,
  t.requested_by_id::text AS "requestedById", his_user_staff_id(t.requested_by_id)::text AS "requestedByStaffId", his_user_staff_name(t.requested_by_id) AS "requestedByName",
  t.requested_at AS "requestedAt", t.bed_held_at AS "bedHeldAt", t.done_at AS "doneAt", t.cancel_reason AS "cancelReason", a.department_id::text AS "departmentId",
  ${PATIENT_COLUMNS},
  ${bedColumns("fb", "fu", "fc", "from")}, ${bedColumns("tb", "tbu", "tbc", "held")}`;

const TRANSFER_FROM = Prisma.sql`
  FROM transfer t
  JOIN admission a ON a.id = t.admission_id
  JOIN patient p ON p.id = a.patient_id
  LEFT JOIN unit tu ON tu.id = t.unit_id
  LEFT JOIN bed_stay fs ON fs.admission_id = t.admission_id AND fs.voided_at IS NULL
        AND (t.status = 'DONE' AND fs.ended_at = t.done_at OR t.status <> 'DONE' AND fs.ended_at IS NULL)
  LEFT JOIN bed fb ON fb.id = fs.bed_id LEFT JOIN unit fu ON fu.id = fb.unit_id LEFT JOIN bed_class fc ON fc.id = fb.bed_class_id
  LEFT JOIN bed_reservation tr ON tr.transfer_id = t.id AND tr.released_at IS NULL
  LEFT JOIN bed_stay ts ON ts.transfer_id = t.id AND ts.voided_at IS NULL
  LEFT JOIN bed tb ON tb.id = COALESCE(tr.bed_id, ts.bed_id) LEFT JOIN unit tbu ON tbu.id = tb.unit_id LEFT JOIN bed_class tbc ON tbc.id = tb.bed_class_id`;

export const transferSql = { TRANSFER_COLUMNS, TRANSFER_FROM };

/** TransferRow from a row of TRANSFER_COLUMNS (`withPatient` false drops the patient, as AdmissionDetail.transfer does). */
export function toTransferRow(r, { now, today, withPatient = true }) {
  const row = {
    id: r.id,
    admissionId: r.admissionId,
    admissionNo: r.admissionNo,
    status: r.status,
    version: r.version,
    fromBed: bedRef(r, "from"),
    requestedWardType: r.requestedWardType,
    requestedUnit: r.requestedUnitId ? { id: r.requestedUnitId, name: r.requestedUnitName } : null,
    reason: r.reason,
    urgency: r.urgency,
    requestedBy: person(r.requestedByStaffId, r.requestedByName),
    requestedAt: iso(r.requestedAt),
    waitingMinutes: minutesSince(r.requestedAt, now),
    heldBed: bedRef(r, "held"),
    bedHeldAt: iso(r.bedHeldAt),
    doneAt: iso(r.doneAt),
    cancelReason: r.cancelReason,
  };
  if (withPatient) row.patient = patientView(r, today);
  return row;
}

export async function liveTransferOf(db, admissionId, { now, today }) {
  const [r] = await db.$queryRaw`SELECT ${TRANSFER_COLUMNS} ${TRANSFER_FROM} WHERE t.admission_id = ${admissionId}::uuid AND t.status IN ('REQUESTED', 'BED_HELD')`;
  return r ? toTransferRow(r, { now, today, withPatient: false }) : null;
}

// ---- Admission detail
const reservationOfAdmission = (db, admissionId) => db.$queryRaw`
  SELECT r.id::text AS id, r.admission_id::text AS "admissionId", r.reserved_at AS "reservedAt", r.expires_at AS "expiresAt", r.released_at AS "releasedAt",
         ${bedColumns("b", "u", "c", "bed")}
    FROM bed_reservation r JOIN bed b ON b.id = r.bed_id JOIN unit u ON u.id = b.unit_id JOIN bed_class c ON c.id = b.bed_class_id
   WHERE r.admission_id = ${admissionId}::uuid AND r.released_at IS NULL`;

export const toReservation = (r, now) => ({
  id: r.id,
  bed: bedRef(r, "bed"),
  admissionId: r.admissionId ?? null,
  transferId: r.transferId ?? null,
  reservedAt: iso(r.reservedAt),
  expiresAt: iso(r.expiresAt),
  state: reservationState({ expiresAt: r.expiresAt, releasedAt: r.releasedAt }, now),
});

async function estimateOf(db, admissionId) {
  const [e] = await db.$queryRaw`
    SELECT e.id::text AS id, e.version_no AS "versionNo", e.bed_class::text AS "bedClass", bc.name AS "className", e.expected_days AS "expectedDays",
           e.price_list_id::text AS "priceListId", pl.name AS "priceListName", e.total_paise AS "totalPaise", e.created_at AS "createdAt",
           his_user_staff_id(e.created_by_id)::text AS "byStaffId", his_user_staff_name(e.created_by_id) AS "byName"
      FROM admission_estimate e JOIN bed_class bc ON bc.code = e.bed_class JOIN price_list pl ON pl.id = e.price_list_id
     WHERE e.admission_id = ${admissionId}::uuid ORDER BY e.version_no DESC LIMIT 1`;
  if (!e) return null;
  const lines = await db.$queryRaw`
    SELECT l.service_id::text AS "serviceId", s.code AS "serviceCode", s.name AS "serviceName", l.kind, l.quantity,
           l.unit_price_paise AS "unitPricePaise", l.line_total_paise AS "lineTotalPaise"
      FROM admission_estimate_line l JOIN billable_service s ON s.id = l.service_id WHERE l.estimate_id = ${e.id}::uuid ORDER BY l.line_no`;
  return {
    id: e.id,
    versionNo: e.versionNo,
    bedClass: e.bedClass,
    className: e.className,
    expectedDays: e.expectedDays,
    priceListId: e.priceListId,
    priceListName: e.priceListName,
    lines: lines.map((l) => ({
      serviceId: l.serviceId,
      serviceCode: l.serviceCode,
      serviceName: l.serviceName,
      kind: l.kind,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise === null ? null : fromDbPaise(l.unitPricePaise),
      lineTotalPaise: l.lineTotalPaise === null ? null : fromDbPaise(l.lineTotalPaise),
      priced: l.unitPricePaise !== null,
    })),
    totalPaise: fromDbPaise(e.totalPaise),
    createdAt: iso(e.createdAt),
    createdBy: person(e.byStaffId, e.byName),
  };
}

export async function consentsOf(db, admissionId) {
  const rows = await db.$queryRaw`
    SELECT k.id::text AS id, k.kind, k.form_no AS "formNo", k.signer_kind AS "signerKind", k.signer_name AS "signerName", k.signer_relationship AS "signerRelationship",
           k.signer_phone AS "signerPhone", k.language, k.signed_at AS "signedAt", k.created_at AS "recordedAt",
           his_user_staff_id(k.created_by_id)::text AS "byStaffId", his_user_staff_name(k.created_by_id) AS "byName",
           k.voided_at AS "voidedAt", his_user_staff_id(k.voided_by_id)::text AS "voidedByStaffId", his_user_staff_name(k.voided_by_id) AS "voidedByName", k.void_reason AS "voidReason"
      FROM admission_consent k WHERE k.admission_id = ${admissionId}::uuid ORDER BY k.created_at DESC, k.id DESC`;
  return rows.map((k) => ({
    id: k.id,
    kind: k.kind,
    formNo: k.formNo,
    signer: { kind: k.signerKind, name: k.signerName, relationship: k.signerRelationship, phone: k.signerPhone },
    language: k.language,
    signedAt: iso(k.signedAt),
    recordedAt: iso(k.recordedAt),
    recordedBy: person(k.byStaffId, k.byName),
    voided: k.voidedAt === null ? null : { at: iso(k.voidedAt), by: person(k.voidedByStaffId, k.voidedByName), reason: k.voidReason },
  }));
}

/** The admission row (ADMISSION_COLUMNS) when the caller may use it under `code`, else null (a 404). */
export async function visibleRow(db, id, caller, code = "inpatient.admission.read") {
  const [r] = await db.$queryRaw`SELECT ${ADMISSION_COLUMNS} ${ADMISSION_FROM} WHERE a.id = ${id}::uuid`;
  if (!r) return null;
  const callerDepartmentId = narrowsToDepartment(caller) ? await departmentOfStaff(db, caller.staffId) : null;
  return admissionVisible(caller, r, callerDepartmentId, code) ? r : null;
}

/** The admission as AdmissionDetail, or null when there is none or the caller may not see it. */
export async function loadAdmissionDetail(db, id, { now, today, caller }) {
  const [r] = await db.$queryRaw`SELECT ${ADMISSION_COLUMNS} ${ADMISSION_FROM} WHERE a.id = ${id}::uuid`;
  if (!r) return null;
  const callerDepartmentId = narrowsToDepartment(caller) ? await departmentOfStaff(db, caller.staffId) : null;
  if (!admissionVisible(caller, r, callerDepartmentId)) return null;
  return buildDetail(db, r, { now, today, caller });
}

export async function buildDetail(db, r, { now, today, caller }) {
  const money = canSeeMoney(caller);
  const [consents, estimate, resv, wristband, transfer, allergy, mlc, deposit] = await Promise.all([
    consentsOf(db, r.id),
    money ? estimateOf(db, r.id) : null,
    reservationOfAdmission(db, r.id),
    db.$queryRaw`SELECT count(*)::int AS n, max(printed_at) AS last FROM wristband_print WHERE admission_id = ${r.id}::uuid`,
    liveTransferOf(db, r.id, { now, today }),
    canSeeAllergyMarker(caller)
      ? db.$queryRaw`SELECT EXISTS (SELECT 1 FROM patient_allergy x WHERE x.patient_id = ANY(patient_family_ids(${r.patientId}::uuid)) AND x.status = 'ACTIVE') AS yes`
      : null,
    canSeeMlcMarker(caller)
      ? db.$queryRaw`SELECT EXISTS (SELECT 1 FROM admission_request q JOIN ed_case c ON c.encounter_id = q.source_encounter_id WHERE q.id = ${r.admissionRequestId}::uuid AND c.is_mlc) AS yes`
      : null,
    money ? depositStateOf(db, r) : null,
  ]);
  const live = consents.find((c) => c.voided === null) ?? null;
  const blockers = [];
  if (r.status === "STARTED") {
    if (live === null) blockers.push("CONSENT_REQUIRED");
    if (money && deposit !== null && !depositAllowsAllotment(deposit.status)) blockers.push("DEPOSIT_SHORT");
  }
  const reservation = resv[0] ? toReservation(resv[0], now) : null;
  const bed = bedRef(r, "bed");
  const wardCare = scopeOf(caller, "inpatient.ward.care");
  const detail = {
    id: r.id,
    admissionNo: r.admissionNo,
    version: r.version,
    status: r.status,
    patient: patientView(r, today),
    encounterId: r.encounterId,
    admissionRequestId: r.admissionRequestId,
    department: { id: r.departmentId, name: r.departmentName },
    consultant: person(r.consultantStaffId, r.consultantName),
    payer: r.payerKind === "CASH" ? { kind: "CASH" } : { kind: "PANEL", priceListId: r.priceListId, priceListName: r.priceListName, reference: r.panelReference },
    isEmergency: r.isEmergency,
    requestedWardType: r.requestedWardType,
    urgency: r.urgency,
    startedAt: iso(r.startedAt),
    allottedAt: iso(r.allottedAt),
    wardArrivedAt: iso(r.wardArrivedAt),
    cancelledAt: iso(r.cancelledAt),
    cancelReason: r.cancelReason,
    dayOfStay: bed && r.status !== "CANCELLED" ? dayOfStay(r.stayStartedAt, now) : null,
    bed: bed ? { ...bed, stayStartedAt: iso(r.stayStartedAt) } : null,
    isMlc: mlc === null ? false : mlc[0].yes === true,
    hasAllergy: allergy === null ? false : allergy[0].yes === true,
    consent: live,
    consents,
    reservation,
    wristband: { printedCount: wristband[0].n, lastPrintedAt: iso(wristband[0].last) },
    transfer,
    canAllot: r.status === "STARTED" && blockers.length === 0,
    blockers,
    youCan: {
      manage: holds(caller, "inpatient.admission.manage"),
      receive: r.status === "ALLOTTED" && wardCare !== null && r.bedUnitId !== null && (wardCare.all || wardCare.units.has(r.bedUnitId)),
      requestTransfer: r.status === "IN_WARD" && transfer === null && holds(caller, "inpatient.transfer.request"),
      cancelTransfer: transfer !== null && (holds(caller, "inpatient.transfer.request") || holds(caller, "inpatient.admission.manage")),
    },
  };
  if (money) {
    detail.deposit = deposit === null ? null : { status: deposit.status, minimumPaise: deposit.minimumPaise, depositedPaise: deposit.depositedPaise, shortByPaise: deposit.shortByPaise, waiver: deposit.waiver };
    detail.estimate = estimate;
  }
  return detail;
}

/** What canAllotBed needs from a board row, so the allottable flag uses the shared rule. */
export const allottable = (bed, admissionId, now) => canAllotBed(bed, admissionId, now);

/** The transfer as TransferRow (with its patient), or null. */
export async function loadTransfer(db, id, { now, today }) {
  const [r] = await db.$queryRaw`SELECT ${TRANSFER_COLUMNS} ${TRANSFER_FROM} WHERE t.id = ${id}::uuid`;
  return r ? { row: r, view: toTransferRow(r, { now, today }) } : null;
}
