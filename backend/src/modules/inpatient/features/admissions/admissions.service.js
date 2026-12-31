// Admissions (spec AD3 to AD9): start from a waiting request, estimate, general consent, hold a bed, allot, undo, band, cancel and the
// ward's receive with the initial assessment. Every write runs in one transaction that locks in a fixed order (request, admission,
// bed, reservation, then the admission number's counter) so two desks never deadlock, and answers { admission: AdmissionDetail }.
// The HIS23 guards are the backstop for every rule checked here first.
import { financialYearLabel, hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { dayOfStay, estimateLineTotalPaise } from "@his/shared/inpatient-rules";
import { MEASURE_SCALE, fromScaled, rangesForAge, temperatureCTenthsOf, vitalFlags } from "@his/shared/vitals";
import { resolvePrices } from "#modules/billing/index.js";
import { mergedPatientProblem } from "#modules/patients/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { issueRandomNumber, nextInSeries } from "#platform/numbering/index.js";
import { bedRef, canSeeMoney, iso, lockTimeout, narrowsToDepartment, patientView, person, scopeOf } from "../../internal/common.js";
import { decodeCursor, encodeCursor } from "../../internal/cursor.js";
import { depositStateOf } from "../../internal/deposit-state.js";
import { departmentOfStaff, loadAdmissionDetail, toReservation, visibleRow } from "../../internal/views.js";
import { expireIfDue, isExpired, lockAdmission, lockBed, lockLiveReservation, moveAdmission, moveBed, moveEncounter, moveRequest, releaseReservation, sameVersion } from "../../internal/write.js";
import { CARE } from "../../internal/ward-care.js";
import { dietSummaries } from "../../internal/diet-summary.js";
import { emptyFlags, wardFlags } from "../nursing/flags.js";
import * as repo from "./admissions.repo.js";

export const START_SCOPE = "inpatient.admission_start";
export const ESTIMATE_SCOPE = "inpatient.admission_estimate";
export const CONSENT_SCOPE = "inpatient.admission_consent";
export const RESERVE_SCOPE = "inpatient.bed_reserve";
export const ALLOT_SCOPE = "inpatient.bed_allot";
export const WRISTBAND_SCOPE = "inpatient.wristband_print";
export const RECEIVE_SCOPE = "inpatient.admission_receive";
export const ADMISSION_NO_SERIES = "inpatient.admission";
export const SEARCH_PAGE = 30;

const conflict = (code, title, extra) => new HttpProblem(409, code, title, extra);
const unprocessable = (code, title) => new HttpProblem(422, code, title);
/** IP-<financial year>-<number, at least six digits>. */
export const admissionNumber = (label, n) => `IP-${label}-${String(n).padStart(6, "0")}`;

const MANAGE = "inpatient.admission.manage";
const WARD = "inpatient.ward.care";

/** The admission row the caller may use under `code`, or a 404. */
async function rowOr404(db, id, caller, code) {
  const r = await visibleRow(db, id, caller, code);
  if (!r) throw problems.notFound();
  return r;
}

async function detailOf(db, id, { now, today, caller }) {
  const d = await loadAdmissionDetail(db, id, { now, today, caller });
  if (!d) throw problems.notFound();
  return d;
}

/** A write by `code` holder: the 404 check, the lock, the version, and the status the move needs. */
async function lockedFor(tx, id, { caller, code, version = null, statuses }) {
  await rowOr404(tx, id, caller, code);
  const locked = await lockAdmission(tx, id);
  if (!locked) throw problems.notFound();
  if (version !== null) sameVersion(locked, version);
  if (!statuses.includes(locked.status)) throw conflict(PROBLEM.ADMISSION_STATE_CHANGED, "The admission changed: reload it", { status: locked.status });
  return locked;
}

// ---- Start
export async function startAdmission({ prisma, ctx, idem, body, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const rq = await repo.lockRequest(tx, body.admissionRequestId);
      if (!rq) throw problems.notFound();
      if (rq.status !== "REQUESTED") throw conflict(PROBLEM.ADMISSION_NOT_STARTABLE, "This request is not waiting for an admission", { status: rq.status });
      const patient = await repo.patientStatus(tx, rq.patientId);
      if (patient.status !== "ACTIVE") throw await mergedPatientProblem(tx, rq.patientId);
      await lockByName(tx, `inpatient.patient:${rq.patientId}`);
      const liveId = await repo.liveAdmissionIdOfPatient(tx, rq.patientId);
      if (liveId) throw conflict(PROBLEM.ADMISSION_LIVE_EXISTS, "This patient already has an admission in progress", { admissionId: liveId });

      const departmentId = body.departmentId ?? rq.departmentId;
      const consultantStaffId = body.consultantStaffId ?? rq.consultantId;
      if (!(await repo.activeDepartment(tx, departmentId))) throw problems.validation([{ field: "departmentId", message: "Choose an active department" }]);
      if (!(await repo.consultantServing(tx, consultantStaffId, departmentId))) {
        throw problems.validation([{ field: "consultantStaffId", message: "Choose a serving doctor of this department" }]);
      }
      let payerKind = rq.payerKind;
      let priceListId = rq.priceListId;
      let panelReference = rq.panelReference;
      if (body.payer) {
        payerKind = body.payer.kind;
        if (body.payer.kind === "PANEL") {
          if (!(await repo.activePanel(tx, body.payer.priceListId))) throw problems.validation([{ field: "payer.priceListId", message: "Choose an active panel" }]);
          priceListId = body.payer.priceListId;
          panelReference = body.payer.reference;
        } else {
          priceListId = await repo.cashListId(tx);
          panelReference = null;
        }
      }
      const serviceId = await repo.consultationServiceFor(tx, departmentId);
      if (serviceId === null) throw conflict(PROBLEM.INVALID_STATE, "No consultation service is set up: ask billing to add one");

      const visitNo = await issueRandomNumber({ digits: 9, isTaken: (v) => repo.visitNoTaken(tx, v) });
      const encounterId = await repo.insertEncounter(tx, { visitNo, patientId: rq.patientId, departmentId, consultantStaffId, serviceId, payerKind, priceListId, panelReference, serviceDate: today });
      // The admission number's counter goes last: its row stays locked until commit.
      const label = financialYearLabel(today);
      const n = await nextInSeries(tx, { series: ADMISSION_NO_SERIES, period: label });
      const id = await repo.insertAdmission(tx, {
        admissionNo: admissionNumber(label, n),
        requestId: rq.id,
        patientId: rq.patientId,
        encounterId,
        departmentId,
        consultantStaffId,
        priceListId,
        payerKind,
        panelReference,
        isEmergency: rq.sourceType === "EMERGENCY",
        wardType: rq.wardType,
        urgency: rq.urgency,
      });
      return { status: 201, resourceId: id };
    });
    if (out.replayed) await recordAccess(tx, "admission", out.resourceId);
    return { replayed: out.replayed, status: out.status, admission: await detailOf(tx, out.resourceId, { now, today, caller }) };
  });
}

