// OPD visits (spec slice 3, decisions S2-S6, S11): starting one, opening it,
// a patient's recent visits, cancelling one before payment (REGISTERED, or
// WAITING with no receipt: a panel, free or unpriced visit gets its token at
// once), and the lists the new-visit form needs.
//
// Starting a visit is one transaction: the Idempotency-Key, then the lock
// opd.visit:<patient id> (two counters starting the same patient's visit run
// one at a time, so "already has a visit with this doctor today" is exact;
// the partial unique index encounter_one_per_doctor_day is the backstop),
// then the checks, the price (billing's priceFee, on the hospital date), the
// visit, its token when it gets one at once (the counter last: its row lock
// lasts to commit), and its charge or charge exception (billing's postFee).
// Front office never sends or sees a price.
//
// Dates: the service date is the app clock's hospital date (Asia/Kolkata), so
// a visit at 00:30 IST belongs to that day.
import { addDays, visitDayState } from "@his/shared/dates";
import { VISIT_HISTORY_DAYS } from "@his/shared/contracts/opd";
import { PROBLEM } from "@his/shared/problems";
import { latestReceiptOfVisit, postFee, priceFee, reverseCharge } from "#modules/billing/index.js";
import { loadDoctorFacts } from "#modules/hr/index.js";
import { assertNotDeceased, mergedPatientProblem } from "#modules/patients/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { issueRandomNumber, nextInSeries } from "#platform/numbering/index.js";
import { loadVisitView, tokenOf } from "../../internal/visit-view.js";
import { lockReferralForVisit, markReferralVisited } from "../referrals/referrals.service.js";
import { decodeLeftOpenCursor, encodeLeftOpenCursor, initialStatus, visitDoctorProblem } from "./visits.policy.js";
import * as repo from "./visits.repo.js";

/** The Idempotency-Key scope of POST /opd/patients/:patientId/visits. */
export const CREATE_VISIT_SCOPE = "opd.visit_create";
/** CSPRNG digits in a visit number; a Verhoeff check digit makes 10. */
export const VISIT_NO_DIGITS = 9;
/** The most visits GET /opd/patients/:patientId/visits lists. */
export const MAX_PATIENT_VISITS = 200;
export const OPD_LOCK_TIMEOUT = "3s";

/**
 * 409 for an emergency case or an inpatient admission's encounter on a screen or step that is OPD-only (a token, the day's end, a
 * cancel, calling in): the emergency and admission screens do those. (Named for its first caller; it refuses IPD too, slice 16.)
 */
export function refuseEmergency(v) {
  if (v.encounterType === "EMERGENCY" || v.encounterType === "IPD") {
    const what = v.encounterType === "IPD" ? "This is an inpatient admission: use the admission screens" : "This is an emergency case: use the emergency screens";
    throw new HttpProblem(409, PROBLEM.INVALID_STATE, what, { status: v.status });
  }
}

/** An inpatient admission's orders and allergy review are the inpatient chart's (slice 19): the OPD endpoints refuse an IPD encounter. */
export function refuseInpatient(v) {
  if (v.encounterType === "IPD") {
    throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This is an inpatient admission: use the inpatient chart", { status: v.status });
  }
}

/** The token counter of a doctor: one series per doctor, one period per hospital date. */
export const tokenSeries = (doctorStaffId) => `opd.token.${doctorStaffId.toLowerCase()}`;

/** The next token of the doctor on the date (inside the caller's transaction, after every other lock). */
export const nextToken = (tx, doctorStaffId, serviceDate) => nextInSeries(tx, { series: tokenSeries(doctorStaffId), period: serviceDate });

