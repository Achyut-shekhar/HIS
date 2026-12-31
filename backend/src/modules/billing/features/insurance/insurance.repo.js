// The insurance desk's reads and writes (slice 27, E4 to E6): raw SQL. Billing reads the admission, bed and patient tables as the inpatient bill does; it never imports
// inpatient. Money is selected as text and converted with fromDbPaise. Every write goes through the guards of migrations 20261223110000 and 20261223111000 (HIS35).
import { Prisma } from "@prisma/client";
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";
import { fromDbSignedPaise } from "../../internal/signed-paise.js";

const money = (text) => (text === null || text === undefined ? null : fromDbPaise(text));
const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const likeOf = (text) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** The admission a case belongs to, no lock (the writers lock the admission before the case), or null. */
export async function admissionOfCase(db, caseId) {
  const [r] = await db.$queryRaw`SELECT admission_id::text AS "admissionId" FROM ins_case WHERE id = ${caseId}::uuid`;
  return r?.admissionId ?? null;
}

/** The case row locked FOR UPDATE (after its admission and encounter), or null. */
export async function lockCase(tx, caseId) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, admission_id::text AS "admissionId", patient_id::text AS "patientId", price_list_id::text AS "priceListId", status, version, query_from AS "queryFrom",
           approved_paise::text AS approved, final_approved_paise::text AS "finalApproved", final_reference AS "finalReference"
      FROM ins_case WHERE id = ${caseId}::uuid FOR UPDATE`;
  return r ? { ...r, approvedPaise: money(r.approved), finalApprovedPaise: money(r.finalApproved) } : null;
}

const HEAD_SELECT = Prisma.sql`
  c.id::text AS id, c.admission_id::text AS "admissionId", c.patient_id::text AS "patientId", c.price_list_id::text AS "priceListId", c.status, c.status_since AS "statusSince",
  c.requested_paise::text AS requested, c.approved_paise::text AS approved, c.final_approved_paise::text AS "finalApproved", c.final_reference AS "finalReference",
  c.co_pay_paise::text AS "coPay", c.non_payable_paise::text AS "nonPayable", c.version,
  a.admission_no AS "ipNo", a.status::text AS "admissionStatus", a.started_at AS "admittedAt", a.encounter_id::text AS "encounterId",
  d.id::text AS "departmentId", d.name AS "departmentName",
  p.uhid, p.full_name AS "patientName", p.sex::text AS sex, p.birth_date::text AS "birthDate", p.birth_date_estimated AS "birthDateEstimated",
  pl.name AS "payerName", pl.payer_type::text AS "payerType",
  ae.ended_at AS "endedAt", coalesce(gp.issued_at, ae.ended_at) AS "gatePassAt"`;
const HEAD_FROM = Prisma.sql`
  FROM ins_case c JOIN admission a ON a.id = c.admission_id JOIN patient p ON p.id = c.patient_id JOIN department d ON d.id = a.department_id
  JOIN price_list pl ON pl.id = c.price_list_id
  LEFT JOIN admission_end ae ON ae.admission_id = a.id
  LEFT JOIN ip_gate_pass gp ON gp.admission_id = a.id AND gp.status = 'USED'`;

/** The case with its admission, patient, payer and end, no lock; null when there is none. */
export async function caseHead(db, id) {
  const [r] = await db.$queryRaw`SELECT ${HEAD_SELECT} ${HEAD_FROM} WHERE c.id = ${id}::uuid`;
  return r ?? null;
}

/** The live (not cancelled) case of an admission, or null. */
export async function liveCaseOfAdmission(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT id::text AS id, status, version, price_list_id::text AS "priceListId" FROM ins_case WHERE admission_id = ${admissionId}::uuid AND status <> 'CANCELLED'`;
  return r ?? null;
}