export async function getAdmission({ prisma, ctx, id, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const admission = await detailOf(tx, id, { now, today, caller });
    await recordAccess(tx, "admission", id);
    return { admission };
  });
}

// ---- Search
export async function searchAdmissions({ prisma, caller, body, now, today }) {
  const cursor = body.cursor ? decodeCursor(body.cursor) : null;
  if (body.cursor && !cursor) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  const scope = scopeOf(caller, "inpatient.admission.read");
  if (!scope) throw problems.forbidden();
  const departmentOnly = scope.all && narrowsToDepartment(caller) ? await departmentOfStaff(prisma, caller.staffId) : null;
  // A doctor who is also an ICU doctor holds the permission hospital-wide (own department) AND for units: the list is the department's OR the units'.
  const narrowed = scope.all && narrowsToDepartment(caller);
  const alsoUnits = narrowed && scope.units.size > 0 ? [...scope.units] : null;
  if (narrowed && departmentOnly === null && alsoUnits === null) return { entries: [], nextCursor: null };
  const rows = await repo.searchRows(prisma, {
    statuses: body.statuses,
    unitId: body.unitId,
    departmentId: body.departmentId,
    text: body.text,
    cursor,
    units: !scope.all || (narrowed && departmentOnly === null) ? [...scope.units] : null, // no department on the staff record: the units alone
    departmentOnly,
    alsoUnits,
    limit: SEARCH_PAGE + 1,
  });
  const page = rows.slice(0, SEARCH_PAGE);
  const money = canSeeMoney(caller);
  // The early-warning flags of the page (slice 19, W6, W9), one batch, for those who may open a chart; others get the empty flags.
  const flags = caller.perms?.has(CARE.CHART) ? await wardFlags(prisma, page, { now, date: today }) : null;
  const diets = await dietSummaries(prisma, page.filter((r) => r.status === "IN_WARD").map((r) => r.id), now); // slice 21
  const built = await Promise.all(
    page.map(async (r) => ({
      id: r.id,
      admissionNo: r.admissionNo,
      status: r.status,
      patient: patientView(r, today),
      department: { id: r.departmentId, name: r.departmentName },
      consultant: person(r.consultantStaffId, r.consultantName),
      bed: bedRef(r, "bed"),
      isEmergency: r.isEmergency,
      payerKind: r.payerKind,
      startedAt: iso(r.startedAt),
      dayOfStay: r.bedId === null || r.status === "CANCELLED" ? null : dayOfStay(r.stayStartedAt, now),
      depositStatus: money && r.status !== "CANCELLED" ? ((await depositStateOf(prisma, r))?.status ?? null) : null,
      transferStatus: r.transferStatus,
      ...(flags?.get(r.id) ?? emptyFlags()),
      diet: diets.get(r.id) ?? null,
    })),
  );
  // Within the page (the cursor orders pages by start time, so the order across pages cannot change): needs review first, then Not seen today.
  const entries = flags ? built.map((e, i) => ({ e, i })).sort((a, b) => Number(b.e.needsReview) - Number(a.e.needsReview) || Number(b.e.notSeenToday) - Number(a.e.notSeenToday) || a.i - b.i).map((x) => x.e) : built;
  const last = page[page.length - 1];
  return { entries, nextCursor: rows.length > SEARCH_PAGE && last ? encodeCursor(last.cursorAt, last.id) : null };
}