/** Bounds every lock wait of the request at OPD_LOCK_TIMEOUT (a longer wait is 503 try_again). Call first inside withTx. */
export const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${OPD_LOCK_TIMEOUT}, true)`;

/** GET /opd/departments. */
export async function listDepartments(prisma) {
  return { departments: await repo.departmentsWithConsultations(prisma) };
}

/** GET /opd/departments/:id/options: eligible doctors of the department, its consultations, the active panels. No prices. */
export async function departmentOptions(prisma, departmentId, now) {
  const department = await repo.activeDepartment(prisma, departmentId);
  if (!department) throw problems.notFound();
  const [facts, services, panels] = await Promise.all([
    loadDoctorFacts(prisma, { departmentId, now }),
    repo.consultations(prisma, departmentId),
    repo.activePanels(prisma),
  ]);
  const doctors = facts.filter((f) => visitDoctorProblem(f, departmentId, now) === null).map((f) => ({ staffId: f.staffId, fullName: f.fullName }));
  return { doctors, services, panels };
}

/** GET /opd/patients/:patientId/visits: { visits, lastVisits }; opening it is logged as opening the patient. */
export async function patientVisits({ prisma, ctx, patientId, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const patient = await repo.patientStatus(tx, patientId);
    if (!patient) throw problems.notFound();
    const rows = await repo.visitsOfPatient(tx, { patientId, since: addDays(today, -VISIT_HISTORY_DAYS), limit: MAX_PATIENT_VISITS });
    const last = await repo.lastVisitPerDepartment(tx, patientId);
    await recordAccess(tx, "patient", patient.id);
    return {
      visits: rows.map((r) => ({
        id: r.id,
        visitNo: r.visitNo,
        status: r.status,
        serviceDate: r.serviceDate,
        dayState: visitDayState(r, today),
        visitType: r.visitType,
        department: { id: r.departmentId, name: r.departmentName },
        doctor: { staffId: r.doctorStaffId, fullName: r.doctorName },
        service: { id: r.serviceId, name: r.serviceName },
        token: tokenOf(r),
        fromUhid: r.patientId === patientId ? null : r.uhid, // a visit made on a record merged with this one
      })),
      lastVisits: last
        .map((l) => ({ department: { id: l.departmentId, name: l.departmentName }, serviceDate: l.serviceDate, visitId: l.visitId }))
        .sort((a, b) => a.department.name.localeCompare(b.department.name)),
    };
  });
}

/** The checks of a new visit, inside its transaction: the price list it is on, or a 404 / 409 / 422. */
async function checkNewVisit(tx, { patientId, body, now, today }) {
  const patient = await repo.patientStatus(tx, patientId);
  if (!patient) throw problems.notFound();
  if (patient.status !== "ACTIVE") throw await mergedPatientProblem(tx, patientId);
  await assertNotDeceased(tx, patientId); // slice 25 (E10): a deceased patient has no new visit
  if (!(await repo.activeDepartment(tx, body.departmentId))) {
    throw problems.validation([{ field: "departmentId", message: "Choose a department that takes OPD visits" }]);
  }
  const services = await repo.consultations(tx, body.departmentId);
  if (!services.some((s) => s.id === body.serviceId)) {
    throw problems.validation([{ field: "serviceId", message: "Choose one of this department's consultations" }]);
  }
  let priceListId;
  if (body.payer.kind === "PANEL") {
    const panels = await repo.activePanels(tx);
    if (!panels.some((p) => p.id === body.payer.priceListId)) {
      throw problems.validation([{ field: "payer.priceListId", message: "Choose an active panel" }]);
    }
    priceListId = body.payer.priceListId;
  } else {
    priceListId = await repo.cashListId(tx);
  }
  const [facts] = await loadDoctorFacts(tx, { staffIds: [body.doctorStaffId], now });
  if (!facts) throw problems.validation([{ field: "doctorStaffId", message: "Choose a doctor of this department" }]);
  const reason = visitDoctorProblem(facts, body.departmentId, now);
  if (reason !== null) {
    throw new HttpProblem(409, PROBLEM.DOCTOR_NOT_ELIGIBLE, "This doctor cannot take OPD visits in this department now", { reason });
  }
  const existing = await repo.openVisitOf(tx, { patientId, doctorStaffId: body.doctorStaffId, serviceDate: today });
  if (existing) {
    throw new HttpProblem(409, PROBLEM.VISIT_EXISTS, "This patient already has a visit with this doctor today: open it", { visitId: existing });
  }
  return priceListId;
}

/**
 * The creation of a visit inside the caller's transaction, shared by POST /opd/patients/:patientId/visits and an appointment's
 * check-in (slice 18): the lock opd.visit:<patient id> (a counter starting the same patient's visit runs one at a time, so "already has
 * a visit with this doctor today" is exact; it may already be held by the caller, which is harmless), the checks, the referral lock,
 * the price, the visit number, the token when it gets one at once (the counter last), the visit, the referral marked visited and the
 * fee charge. `body` is { departmentId, doctorStaffId, serviceId, visitType, payer, referralId? }. Returns { id, visitNo, status }.
 * The caller has set the lock timeout and, for a creating request, claimed the Idempotency-Key.
 */
export async function createVisitIn(tx, { patientId, body, now, today }) {
  await lockByName(tx, `opd.visit:${patientId}`);
  const priceListId = await checkNewVisit(tx, { patientId, body, now, today });
  // A visit made from a referral (slice 7): the referral is locked here, before the token counter, and becomes VISITED below.
  const referral = body.referralId ? await lockReferralForVisit(tx, { referralId: body.referralId, patientId, departmentId: body.departmentId }) : null;
  const fee = await priceFee(tx, { priceListId, on: today, serviceId: body.serviceId, doctorStaffId: body.doctorStaffId });
  const status = initialStatus(body.payer.kind, fee);
  const visitNo = await issueRandomNumber({ digits: VISIT_NO_DIGITS, isTaken: (v) => repo.visitNoTaken(tx, v) });
  const tokenNo = status === "WAITING" ? await nextToken(tx, body.doctorStaffId, today) : null;
  const id = await repo.insertVisit(tx, {
    visitNo,
    status,
    patientId,
    departmentId: body.departmentId,
    doctorStaffId: body.doctorStaffId,
    serviceId: body.serviceId,
    visitType: body.visitType,
    payerKind: body.payer.kind,
    priceListId,
    panelReference: body.payer.kind === "PANEL" ? body.payer.reference : null,
    serviceDate: today,
    tokenNo,
    referralId: referral?.id ?? null,
  });
  if (referral) await markReferralVisited(tx, { referral, encounterId: id });
  await postFee(tx, { fee, encounterId: id, patientId, sourceType: "OPD_CONSULTATION", sourceId: id });
  return { id, visitNo, status };
}

/**
 * POST /opd/patients/:patientId/visits: { replayed, status, visit }. A
 * replay answers the visit as it is now (and logs it as opened).
 */
export async function createVisit({ prisma, ctx, idem, patientId, body, now, today, withAmount }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const { id } = await createVisitIn(tx, { patientId, body, now, today });
      return { status: 201, resourceId: id };
    });
    if (out.replayed) await recordAccess(tx, "encounter", out.resourceId);
    return { replayed: out.replayed, status: out.status, visit: await loadVisitView(tx, out.resourceId, { today, withAmount }) };
  });
}

/**
 * For emergency (slice 14), inside its transaction: writes the encounter of a new emergency case (type EMERGENCY, WAITING, no
 * doctor and no token until a doctor takes it; visit type NEW, the visit number as for an OPD visit) and returns { id, visitNo }.
 * The caller writes the case and the consultation charge in the same transaction (the database checks both at commit).
 */
export async function createEmergencyEncounter(tx, { patientId, departmentId, serviceId, payerKind, priceListId, panelReference, serviceDate }) {
  const visitNo = await issueRandomNumber({ digits: VISIT_NO_DIGITS, isTaken: (v) => repo.visitNoTaken(tx, v) });
  const id = await repo.insertVisit(tx, {
    type: "EMERGENCY",
    visitNo,
    status: "WAITING",
    patientId,
    departmentId,
    doctorStaffId: null,
    serviceId,
    visitType: "NEW",
    payerKind,
    priceListId,
    panelReference,
    serviceDate,
    tokenNo: null,
  });
  return { id, visitNo };
}

/** GET /opd/visits/:id: the visit, logged as opened; 404 when there is none. */
export async function getVisit({ prisma, ctx, id, today, withAmount }) {
  return withTx(prisma, ctx, async (tx) => {
    const visit = await loadVisitView(tx, id, { today, withAmount });
    if (!visit) throw problems.notFound();
    await recordAccess(tx, "encounter", visit.id);
    return visit;
  });
}

/** The states a visit may be cancelled from: before the doctor calls the patient in. */
const CANCELLABLE = new Set(["REGISTERED", "WAITING"]);

/**
 * POST /opd/visits/:id/cancel: a visit not yet called in (REGISTERED, or
 * WAITING), and only while no receipt exists: a paid visit needs a refund
 * (slice 6). 409 invalid_state { status } once called in, finished or
 * cancelled; 409 already_paid { receiptId } when its fee is paid. A WAITING
 * visit keeps its token (the numbers of the doctor's day stay gap-free). The visit's fee charge is reversed with it.
 */
export async function cancelVisit({ prisma, ctx, id, body, today, withAmount }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const v = await repo.lockVisit(tx, id);
    if (!v) throw problems.notFound();
    refuseEmergency(v);
    if (!CANCELLABLE.has(v.status)) {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "Only a visit the doctor has not called in can be cancelled", { status: v.status });
    }
    const receiptId = await latestReceiptOfVisit(tx, v.id);
    if (receiptId) throw new HttpProblem(409, PROBLEM.ALREADY_PAID, "This visit's fee is paid: cancelling it needs a refund", { receiptId });
    if (v.version !== body.version) throw problems.conflict();
    const changed = await repo.moveVisit(tx, { id: v.id, version: v.version, status: "CANCELLED", cancelReason: body.reason });
    if (changed !== 1) throw new Error("cancelVisit: the locked visit did not change");
    // The fee charge is reversed in the same transaction (slice 10a, M7): a cancelled visit owes and is owed nothing.
    await reverseCharge(tx, { sourceType: "OPD_CONSULTATION", sourceId: v.id });
    return loadVisitView(tx, v.id, { today, withAmount });
  });
}

/** The states a visit may be closed as not seen from (its day has ended without the doctor calling the patient in). */
const NOT_SEEN_FROM = new Set(["REGISTERED", "WAITING"]);
/** The most visits one page of GET /opd/visits/left-open lists. */
export const LEFT_OPEN_PAGE = 50;

/**
 * POST /opd/visits/:id/not-seen (slice 9, C2/C3): front office closes an
 * earlier day's REGISTERED or WAITING visit. 409 invalid_state { status } for
 * a visit of today (its day has not ended) or in any other status; 409
 * conflict for a stale version. The visit keeps its token. An unpaid fee
 * charge is reversed in the same transaction; a paid fee keeps its receipt
 * (the refund is slice 10).
 */
export async function closeNotSeen({ prisma, ctx, id, body, today, withAmount }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const v = await repo.lockVisit(tx, id);
    if (!v) throw problems.notFound();
    refuseEmergency(v);
    if (!NOT_SEEN_FROM.has(v.status)) {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "Only a visit that was never called in can be closed as not seen", { status: v.status });
    }
    if (v.serviceDate >= today) {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "A visit can be closed as not seen only after its day has ended", { status: v.status });
    }
    if (v.version !== body.version) throw problems.conflict();
    const paid = (await latestReceiptOfVisit(tx, v.id)) !== null;
    const changed = await repo.moveVisit(tx, { id: v.id, version: v.version, status: "NOT_SEEN", notSeenReason: body.reason, notSeenById: ctx.userId });
    if (changed !== 1) throw new Error("closeNotSeen: the locked visit did not change");
    if (!paid) await reverseCharge(tx, { sourceType: "OPD_CONSULTATION", sourceId: v.id });
    return loadVisitView(tx, v.id, { today, withAmount });
  });
}

/**
 * GET /opd/visits/left-open?cursor=: { visits, nextCursor }, oldest day first,
 * LEFT_OPEN_PAGE a page. A work list: no per-row access log. A cursor this
 * server did not make is 422.
 */
export async function listLeftOpen(prisma, { today, cursor }) {
  let after = null;
  if (cursor !== undefined && cursor !== null) {
    after = decodeLeftOpenCursor(cursor);
    if (!after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
  const rows = await repo.leftOpenVisits(prisma, { today, after, limit: LEFT_OPEN_PAGE + 1 });
  const shown = rows.slice(0, LEFT_OPEN_PAGE);
  const last = shown.at(-1);
  return {
    visits: shown.map((r) => ({
      id: r.id,
      version: r.version,
      serviceDate: r.serviceDate,
      status: r.status,
      tokenNo: r.tokenNo,
      patient: { id: r.patientId, fullName: r.patientName, uhid: r.uhid },
      doctor: { fullName: r.doctorName },
      department: { name: r.departmentName },
      feePaid: r.feePaid === true,
      dayState: "LEFT_OPEN",
    })),
    nextCursor: rows.length > LEFT_OPEN_PAGE ? encodeLeftOpenCursor(last.serviceDate, last.createdText, last.id) : null,
  };
}

/** For the queue feature (a feature calls another's service, never its repository). */
export const lockVisit = (tx, id, opts) => repo.lockVisit(tx, id, opts);
export const moveVisit = (tx, change) => repo.moveVisit(tx, change);