/** The bed an admission is in (or was last in): { wardId, wardName, bedId, bedCode, bedClass }, or null. */
export async function bedOfAdmission(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT u.id::text AS "wardId", u.name AS "wardName", b.id::text AS "bedId", b.code AS "bedCode", bc.code::text AS "bedClass"
      FROM bed_stay s JOIN bed b ON b.id = s.bed_id JOIN unit u ON u.id = b.unit_id JOIN bed_class bc ON bc.id = b.bed_class_id
     WHERE s.admission_id = ${admissionId}::uuid AND s.voided_at IS NULL ORDER BY s.started_at DESC LIMIT 1`;
  return r ?? null;
}

/** The latest saved eligibility of a case, or null. */
export async function latestEligibility(db, caseId) {
  const [r] = await db.$queryRaw`
    SELECT e.id::text AS id, e.price_list_id::text AS "priceListId", pl.name AS "payerName", pl.payer_type::text AS "payerType", e.policy_number AS "policyNumber", e.member_name AS "memberName",
           e.relationship, e.policy_valid_until::text AS "policyValidUntil", e.policy_warning_acknowledged AS "ack", e.id_proof_type AS "idType", e.id_proof_last4 AS "idLast4",
           e.sum_insured_paise::text AS "sumInsured", e.co_pay_percent AS "coPayPercent", e.eligible_bed_class AS "eligibleBedClass", e.eligible_room_rent_paise::text AS "eligibleRent",
           e.consent_signed_on::text AS "consentSignedOn", e.created_at AS "recordedAt",
           his_user_staff_id(e.created_by_id)::text AS "staffId", coalesce(his_user_staff_name(e.created_by_id), u.display_name) AS "staffName"
      FROM ins_case_eligibility e JOIN price_list pl ON pl.id = e.price_list_id JOIN app_user u ON u.id = e.created_by_id
     WHERE e.case_id = ${caseId}::uuid ORDER BY e.created_at DESC, e.id DESC LIMIT 1`;
  return r ?? null;
}

/** Whether the case has any step recorded (the eligibility counts). */
export async function hasEvents(db, caseId) {
  const [r] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM ins_case_event WHERE case_id = ${caseId}::uuid) AS yes`;
  return r.yes === true;
}

/** Every step of a case, oldest first, with who recorded it and the number of the release that logged its documents. */
export async function eventsOf(db, caseId) {
  const rows = await db.$queryRaw`
    SELECT e.id::text AS id, e.kind, e.occurred_at AS "occurredAt", e.created_at AS "recordedAt", e.reference, e.amount_paise::text AS amount, e.how_sent AS "howSent", e.note,
           e.deduction_reason AS "deductionReason", e.received_on::text AS "receivedOn", e.documents, e.details, r.number AS "releaseNumber",
           his_user_staff_id(e.created_by_id)::text AS "staffId", coalesce(his_user_staff_name(e.created_by_id), u.display_name) AS "staffName"
      FROM ins_case_event e JOIN app_user u ON u.id = e.created_by_id LEFT JOIN record_release r ON r.id = e.release_id
     WHERE e.case_id = ${caseId}::uuid ORDER BY e.seq`;
  return rows.map((r) => ({ ...r, amountPaise: money(r.amount), occurredAt: iso(r.occurredAt), recordedAt: iso(r.recordedAt), documents: r.documents ?? [] }));
}

/** The money of the case from the ledger: the live bill, the final bill, the approved credit, payments, deductions, write-offs. */
export async function moneyOfCase(db, { caseId, admissionId }) {
  const [r] = await db.$queryRaw`
    SELECT admission_net_charges_paise(${admissionId}::uuid)::text AS running, admission_balance_paise(${admissionId}::uuid)::text AS balance,
           coalesce((SELECT sum(e.amount_paise) FROM ins_case_event e WHERE e.case_id = ${caseId}::uuid AND e.kind = 'PAYMENT_RECEIVED'), 0)::text AS payments,
           coalesce((SELECT sum(e.amount_paise) FROM ins_case_event e WHERE e.case_id = ${caseId}::uuid AND e.kind = 'DEDUCTION'), 0)::text AS deductions,
           coalesce((SELECT sum(e.amount_paise) FROM ins_case_event e WHERE e.case_id = ${caseId}::uuid AND e.kind = 'CLOSED'), 0)::text AS "writtenOff",
           ins_case_credit_paise(${caseId}::uuid)::text AS credit`;
  return {
    runningBillPaise: fromDbPaise(r.running),
    balancePaise: fromDbSignedPaise(r.balance),
    paymentsPaise: fromDbPaise(r.payments),
    deductionsPaise: fromDbPaise(r.deductions),
    writtenOffPaise: fromDbPaise(r.writtenOff),
    creditPaise: fromDbPaise(r.credit),
  };
}