// ---- Estimate (AD4.2)
export async function recordEstimate({ prisma, ctx, idem, id, body, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const locked = await lockedFor(tx, id, { caller, code: MANAGE, statuses: ["STARTED", "ALLOTTED", "IN_WARD"] });
      const [adm] = await tx.$queryRaw`SELECT price_list_id::text AS "priceListId" FROM admission WHERE id = ${locked.id}::uuid`;
      const room = await repo.bedClassService(tx, body.bedClass);
      if (!room) throw problems.validation([{ field: "bedClass", message: "This bed class is not in use" }]);
      const found = await repo.activeServices(tx, body.extras.map((x) => x.serviceId));
      body.extras.forEach((x, i) => {
        const s = found.get(x.serviceId);
        if (!s || s.category === "ACCOMMODATION") throw problems.validation([{ field: `extras.${i}.serviceId`, message: "Choose an active service (the room is added for you)" }]);
      });
      const asked = [{ serviceId: room.serviceId, quantity: body.expectedDays, kind: "ROOM" }, ...body.extras.map((x) => ({ serviceId: x.serviceId, quantity: x.quantity, kind: "EXTRA" }))];
      const prices = await resolvePrices(tx, { priceListId: adm.priceListId, on: today, items: asked.map((a) => ({ serviceId: a.serviceId })) });
      const lines = asked.map((a, i) => {
        const unit = prices[i].status === "PRICED" ? prices[i].amountPaise : null;
        return { ...a, unitPricePaise: unit, lineTotalPaise: estimateLineTotalPaise(a.quantity, unit) };
      });
      const totalPaise = lines.reduce((sum, l) => sum + (l.lineTotalPaise ?? 0), 0);
      const estimateId = await repo.insertEstimate(tx, {
        admissionId: locked.id,
        versionNo: await repo.nextEstimateNo(tx, locked.id),
        bedClass: body.bedClass,
        expectedDays: body.expectedDays,
        priceListId: adm.priceListId,
        totalPaise,
        lines,
      });
      return { status: 201, resourceId: estimateId };
    });
    return { replayed: out.replayed, status: out.status, admission: await detailOf(tx, id, { now, today, caller }) };
  });
}

