// The emergency case as the screens read it: a board row and the full case. One place builds both, so every write answers
// what GET answers. Instants are ISO strings; money is integer paise; MLC details are never here (only isMlc).
import { Prisma } from "@prisma/client";
import { duesOfVisit } from "#modules/billing/index.js";
import { boardTimings, caseState, compareBoardRows } from "@his/shared/emergency-rules";
import { mlcIdOfCase } from "../features/mlc/mlc.repo.js";
import { edPatient, iso, person } from "./ed-common.js";

/** The current triage scale: { versionId, versionNo, status, categories: [{ category, name, targetMinutes, rank }] }, or null before the seed. */
export async function currentScale(db) {
  const [v] = await db.$queryRaw`SELECT id::text AS id, version_no AS "versionNo", status::text AS status FROM ed_triage_scale_version ORDER BY version_no DESC LIMIT 1`;
  if (!v) return null;
  const categories = await db.$queryRaw`
    SELECT category::text AS category, name, target_minutes AS "targetMinutes", rank::int AS rank
      FROM ed_triage_scale_category WHERE scale_version_id = ${v.id}::uuid ORDER BY rank`;
  return { versionId: v.id, versionNo: v.versionNo, status: v.status, categories };
}

/** { RED: { name, targetMinutes, rank }, ... } for the shared rules. */
export const scaleMap = (scale) => Object.fromEntries((scale?.categories ?? []).map((c) => [c.category, { name: c.name, targetMinutes: c.targetMinutes, rank: c.rank }]));

const COLUMNS = Prisma.sql`
  c.id::text AS "caseId", e.id::text AS "encounterId", e.visit_no AS "visitNo", c.version, c.unit_id::text AS "unitId",
  c.arrived_at AS "arrivedAt", c.arrival_mode::text AS "arrivalMode",
  c.brought_by_name AS "broughtByName", c.brought_by_phone AS "broughtByPhone", c.brought_by_relation AS "broughtByRelation",
  c.chief_complaint AS "arrivalComplaint", c.first_triaged_at AS "firstTriagedAt", c.doctor_first_seen_at AS "doctorFirstSeenAt",
  c.disposed_at AS "disposedAt", c.departed_at AS "departedAt", c.is_mlc AS "isMlc", c.noted_existing_uhid AS "notedUhid",
  e.status::text AS status, e.doctor_staff_id::text AS "doctorStaffId", st.full_name AS "doctorName", e.payer_kind::text AS "payerKind",
  p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex, p.birth_date::text AS "birthDate",
  p.birth_date_estimated AS "birthDateEstimated", p.is_unknown AS "isUnknown",
  t.category::text AS category, t.chief_complaint AS "triageComplaint", dsp.kind::text AS "dispositionKind"`;

const FROM = Prisma.sql`
  FROM ed_case c
  JOIN encounter e ON e.id = c.encounter_id
  JOIN patient p ON p.id = c.patient_id
  LEFT JOIN staff st ON st.id = e.doctor_staff_id
  LEFT JOIN LATERAL (SELECT x.category, x.chief_complaint FROM ed_triage x WHERE x.ed_case_id = c.id ORDER BY x.triaged_at DESC, x.id DESC LIMIT 1) t ON true
  LEFT JOIN ed_disposition dsp ON dsp.ed_case_id = c.id`;

