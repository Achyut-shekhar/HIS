// Performing a study (spec R3, R5, Radiology 3): check in (the identity confirmed), contrast consent, start (the contrast check runs,
// API and database) and finish. The database stamps who and when; the version is checked on every step.
import { hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { contrastCheckFor, decimal, decodeOffset, iso, lockTimeout, pageOf, patientBrief } from "../../internal/radiology-common.js";
import { bookingRowById, bookingView, lockBooking } from "../../internal/study-rows.js";
import * as repo from "./studies.repo.js";

const CLOSED = new Set(["CANCELLED", "NO_SHOW"]);

/** POST /radiology/today/search { machineId?, cursor? }: { date, studies, nextCursor }. */
export async function searchToday({ prisma, machineId, cursor, now, today }) {
  const offset = decodeOffset(cursor);
  const from = startOfHospitalDay(today);
  const to = new Date(from.getTime() + 86_400_000);
  const { rows, nextCursor } = pageOf(await repo.todayPage(prisma, { from, to, machineId: machineId ?? null, offset, limit: 51 }), offset);
  const studies = [];
  for (const r of rows) {
    let contrast = null;
    if (r.usesContrast) {
      if (r.storedCreatinine !== null) contrast = { status: "OK", creatinine: { value: decimal(r.storedCreatinine), at: iso(r.storedCreatinineAt) } };
      else {
        const check = await contrastCheckFor(prisma, r.patientId, now);
        contrast = { status: check.status, creatinine: check.creatinine };
      }
    }
    studies.push({
      bookingId: r.bookingId,
      version: r.version,
      accession: r.accession,
      status: r.status,
      startsAt: iso(r.startsAt),
      endsAt: iso(r.endsAt),
      studyName: r.studyName,
      modality: r.modality,
      usesContrast: r.usesContrast === true,
      machine: { id: r.machineId, code: r.machineCode, name: r.machineName },
      patient: patientBrief(r, today),
      clinicalQuestion: r.clinicalQuestion,
      priority: r.priority,
      idConfirmed: r.idConfirmed === true,
      consentRecorded: r.consentRecorded === true,
      orderCancelled: r.orderCancelled === true,
      inpatient: r.inpatient ?? null, // slice 19: { wardName, bedCode } of an inpatient, else null
      contrast,
    });
  }
  return { date: today, studies, nextCursor };
}

/** The booking locked at `version`. 404; 409 conflict; 409 booking_closed for a cancelled or missed one. */
async function lockStep(tx, id, version) {
  const b = await lockBooking(tx, id);
  if (!b) throw problems.notFound();
  if (b.version !== version) throw problems.conflict();
  if (CLOSED.has(b.status)) throw new HttpProblem(409, PROBLEM.BOOKING_CLOSED, "This booking was cancelled", { bookingStatus: b.status });
  return b;
}

const invalidState = (status, title) => new HttpProblem(409, PROBLEM.INVALID_STATE, title, { bookingStatus: status });
const answer = async (tx, id, today) => ({ booking: bookingView(await bookingRowById(tx, id), today) });

/** POST /radiology/studies/:bookingId/check-in: { booking }. Only a booking of today, BOOKED. */
export async function checkIn({ prisma, ctx, id, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const b = await lockStep(tx, id, body.version);
    if (b.status !== "BOOKED") throw invalidState(b.status, "This patient is already checked in");
    if (hospitalDate(b.startsAt) !== today) throw invalidState(b.status, "Only today's studies are checked in");
    if ((await repo.checkIn(tx, { id, version: b.version })) !== 1) throw new Error("checkIn: the locked booking did not change");
    return answer(tx, id, today);
  });
}

/** POST /radiology/studies/:bookingId/consent: { booking }. A contrast study, CHECKED_IN, once. */
export async function recordConsent({ prisma, ctx, id, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const b = await lockStep(tx, id, body.version);
    const facts = await repo.stepFacts(tx, id);
    if (!facts.usesContrast) throw invalidState(b.status, "This study does not use contrast");
    if (b.status !== "CHECKED_IN") throw invalidState(b.status, "Contrast consent is recorded once the patient is checked in");
    if (facts.consentAt) throw invalidState(b.status, "Contrast consent is already recorded");
    if ((await repo.recordConsent(tx, { id, version: b.version })) !== 1) throw new Error("recordConsent: the locked booking did not change");
    return answer(tx, id, today);
  });
}

/**
 * POST /radiology/studies/:bookingId/start: { booking }. 409 id_not_checked (not checked in yet), order_cancelled, consent_missing,
 * contrast_check_failed { status, creatinine }, invalid_state. A contrast study stores the creatinine, its date and the lab report version.
 */
export async function startStudy({ prisma, ctx, id, body, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const b = await lockStep(tx, id, body.version);
    if (b.status === "BOOKED") throw new HttpProblem(409, PROBLEM.ID_NOT_CHECKED, "Check the patient in (name and UHID confirmed) before starting");
    if (b.status !== "CHECKED_IN") throw invalidState(b.status, "This study has already started");
    const facts = await repo.stepFacts(tx, id);
    if (facts.orderStatus !== "ORDERED") throw new HttpProblem(409, PROBLEM.ORDER_CANCELLED, "This order was cancelled: the study cannot start");
    let stored = { creatinine: null, creatinineAt: null, labResultId: null, reportVersion: null };
    if (facts.usesContrast) {
      if (!facts.consentAt) throw new HttpProblem(409, PROBLEM.CONSENT_MISSING, "Record the patient's written contrast consent first");
      const check = await contrastCheckFor(tx, b.patientId, now);
      if (!check.ok) throw new HttpProblem(409, PROBLEM.CONTRAST_CHECK_FAILED, check.text, { checkStatus: check.status, creatinine: check.creatinine });
      stored = { creatinine: check.source.value, creatinineAt: check.source.at, labResultId: check.source.labResultId, reportVersion: check.source.reportVersion };
    }
    if ((await repo.startStudy(tx, { id, version: b.version, ...stored })) !== 1) throw new Error("startStudy: the locked booking did not change");
    return answer(tx, id, today);
  });
}

/** POST /radiology/studies/:bookingId/finish: { booking }. */
export async function finishStudy({ prisma, ctx, id, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const b = await lockStep(tx, id, body.version);
    if (b.status !== "STARTED") throw invalidState(b.status, b.status === "FINISHED" ? "This study is already finished" : "Start the study before finishing it");
    if ((await repo.finishStudy(tx, { id, version: b.version })) !== 1) throw new Error("finishStudy: the locked booking did not change");
    return answer(tx, id, today);
  });
}