// ---- Consent (AD4.3)
export async function recordConsent({ prisma, ctx, idem, id, body, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const locked = await lockedFor(tx, id, { caller, code: MANAGE, statuses: ["STARTED", "ALLOTTED", "IN_WARD"] });
      if (new Date(body.signedAt).getTime() > new Date(now).getTime()) throw problems.validation([{ field: "signedAt", message: "The consent cannot be signed in the future" }]);
      if (await repo.liveConsent(tx, locked.id)) throw conflict(PROBLEM.CONSENT_EXISTS, "A general consent is already recorded: void it first if it is wrong");
      const consentId = await repo.insertConsent(tx, { admissionId: locked.id, ...body });
      return { status: 201, resourceId: consentId };
    });
    return { replayed: out.replayed, status: out.status, admission: await detailOf(tx, id, { now, today, caller }) };
  });
}

export async function voidConsent({ prisma, ctx, id, consentId, body, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const locked = await lockedFor(tx, id, { caller, code: MANAGE, statuses: ["STARTED"] });
    const consent = await repo.lockConsent(tx, locked.id, consentId);
    if (!consent) throw problems.notFound();
    if (consent.voidedAt !== null) throw conflict(PROBLEM.CONFLICT, "This consent was already voided");
    await repo.voidConsent(tx, consentId, body.reason);
    return { admission: await detailOf(tx, id, { now, today, caller }) };
  });
}

// ---- Reserve and release (AD4.5)
export async function reserveBed({ prisma, ctx, idem, id, body, caller, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const locked = await lockedFor(tx, id, { caller, code: MANAGE, statuses: ["STARTED"] });
      if (await repo.liveReservationOf(tx, locked.id)) throw conflict(PROBLEM.BED_NOT_AVAILABLE, "This admission already holds a bed: release it first");
      const bed = await lockBed(tx, body.bedId);
      if (!bed || !bed.active) throw problems.notFound();
      await expireIfDue(tx, bed, await lockLiveReservation(tx, bed.id));
      if (bed.state !== "VACANT_CLEAN") throw conflict(PROBLEM.BED_NOT_AVAILABLE, "This bed is not vacant and clean", { state: bed.state });
      const reservationId = await repo.insertReservation(tx, { bedId: bed.id, admissionId: locked.id });
      await moveBed(tx, bed, "RESERVED", "RESERVE", { admissionId: locked.id });
      return { status: 201, resourceId: reservationId };
    });
    const row = await repo.reservationRow(tx, out.resourceId);
    return { replayed: out.replayed, status: out.status, reservation: toReservation({ ...row, admissionId: row.admissionId, transferId: row.transferId }, now) };
  });
}