/** One case row (COLUMNS), or null. */
export async function loadCaseRow(db, encounterId) {
  const [row] = await db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE c.encounter_id = ${encounterId}::uuid`;
  return row ?? null;
}

/** The board's rows: every case not handed over, and (when asked) those handed over in the last `handedOverHours`. */
export async function boardCaseRows(db, { includeHandedOverSince }) {
  return db.$queryRaw`
    SELECT ${COLUMNS} ${FROM}
     WHERE c.departed_at IS NULL OR c.departed_at > ${includeHandedOverSince}::timestamptz
     ORDER BY c.arrived_at, c.id`;
}

export function toBoardRow(r, now, scale, today) {
  const map = scaleMap(scale);
  const timings = boardTimings({ arrivedAt: r.arrivedAt, firstTriagedAt: r.firstTriagedAt, doctorFirstSeenAt: r.doctorFirstSeenAt, category: r.category, departedAt: r.departedAt }, now, map);
  return {
    encounterId: r.encounterId,
    visitNo: r.visitNo,
    version: r.version,
    patient: edPatient(r, today),
    arrivalMode: r.arrivalMode,
    category: r.category,
    categoryName: r.category ? (map[r.category]?.name ?? null) : null,
    isMlc: r.isMlc,
    arrivedAt: iso(r.arrivedAt),
    firstTriagedAt: iso(r.firstTriagedAt),
    doctorFirstSeenAt: iso(r.doctorFirstSeenAt),
    disposedAt: iso(r.disposedAt),
    departedAt: iso(r.departedAt),
    ...timings,
    doctor: person(r.doctorStaffId, r.doctorName),
    state: caseState(r),
    dispositionKind: r.dispositionKind,
  };
}

export const sortBoard = (rows, scale) => rows.sort((a, b) => compareBoardRows(a, b, scaleMap(scale)));

async function triagesOf(db, caseId) {
  const rows = await db.$queryRaw`
    SELECT t.category::text AS category, t.chief_complaint AS "chiefComplaint", t.triaged_at AS "triagedAt",
           s.id::text AS "staffId", s.full_name AS "fullName", v.version_no AS "scaleVersionNo"
      FROM ed_triage t
      JOIN ed_triage_scale_version v ON v.id = t.scale_version_id
      LEFT JOIN app_user u ON u.id = t.triaged_by_id LEFT JOIN staff s ON s.id = u.staff_id
     WHERE t.ed_case_id = ${caseId}::uuid ORDER BY t.triaged_at, t.id`;
  return rows.map((t) => ({ category: t.category, chiefComplaint: t.chiefComplaint, triagedAt: iso(t.triagedAt), triagedBy: person(t.staffId, t.fullName), scaleVersionNo: t.scaleVersionNo }));
}

async function medicationOf(db, caseId, encounterId) {
  const lines = await db.$queryRaw`
    SELECT l.id::text AS "prescriptionLineId", g.name AS "drugName", i.strength, l.dose::text AS dose, l.dose_unit::text AS "doseUnit",
           l.route::text AS route, l.frequency::text AS frequency, l.instructions
      FROM prescription_line l
      JOIN prescription p ON p.id = l.prescription_id
      JOIN drug_item i ON i.id = l.item_id JOIN drug_generic g ON g.id = i.generic_id
     WHERE l.encounter_id = ${encounterId}::uuid AND p.status = 'SIGNED' ORDER BY p.signed_at, l.position`;
  const entries = await db.$queryRaw`
    SELECT m.id::text AS id, m.prescription_line_id::text AS "prescriptionLineId", g.name AS "drugName", m.outcome::text AS outcome,
           m.given_at AS "givenAt", m.dose_given AS "doseGiven", m.route, m.not_given_reason AS "notGivenReason", m.recorded_at AS "recordedAt",
           s.id::text AS "staffId", s.full_name AS "fullName"
      FROM ed_medication_given m
      JOIN prescription_line l ON l.id = m.prescription_line_id
      JOIN drug_item i ON i.id = l.item_id JOIN drug_generic g ON g.id = i.generic_id
      LEFT JOIN app_user u ON u.id = m.recorded_by_id LEFT JOIN staff s ON s.id = u.staff_id
     WHERE m.ed_case_id = ${caseId}::uuid ORDER BY m.given_at, m.recorded_at, m.id`;
  return {
    lines: lines.map((l) => ({
      prescriptionLineId: l.prescriptionLineId,
      drugName: `${l.drugName} ${l.strength}`.trim(),
      instruction: [`${l.dose} ${l.doseUnit}`.toLowerCase(), l.route, l.frequency, l.instructions].filter(Boolean).join(", "),
    })),
    entries: entries.map((m) => ({
      id: m.id,
      prescriptionLineId: m.prescriptionLineId,
      drugName: m.drugName,
      outcome: m.outcome,
      givenAt: iso(m.givenAt),
      doseGiven: m.doseGiven,
      route: m.route,
      notGivenReason: m.notGivenReason,
      recordedBy: person(m.staffId, m.fullName),
      recordedAt: iso(m.recordedAt),
    })),
  };
}

async function dispositionOf(db, caseId) {
  const [d] = await db.$queryRaw`
    SELECT d.kind::text AS kind, d.reason, d.disposed_at AS "disposedAt", d.age_years_at_disposition AS "ageYears",
           d.dues_paise_at_disposition AS "duesPaise", d.dues_status::text AS "duesStatus", d.admission_request_id::text AS "admissionRequestId",
           d.opd_referral_id::text AS "opdReferralId", d.lama_signed_by_name AS "lamaName", d.lama_signed_by_relation AS "lamaRelation",
           d.death_at AS "deathAt", d.death_cause AS "deathCause", d.brought_dead AS "broughtDead", d.referred_to AS "referredTo", d.transport,
           s.id::text AS "staffId", s.full_name AS "fullName", w.id::text AS "witnessId", w.full_name AS "witnessName"
      FROM ed_disposition d
      JOIN staff s ON s.id = d.disposed_by_staff_id
      LEFT JOIN staff w ON w.id = d.lama_witness_staff_id
     WHERE d.ed_case_id = ${caseId}::uuid`;
  if (!d) return null;
  return {
    kind: d.kind,
    reason: d.reason,
    disposedAt: iso(d.disposedAt),
    disposedBy: person(d.staffId, d.fullName),
    ageYearsAtDisposition: d.ageYears,
    duesPaise: Number(d.duesPaise),
    duesStatus: d.duesStatus,
    admissionRequestId: d.admissionRequestId,
    opdReferralId: d.opdReferralId,
    lama: d.kind === "LAMA" ? { signedByName: d.lamaName, signedByRelation: d.lamaRelation, witness: person(d.witnessId, d.witnessName) } : null,
    death: d.kind === "DEATH" ? { deathAt: iso(d.deathAt), deathCause: d.deathCause, broughtDead: d.broughtDead } : null,
    referredOut: d.kind === "REFERRED_OUT" ? { referredTo: d.referredTo, transport: d.transport } : null,
  };
}

async function handoverOf(db, caseId) {
  const [h] = await db.$queryRaw`
    SELECT h.departed_at AS "departedAt", h.note, s.id::text AS "staffId", s.full_name AS "fullName"
      FROM ed_handover h JOIN staff s ON s.id = h.handed_over_by_staff_id WHERE h.ed_case_id = ${caseId}::uuid`;
  return h ? { departedAt: iso(h.departedAt), handedOverBy: person(h.staffId, h.fullName), note: h.note } : null;
}

/**
 * CaseDetail: the board row plus everything the case page shows (see shared/src/contracts/emergency.js). `caller` is
 * { staffId }; `mlcId` is the MLC record's id when the caller may read or write it (the database's row-level security decides), else null.
 */
export async function loadCaseDetail(db, encounterId, { now, today, caller, scale = undefined }) {
  const r = await loadCaseRow(db, encounterId);
  if (!r) return null;
  const sc = scale === undefined ? await currentScale(db) : scale;
  const [triage, medication, disposition, handover, dues, [note], [vitals]] = await Promise.all([
    triagesOf(db, r.caseId),
    medicationOf(db, r.caseId, r.encounterId),
    dispositionOf(db, r.caseId),
    handoverOf(db, r.caseId),
    duesOfVisit(db, r.encounterId),
    db.$queryRaw`SELECT EXISTS (SELECT 1 FROM consultation_note n WHERE n.encounter_id = ${r.encounterId}::uuid AND n.current_version >= 1) AS signed`,
    db.$queryRaw`SELECT v.id::text AS id FROM vitals v WHERE v.encounter_id = ${r.encounterId}::uuid ORDER BY v.recorded_at DESC, v.id DESC LIMIT 1`,
  ]);
  return {
    ...toBoardRow(r, now, sc, today),
    unitId: r.unitId,
    broughtBy: r.broughtByName || r.broughtByPhone || r.broughtByRelation ? { name: r.broughtByName, phone: r.broughtByPhone, relation: r.broughtByRelation } : null,
    chiefComplaint: r.triageComplaint ?? r.arrivalComplaint,
    triage,
    lastVitalsId: vitals?.id ?? null,
    noteSigned: note.signed === true,
    youAreCurrentDoctor: r.doctorStaffId !== null && r.doctorStaffId === (caller?.staffId ?? null),
    mlcId: await mlcIdOfCase(db, r.caseId),
    notedUhid: r.notedUhid,
    dues: dues === null ? { duesPaise: 0, status: "SETTLED", payerKind: r.payerKind } : dues,
    medication,
    disposition,
    handover,
  };
}