/** The live final bill of the admission: { id, number, current, totalPaise }, or null. */
export async function liveFinalOf(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT b.id::text AS id, b.number, ip_bill_is_current(b.id) AS current, b.net_charges_paise::text AS total
      FROM ip_bill b WHERE b.admission_id = ${admissionId}::uuid AND b.kind = 'FINAL' AND b.status = 'LIVE'`;
  return r ? { id: r.id, number: r.number, current: r.current === true, totalPaise: fromDbSignedPaise(r.total) } : null;
}

/** The credit of the case that is pending or approved (the case's own credit), or the latest decided one; null without any. */
export async function creditOfCase(db, caseId) {
  const [r] = await db.$queryRaw`
    SELECT c.id::text AS id, c.status, c.amount_paise::text AS amount, c.payer_reference AS "payerReference", ar.id::text AS "approvalRequestId", c.final_bill_id::text AS "finalBillId"
      FROM ip_discharge_credit c LEFT JOIN approval_request ar ON ar.kind = 'billing.discharge_credit' AND ar.subject_id = c.id
     WHERE c.case_id = ${caseId}::uuid ORDER BY (c.status IN ('PENDING', 'APPROVED')) DESC, c.created_at DESC LIMIT 1`;
  return r ? { ...r, amountPaise: fromDbPaise(r.amount) } : null;
}

/** The write-off proposal waiting for the billing head: { id, writeOffPaise, reason, proposedAt, proposedBy, approvalRequestId }, or null. */
export async function pendingClose(db, caseId) {
  const [r] = await db.$queryRaw`
    SELECT x.id::text AS id, x.write_off_paise::text AS amount, x.reason, x.created_at AS "proposedAt", ar.id::text AS "approvalRequestId",
           his_user_staff_id(x.created_by_id)::text AS "staffId", coalesce(his_user_staff_name(x.created_by_id), u.display_name) AS "staffName"
      FROM ins_claim_close x JOIN app_user u ON u.id = x.created_by_id LEFT JOIN approval_request ar ON ar.kind = 'billing.claim_close' AND ar.subject_id = x.id
     WHERE x.case_id = ${caseId}::uuid AND x.status = 'PENDING'`;
  return r ? { ...r, writeOffPaise: fromDbPaise(r.amount), proposedAt: iso(r.proposedAt) } : null;
}

export async function closeById(db, id) {
  const [r] = await db.$queryRaw`
    SELECT x.id::text AS id, x.case_id::text AS "caseId", x.write_off_paise::text AS amount, x.reason, x.status, x.version,
           his_user_staff_id(x.created_by_id)::text AS "staffId", coalesce(his_user_staff_name(x.created_by_id), u.display_name) AS "staffName"
      FROM ins_claim_close x JOIN app_user u ON u.id = x.created_by_id WHERE x.id = ${id}::uuid`;
  return r ? { ...r, writeOffPaise: fromDbPaise(r.amount) } : null;
}

export async function lockClose(tx, id) {
  const [r] = await tx.$queryRaw`SELECT x.id::text AS id, x.case_id::text AS "caseId", x.status, x.write_off_paise::text AS amount FROM ins_claim_close x WHERE x.id = ${id}::uuid FOR UPDATE`;
  return r ? { ...r, writeOffPaise: fromDbPaise(r.amount) } : null;
}

export async function insertClose(tx, { caseId, writeOffPaise, reason }) {
  const [r] = await tx.$queryRaw`INSERT INTO ins_claim_close (case_id, write_off_paise, reason) VALUES (${caseId}::uuid, ${toDbPaise(writeOffPaise)}, ${reason}) RETURNING id::text AS id`;
  return r.id;
}

export function setCloseStatus(tx, { id, status }) {
  return tx.$executeRaw`UPDATE ins_claim_close SET status = ${status}, version = version + 1 WHERE id = ${id}::uuid AND status = 'PENDING'`;
}

/** Whether the stay is medico-legal by any of its three sources: the flag only. */
export async function medicoLegalOf(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT records_stay_medico_legal(${admissionId}::uuid) AS yes`;
  return r.yes === true;
}