export async function releaseHeldReservation({ prisma, ctx, reservationId, caller, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const first = await repo.reservationRow(tx, reservationId);
    if (!first) throw problems.notFound();
    if (first.admissionId === null) throw conflict(PROBLEM.RESERVATION_NOT_LIVE, "This is a transfer's hold: release it from the transfer");
    await lockedFor(tx, first.admissionId, { caller, code: MANAGE, statuses: ["STARTED"] }).catch((e) => {
      if (e instanceof HttpProblem && e.code === PROBLEM.ADMISSION_STATE_CHANGED) throw conflict(PROBLEM.RESERVATION_NOT_LIVE, "This reservation is no longer live");
      throw e;
    });
    const bed = await lockBed(tx, first.bedId);
    const live = await lockLiveReservation(tx, first.bedId);
    if (!live || live.id !== reservationId) throw conflict(PROBLEM.RESERVATION_NOT_LIVE, "This reservation is no longer live");
    const expired = isExpired(live);
    await releaseReservation(tx, live, expired ? "EXPIRED" : "RELEASED");
    await moveBed(tx, bed, "VACANT_CLEAN", expired ? "EXPIRE" : "RELEASE", { admissionId: first.admissionId });
    const row = await repo.reservationRow(tx, reservationId);
    return { reservation: toReservation(row, now) };
  });
}

// ---- Allot (AD4.4) and undo (AD4.6)
export async function allotBed({ prisma, ctx, idem, id, body, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const locked = await lockedFor(tx, id, { caller, code: MANAGE, version: body.version, statuses: ["STARTED"] });
      // A hold this admission has on ANOTHER bed: an expired one is let go here, a live one must be released first.
      const mine = await repo.liveReservationOf(tx, locked.id);
      // Both beds are locked together in id order, so two desks never deadlock.
      const lockedBeds = new Map();
      for (const bedId of [...new Set([body.bedId, mine?.bedId].filter(Boolean))].sort()) lockedBeds.set(bedId, await lockBed(tx, bedId));
      const bed = lockedBeds.get(body.bedId);
      if (!bed || !bed.active) throw problems.notFound();
      const hold = await lockLiveReservation(tx, bed.id);
      if (mine && mine.bedId !== bed.id) {
        const otherBed = lockedBeds.get(mine.bedId);
        const other = await lockLiveReservation(tx, mine.bedId);
        if (other && other.admissionId === locked.id) {
          if (!isExpired(other)) throw conflict(PROBLEM.BED_NOT_AVAILABLE, "This admission holds another bed: release it first");
          await releaseReservation(tx, other, "EXPIRED");
          await moveBed(tx, otherBed, "VACANT_CLEAN", "EXPIRE", { admissionId: locked.id });
        }
      }
      let own = null;
      if (bed.state === "RESERVED") {
        if (hold && hold.admissionId === locked.id) own = hold;
        else if (hold && hold.transferId === null && isExpired(hold)) await expireIfDue(tx, bed, hold);
        else throw conflict(PROBLEM.BED_NOT_AVAILABLE, "This bed is held for someone else", { state: bed.state });
      } else if (bed.state !== "VACANT_CLEAN") {
        throw conflict(PROBLEM.BED_NOT_AVAILABLE, "This bed is not vacant and clean", { state: bed.state });
      }
      if (bed.classCode !== locked.requestedWardType && !body.classDifferenceReason) {
        throw unprocessable(PROBLEM.BED_CLASS_REASON_REQUIRED, "This bed is of another class than was asked for: say why");
      }
      if (!(await repo.liveConsent(tx, locked.id))) throw conflict(PROBLEM.CONSENT_REQUIRED, "Record the general consent first");
      const [ok] = await tx.$queryRaw`SELECT inpatient_deposit_ok(${locked.id}::uuid, ${bed.bedClassId}::uuid) AS ok`;
      if (ok.ok !== true) throw conflict(PROBLEM.DEPOSIT_SHORT, "The minimum deposit is not paid: take it or ask for a waiver");
      const stayId = await repo.insertStay(tx, { admissionId: locked.id, bedId: bed.id, bedClassId: bed.bedClassId, classDifferenceReason: body.classDifferenceReason });
      if (own) await releaseReservation(tx, own, "ALLOTTED");
      await moveBed(tx, bed, "OCCUPIED", "ALLOT", { admissionId: locked.id });
      await moveAdmission(tx, locked, "ALLOTTED");
      await moveRequest(tx, locked.admissionRequestId, "ADMITTED");
      return { status: 200, resourceId: stayId };
    });
    return { replayed: out.replayed, status: out.status, admission: await detailOf(tx, id, { now, today, caller }) };
  });
}

/** Voids the open stay of a locked ALLOTTED admission and frees its bed (undo and cancel share it). */
async function voidAllotment(tx, locked, reason) {
  const stay = await repo.openStay(tx, locked.id);
  const bed = await lockBed(tx, stay.bedId);
  await repo.voidStay(tx, stay.id, reason);
  await moveBed(tx, bed, "VACANT_CLEAN", "STAY_VOIDED", { admissionId: locked.id, reason });
}

export async function undoAllotment({ prisma, ctx, id, body, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const locked = await lockedFor(tx, id, { caller, code: MANAGE, version: body.version, statuses: ["ALLOTTED"] });
    await voidAllotment(tx, locked, body.reason);
    await moveAdmission(tx, locked, "STARTED");
    await moveRequest(tx, locked.admissionRequestId, "REQUESTED");
    return { admission: await detailOf(tx, id, { now, today, caller }) };
  });
}

// ---- Cancel (AD4.7)
export async function cancelAdmission({ prisma, ctx, id, body, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const locked = await lockedFor(tx, id, { caller, code: MANAGE, version: body.version, statuses: ["STARTED", "ALLOTTED"] });
    const wasAllotted = locked.status === "ALLOTTED";
    if (wasAllotted) await voidAllotment(tx, locked, body.reason);
    else {
      const held = await repo.liveReservationOf(tx, locked.id);
      if (held) {
        const bed = await lockBed(tx, held.bedId);
        const reservation = await lockLiveReservation(tx, held.bedId);
        // Another desk may have let an expired hold go and given the bed to someone else since the read above.
        if (reservation && reservation.admissionId === locked.id) {
          await releaseReservation(tx, reservation, "CANCELLED");
          await moveBed(tx, bed, "VACANT_CLEAN", "RELEASE", { admissionId: locked.id });
        }
      }
    }
    await moveAdmission(tx, locked, "CANCELLED", { cancelReason: body.reason });
    if (wasAllotted) await moveRequest(tx, locked.admissionRequestId, "REQUESTED");
    await moveEncounter(tx, locked.encounterId, "CANCELLED", { cancelReason: body.reason });
    return { admission: await detailOf(tx, id, { now, today, caller }) };
  });
}

// ---- Wristband (AD7)
export async function printWristband({ prisma, ctx, idem, id, body, caller, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const code = caller.perms?.get(MANAGE) ? MANAGE : WARD;
    const locked = await lockedFor(tx, id, { caller, code, statuses: ["ALLOTTED", "IN_WARD"] });
    const out = await idempotent(tx, idem, async () => {
      const first = (await repo.printCount(tx, locked.id)) === 0;
      if (!first && !body.reason) throw unprocessable(PROBLEM.REPRINT_REASON_REQUIRED, "Say why the band is printed again");
      const p = await repo.insertPrint(tx, { admissionId: locked.id, kind: first ? "FIRST" : "REPRINT", reason: first ? null : body.reason });
      return { status: 201, resourceId: p.id, print: p };
    });
    const facts = await repo.patientFacts(tx, locked.patientId);
    const detail = await detailOf(tx, id, { now, today, caller });
    const [prints] = await tx.$queryRaw`
      SELECT w.id::text AS id, w.kind, w.printed_at AS "printedAt", w.reason, his_user_staff_id(w.created_by_id)::text AS "staffId", his_user_staff_name(w.created_by_id) AS "staffName"
        FROM wristband_print w WHERE w.id = ${out.resourceId}::uuid`;
    return {
      replayed: out.replayed,
      status: out.status,
      print: { id: prints.id, kind: prints.kind, printedAt: iso(prints.printedAt), printedBy: person(prints.staffId, prints.staffName), reason: prints.reason },
      band: {
        patientName: facts.fullName,
        uhid: facts.uhid,
        admissionNo: detail.admissionNo,
        ageText: detail.patient.ageText,
        sex: facts.sex,
        birthDate: facts.isUnknown || facts.birthDateEstimated ? null : facts.birthDate,
        admittedOn: detail.allottedAt ? hospitalDate(new Date(detail.allottedAt)) : today,
        hasAllergy: detail.hasAllergy,
        isUnknown: facts.isUnknown === true,
      },
    };
  });
}