/** The claim upload days of a payer: the latest rule's, or null (the default applies). */
export async function uploadDaysOf(db, priceListId) {
  const [r] = await db.$queryRaw`SELECT claim_upload_days AS days FROM ins_payer_rule WHERE price_list_id = ${priceListId}::uuid ORDER BY created_at DESC, id DESC LIMIT 1`;
  return r?.days ?? null;
}

// ---- Writes
/** Inserts one step (the guard orders it and the AFTER trigger moves the case); its id. */
export async function insertEvent(tx, e) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ins_case_event (case_id, kind, occurred_at, received_on, reference, amount_paise, how_sent, note, deduction_reason, documents, release_id, close_id, details)
    VALUES (${e.caseId}::uuid, ${e.kind}, ${e.occurredAt}::timestamptz, ${e.receivedOn ?? null}::date, ${e.reference ?? null}, ${e.amountPaise === undefined || e.amountPaise === null ? null : toDbPaise(e.amountPaise)},
            ${e.howSent ?? null}, ${e.note ?? null}, ${e.deductionReason ?? null}, ${e.documents ?? []}::text[], ${e.releaseId ?? null}::uuid, ${e.closeId ?? null}::uuid,
            ${JSON.stringify(e.details ?? {})}::jsonb)
    RETURNING id::text AS id`;
  return r.id;
}

export function insertEligibility(tx, e) {
  return tx.$executeRaw`
    INSERT INTO ins_case_eligibility (case_id, price_list_id, policy_number, member_name, relationship, policy_valid_until, policy_warning_acknowledged, id_proof_type, id_proof_last4,
                                      sum_insured_paise, co_pay_percent, eligible_bed_class, eligible_room_rent_paise, consent_signed_on)
    VALUES (${e.caseId}::uuid, ${e.priceListId}::uuid, ${e.policyNumber}, ${e.memberName}, ${e.relationship}, ${e.policyValidUntil}::date, ${e.policyWarningAcknowledged}, ${e.idProof.type},
            ${e.idProof.last4}, ${e.sumInsuredPaise === undefined || e.sumInsuredPaise === null ? null : toDbPaise(e.sumInsuredPaise)}, ${e.coPayPercent}, ${e.eligibleBedClass},
            ${e.eligibleRoomRentPaise === undefined || e.eligibleRoomRentPaise === null ? null : toDbPaise(e.eligibleRoomRentPaise)}, ${e.consentSignedOn}::date)`;
}

// ---- The payer on the case (opening, following a payer change, cancelling), used by the payer-change hook
export function insertCase(tx, { admissionId, patientId, priceListId }) {
  return tx.$executeRaw`INSERT INTO ins_case (admission_id, patient_id, price_list_id) VALUES (${admissionId}::uuid, ${patientId}::uuid, ${priceListId}::uuid)`;
}
export function setCasePayer(tx, { id, priceListId }) {
  return tx.$executeRaw`UPDATE ins_case SET price_list_id = ${priceListId}::uuid, version = version + 1 WHERE id = ${id}::uuid`;
}

// ---- Lists
/**
 * Every open case (not closed, not cancelled) with what the list rows need, computed by the database in one pass: the running bill, whether the live final bill is current,
 * the credit, the outstanding amount. `text` matches the patient's name (words), UHID or IP number; `payerId` filters. Longest waited first.
 */
export async function openCaseRows(db, { text, payerId }) {
  const match = text === undefined ? Prisma.empty : Prisma.sql`AND (a.admission_no = upper(${text}) OR p.uhid = upper(${text}) OR p.full_name ILIKE ${likeOf(text)})`;
  const payer = payerId === undefined ? Prisma.empty : Prisma.sql`AND c.price_list_id = ${payerId}::uuid`;
  const rows = await db.$queryRaw`
    SELECT ${HEAD_SELECT},
           admission_net_charges_paise(c.admission_id)::text AS running,
           (SELECT ip_bill_is_current(b.id) FROM ip_bill b WHERE b.admission_id = c.admission_id AND b.kind = 'FINAL' AND b.status = 'LIVE') AS "finalCurrent",
           ins_case_credit_paise(c.id)::text AS credit,
           ins_case_outstanding_paise(c.id)::text AS outstanding,
           EXISTS (SELECT 1 FROM ins_case_eligibility e WHERE e.case_id = c.id) AS "eligibilityDone",
           coalesce((SELECT r.claim_upload_days FROM ins_payer_rule r WHERE r.price_list_id = c.price_list_id ORDER BY r.created_at DESC, r.id DESC LIMIT 1), 0) AS "uploadDays"
      ${HEAD_FROM}
     WHERE c.status NOT IN ('CLOSED', 'CANCELLED') ${match} ${payer}
     ORDER BY c.status_since, c.id`;
  return rows;
}

/** Cases with an approved credit still outstanding on an ended stay, for the ageing report: { caseId, ipNo, patientName, payerId, payerName, creditPaise, outstandingPaise, gatePassAt }. */
export async function outstandingClaimRows(db) {
  const rows = await db.$queryRaw`
    SELECT c.id::text AS "caseId", a.admission_no AS "ipNo", p.full_name AS "patientName", pl.id::text AS "payerId", pl.name AS "payerName",
           ins_case_credit_paise(c.id)::text AS credit, ins_case_outstanding_paise(c.id)::text AS outstanding, coalesce(gp.issued_at, ae.ended_at) AS "gatePassAt"
      FROM ins_case c JOIN admission a ON a.id = c.admission_id JOIN patient p ON p.id = c.patient_id JOIN price_list pl ON pl.id = c.price_list_id
      JOIN admission_end ae ON ae.admission_id = a.id LEFT JOIN ip_gate_pass gp ON gp.admission_id = a.id AND gp.status = 'USED'
     WHERE c.status IN ('FINAL_APPROVED', 'CLAIM_SUBMITTED') AND ins_case_outstanding_paise(c.id) > 0
     ORDER BY coalesce(gp.issued_at, ae.ended_at), c.id`;
  return rows;
}

/** Deductions recorded in the month (hospital dates, Asia/Kolkata), grouped by reason and payer. */
export function deductionRows(db, { monthStart, monthEnd }) {
  return db.$queryRaw`
    SELECT e.deduction_reason AS reason, r.label, pl.id::text AS "priceListId", pl.name AS "payerName", count(*)::int AS count, sum(e.amount_paise)::text AS amount
      FROM ins_case_event e JOIN ins_case c ON c.id = e.case_id JOIN price_list pl ON pl.id = c.price_list_id JOIN ins_deduction_reason r ON r.code = e.deduction_reason
     WHERE e.kind = 'DEDUCTION' AND hospital_date(e.occurred_at) >= ${monthStart}::date AND hospital_date(e.occurred_at) <= ${monthEnd}::date
     GROUP BY e.deduction_reason, r.label, pl.id, pl.name ORDER BY pl.name, r.label`;
}

export function deductionReasons(db) {
  return db.$queryRaw`SELECT code, label FROM ins_deduction_reason ORDER BY CASE code WHEN 'OTHER' THEN 1 ELSE 0 END, label`;
}

/** The panel payers of the three insurance types (active ones), with the history of their claim upload days. */
export async function payerRulesRows(db) {
  const lists = await db.$queryRaw`SELECT id::text AS id, name, payer_type::text AS "payerType" FROM price_list WHERE payer_type::text IN ('INSURER', 'TPA', 'GOVT_SCHEME') AND active ORDER BY name`;
  const history = await db.$queryRaw`
    SELECT r.price_list_id::text AS "priceListId", r.claim_upload_days AS days, r.created_at AS "setAt", r.note,
           his_user_staff_id(r.created_by_id)::text AS "staffId", coalesce(his_user_staff_name(r.created_by_id), u.display_name) AS "staffName"
      FROM ins_payer_rule r JOIN app_user u ON u.id = r.created_by_id ORDER BY r.created_at DESC, r.id DESC`;
  return { lists, history };
}

export async function activeInsurerList(db, id) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, name, payer_type::text AS "payerType" FROM price_list WHERE id = ${id}::uuid AND active AND payer_type::text IN ('INSURER', 'TPA', 'GOVT_SCHEME')`;
  return r ?? null;
}