// ---- Receive in the ward with the initial assessment (AD8)
export async function receivePatient({ prisma, ctx, idem, id, body, caller, now, today }) {
  const a = body.assessment;
  if (a.identityChecked !== true) throw unprocessable(PROBLEM.WRISTBAND_CHECK_REQUIRED, "Check the wristband against the patient before receiving");
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const locked = await lockedFor(tx, id, { caller, code: WARD, version: body.version, statuses: ["ALLOTTED"] });
      const facts = await repo.patientFacts(tx, locked.patientId);
      const ageYears = patientView({ ...facts, patientId: locked.patientId, patientName: facts.fullName }, today).ageYears;
      const ranges = (await repo.activeRanges(tx, today)).map((r) => ({
        measure: r.measure,
        ageMinYears: r.ageMinYears,
        ageMaxYears: r.ageMaxYears,
        low: fromScaled(Number(r.lowScaled), MEASURE_SCALE[r.measure]),
        high: fromScaled(Number(r.highScaled), MEASURE_SCALE[r.measure]),
      }));
      const temperatureC = a.temperature === null ? null : fromScaled(temperatureCTenthsOf(a.temperature), 10);
      const flags = vitalFlags({ systolic: a.systolic, diastolic: a.diastolic, pulse: a.pulse, temperatureC, spo2: a.spo2 }, rangesForAge(ranges, ageYears));
      const assessmentId = await repo.insertAssessment(tx, {
        admissionId: locked.id,
        temperatureTenths: a.temperature === null ? null : temperatureCTenthsOf(a.temperature),
        pulse: a.pulse,
        systolic: a.systolic,
        diastolic: a.diastolic,
        respiratoryRate: a.respiratoryRate,
        spo2: a.spo2,
        pain: a.pain,
        flags,
        consciousness: a.consciousness,
        mobility: a.mobility,
        fallRisk: a.fallRisk,
        pressureRisk: a.pressureRisk,
        diet: a.diet,
        dietNote: a.dietNote,
        belongings: a.belongings,
        identityChecked: true,
        allergiesReviewed: a.allergiesReviewed,
      });
      await moveEncounter(tx, locked.encounterId, "IN_CONSULTATION");
      await moveAdmission(tx, locked, "IN_WARD");
      return { status: 201, resourceId: assessmentId };
    });
    const row = await repo.assessmentRow(tx, out.resourceId);
    const flagsOut = row.flags ?? {};
    return {
      replayed: out.replayed,
      status: out.status,
      admission: await detailOf(tx, id, { now, today, caller }),
      assessment: {
        id: row.id,
        versionNo: row.versionNo,
        vitals: {
          temperatureC: row.temperatureTenths === null ? null : fromScaled(row.temperatureTenths, 10),
          pulse: row.pulse,
          systolic: row.systolic,
          diastolic: row.diastolic,
          respiratoryRate: row.respiratoryRate,
          spo2: row.spo2,
          pain: row.pain,
          flags: flagsOut,
        },
        consciousness: row.consciousness,
        mobility: row.mobility,
        fallRisk: row.fallRisk,
        pressureRisk: row.pressureRisk,
        diet: row.diet,
        dietNote: row.dietNote,
        belongings: row.belongings,
        identityChecked: row.identityChecked,
        allergiesReviewed: row.allergiesReviewed,
        recordedAt: iso(row.recordedAt),
        recordedBy: person(row.staffId, row.staffName),
      },
    };
  });
}