export function insertPayerRule(tx, { priceListId, days, note }) {
  return tx.$executeRaw`INSERT INTO ins_payer_rule (price_list_id, claim_upload_days, note) VALUES (${priceListId}::uuid, ${days}, ${note})`;
}

// ---- The pre-authorisation form
/** The estimate total of the admission (the latest), or null. */
export async function latestEstimateTotal(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT total_paise::text AS total FROM admission_estimate WHERE admission_id = ${admissionId}::uuid ORDER BY created_at DESC, id DESC LIMIT 1`;
  return r ? fromDbPaise(r.total) : null;
}

export async function consultantOf(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT s.id::text AS "staffId", s.full_name AS "fullName" FROM admission a JOIN staff s ON s.id = a.consultant_staff_id WHERE a.id = ${admissionId}::uuid`;
  return r ?? null;
}

export async function staffOfUser(db, userId) {
  const [r] = await db.$queryRaw`SELECT his_user_staff_id(${userId}::uuid)::text AS "staffId", coalesce(his_user_staff_name(${userId}::uuid), u.display_name) AS "fullName" FROM app_user u WHERE u.id = ${userId}::uuid`;
  return r ?? null;
}

/** The release of an INSURER the superintendent approved for this stay (the medico-legal link), or null: { id, status, documents } (the documents it approved for this stay). */
export async function medicoLegalReleaseOf(db, { releaseId, patientId, admissionId }) {
  const [r] = await db.$queryRaw`
    SELECT l.id::text AS id, l.status,
           coalesce((SELECT i.documents FROM record_release_item i WHERE i.release_id = l.id AND i.admission_id = ${admissionId}::uuid LIMIT 1), ARRAY[]::text[]) AS documents
      FROM record_release l
     WHERE l.id = ${releaseId}::uuid AND l.origin = 'RECORDS' AND l.requester_kind = 'INSURER' AND l.status IN ('APPROVED', 'RELEASED') AND l.patient_id = ANY (patient_family_ids(${patientId}::uuid))
       AND EXISTS (SELECT 1 FROM record_release_item i WHERE i.release_id = l.id AND i.admission_id = ${admissionId}::uuid)`;
  return r ?? null;
}

/** The approved releases for the insurer that name this stay, newest first: [{ id, status, documents }] (the server picks one when the step names none). */
export function approvedInsurerReleases(db, { patientId, admissionId }) {
  return db.$queryRaw`
    SELECT l.id::text AS id, l.status, i.documents
      FROM record_release l JOIN record_release_item i ON i.release_id = l.id AND i.admission_id = ${admissionId}::uuid
     WHERE l.origin = 'RECORDS' AND l.requester_kind = 'INSURER' AND l.status IN ('APPROVED', 'RELEASED') AND l.patient_id = ANY (patient_family_ids(${patientId}::uuid))
     ORDER BY l.created_at DESC, l.id`;
}

/** An ICD-10 code of the master (active), or false. */
export async function icd10Exists(db, code) {
  const [r] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM icd10_code WHERE code = ${code} AND active) AS yes`;
  return r.yes === true;
}
