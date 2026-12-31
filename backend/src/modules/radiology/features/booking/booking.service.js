// Booking (spec R4, Radiology 2): the to-book list, the machine calendar, book, reschedule, cancel, mark "did not come" and the
// appointment slip. A booking is the study (one row), and its time sits in rad_machine_block, where the exclusion constraint forbids
// a double booking (23P01, mapped to slot_taken without wrapping the driver error). The item must be paid first (or owe nothing).
//
// Lock order: the Idempotency-Key -> (a reschedule: the booking FOR UPDATE) -> the order item FOR SHARE (a cancel or a refund waits)
// -> the machine FOR SHARE (downtime takes it FOR UPDATE) -> the accession counter (last: every booker queues on it).
import { bookingHours, checkBookingTime, freeIntervals, MAX_CALENDAR_MACHINES } from "@his/shared/contracts/radiology";
import { financialYearLabel, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { pgCode, withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/index.js";
import { accessionNumber, ACCESSION_SERIES, contrastCheckFor, decodeOffset, HOSPITAL_NAME, iso, lockTimeout, pageOf, patientBrief } from "../../internal/radiology-common.js";
import { bookingRowById, bookingView, lockBooking, slipView } from "../../internal/study-rows.js";
import { downtimeView, machineView } from "../machines/machines.service.js";
import * as repo from "./booking.repo.js";

export const BOOK_SCOPE = "radiology.booking_create";
const LIVE = new Set(["BOOKED", "CHECKED_IN"]);

/** POST /radiology/to-book/search: { items, nextCursor }, urgent first. The contrast status is shown only (a study still books). */
export async function searchToBook({ prisma, cursor, now, today }) {
  const offset = decodeOffset(cursor);
  const { rows, nextCursor } = pageOf(await repo.toBookPage(prisma, { offset, limit: 51 }), offset);
  const items = [];
  for (const r of rows) {
    const contrast = r.usesContrast ? await contrastCheckFor(prisma, r.patientId, now) : null;
    items.push({
      orderItemId: r.orderItemId,
      encounterId: r.encounterId,
      visitNo: r.visitNo,
      serviceDate: r.serviceDate,
      serviceName: r.serviceName,
      modality: r.modality,
      slotMinutes: r.slotMinutes,
      usesContrast: r.usesContrast === true,
      clinicalQuestion: r.clinicalQuestion,
      priority: r.priority,
      emergency: r.emergency === true, // slice 14: an emergency study is never held for payment
      inpatient: r.inpatient ?? null, // slice 19: { wardName, bedCode } for an inpatient (never held for payment either): the radiographer goes to the ward
      payLater: r.payLater === true,
      patient: patientBrief(r, today),
      doctor: { fullName: r.doctorName },
      state: r.bookable !== true ? "WAITING_FOR_PAYMENT" : r.usesContrast ? "CONTRAST_CHECK" : "READY",
      contrast: contrast ? { status: contrast.status, creatinine: contrast.creatinine } : null,
      cancelledBooking: r.cancelledAt ? { cancelledAt: iso(r.cancelledAt), reason: r.cancelReason } : null,
      missedBooking: r.noShowAt ? { missedAt: iso(r.noShowAt) } : null,
    });
  }
  return { items, nextCursor };
}

/**
 * POST /radiology/calendar { date, machineIds? }: { date, hours, machines: [{ machine, bookings, downtime, free, machineMinutes }] }. A day
 * of any date (past days show machine hours). Without machineIds: every active machine.
 */
export async function getCalendar({ prisma, date, machineIds, now, today }) {
  const machines = await repo.calendarMachines(prisma, machineIds ?? null);
  const ids = machines.slice(0, MAX_CALENDAR_MACHINES).map((m) => m.id);
  const hours = bookingHours(date);
  const from = startOfHospitalDay(date);
  const to = new Date(from.getTime() + 86_400_000);
  const [bookings, downtime, minutes] =
    ids.length === 0 ? [[], [], []] : await Promise.all([repo.calendarBookings(prisma, { machineIds: ids, from, to }), repo.calendarDowntime(prisma, { machineIds: ids, from, to }), repo.machineMinutes(prisma, { machineIds: ids, from, to, now })]);
  return {
    date,
    hours: { opensAt: iso(hours.opensAt), closesAt: iso(hours.closesAt) },
    machines: machines.slice(0, MAX_CALENDAR_MACHINES).map((m) => {
      const mine = bookings.filter((b) => b.machineId === m.id);
      const down = downtime.filter((d) => d.machineId === m.id);
      const busy = [...mine.map((b) => ({ startsAt: b.startsAt, endsAt: b.endsAt })), ...down.map((d) => ({ startsAt: d.startsAt, endsAt: d.effectiveEnd }))];
      return {
        machine: machineView(m),
        bookings: mine.map((b) => ({
          id: b.id,
          version: b.version,
          accession: b.accession,
          status: b.status,
          startsAt: iso(b.startsAt),
          endsAt: iso(b.endsAt),
          studyName: b.studyName,
          modality: b.modality,
          orderCancelled: b.orderCancelled === true,
          inpatient: b.inpatient ?? null,
          patient: patientBrief(b, today),
        })),
        downtime: down.map((d) => downtimeView(d)),
        free: freeIntervals(date, busy).map((f) => ({ startsAt: iso(f.startsAt), endsAt: iso(f.endsAt) })),
        machineMinutes: Math.round((minutes.find((x) => x.machineId === m.id)?.minutes ?? 0) * 10) / 10,
      };
    }),
  };
}

/** Checks the time against the hours and the window; the end instant. 422 outside_hours { reason }. */
function checkTime(startsAt, slotMinutes, now) {
  const check = checkBookingTime(startsAt, slotMinutes, now);
  if (!check.ok) throw new HttpProblem(422, PROBLEM.OUTSIDE_HOURS, "Bookings start between 08:00 and 20:00, from today up to 30 days ahead", { reason: check.reason });
  return check.endsAt;
}

/** What the machine's other blocks say about [from, to): throws machine_down or slot_taken when something is there. */
async function assertFree(tx, { machineId, from, to, exceptBookingId }) {
  const blocks = await repo.blocksIn(tx, { machineId, from, to, exceptBookingId });
  if (blocks.some((b) => b.kind === "DOWNTIME")) throw new HttpProblem(409, PROBLEM.MACHINE_DOWN, "The machine is not available at that time");
  if (blocks.length > 0) throw new HttpProblem(409, PROBLEM.SLOT_TAKEN, "That time is already booked on this machine");
}

/** The machine for a booking: locked FOR SHARE and active, of the study's modality. 404; 409 machine_down; 422 wrong_modality. */
async function bookableMachine(tx, machineId, modality) {
  const machine = await repo.shareMachine(tx, machineId);
  if (!machine) throw problems.notFound();
  if (!machine.active) throw new HttpProblem(409, PROBLEM.MACHINE_DOWN, "This machine is not in use");
  // Slice 32: a machine whose asset has an open breakdown takes no booking and no move onto it (moving a study OFF it is the way out). The row is locked FOR SHARE here, so a breakdown
  // opening at the same time (it takes the row FOR UPDATE) is waited for and seen; rad_booking_guard is the backstop.
  if (machine.outOfServiceSince) throw new HttpProblem(409, PROBLEM.MACHINE_OUT_OF_SERVICE, "This machine is out of service for a breakdown");
  if (machine.modality !== modality) throw new HttpProblem(422, PROBLEM.WRONG_MODALITY, "This machine does not do this kind of study");
  return machine;
}

/** An exclusion violation (23P01) is a taken slot; anything else is not ours. */
function slotTakenOr(e) {
  if (pgCode(e) === "23P01") return new HttpProblem(409, PROBLEM.SLOT_TAKEN, "That time was just taken on this machine");
  return e;
}

/**
 * POST /radiology/bookings: { replayed, status, booking, slip }. 404 (no item or machine); 409 not_paid { orderItemIds }, order_cancelled,
 * not_bookable (already booked), slot_taken, machine_down; 422 outside_hours { reason }, wrong_modality, not_bookable (not an imaging study).
 */
export async function book({ prisma, ctx, idem, body, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      const item = await repo.lockItemForBooking(tx, body.orderItemId);
      if (!item) throw new HttpProblem(422, PROBLEM.NOT_BOOKABLE, "This order is not an imaging study");
      await bookableMachine(tx, body.machineId, item.modality);
      if (item.status !== "ORDERED") throw new HttpProblem(409, PROBLEM.ORDER_CANCELLED, "This order was cancelled");
      if (item.hasLive) throw new HttpProblem(409, PROBLEM.NOT_BOOKABLE, "This study is already booked");
      if (item.bookable !== true) throw new HttpProblem(409, PROBLEM.NOT_PAID, "Take the payment for this study before booking it", { orderItemIds: [item.id] });
      const endsAt = checkTime(body.startsAt, item.slotMinutes, now);
      const startsAt = new Date(body.startsAt);
      await assertFree(tx, { machineId: body.machineId, from: startsAt, to: endsAt, exceptBookingId: null });
      let id;
      try {
        const accession = accessionNumber(financialYearLabel(today), await nextInSeries(tx, { series: ACCESSION_SERIES, period: financialYearLabel(today) }));
        id = await repo.insertBooking(tx, {
          accession,
          itemId: item.id,
          encounterId: item.encounterId,
          patientId: item.patientId,
          machineId: body.machineId,
          definitionVersionId: item.definitionVersionId,
          slotMinutes: item.slotMinutes,
          startsAt,
          endsAt,
        });
      } catch (e) {
        throw slotTakenOr(e);
      }
      return { status: 201, resourceId: id };
    });
    const row = await bookingRowById(tx, out.resourceId);
    await recordAccess(tx, "rad_booking", row.id);
    return { replayed: out.replayed, status: out.status, booking: bookingView(row, today), slip: slipView(row, HOSPITAL_NAME, now, today) };
  });
}

/** The booking locked, in a state the desk may still change (BOOKED or CHECKED_IN), at `version`. 404; 409 conflict, booking_closed { status }. */
async function lockOpenBooking(tx, id, version) {
  const b = await lockBooking(tx, id);
  if (!b) throw problems.notFound();
  if (b.version !== version) throw problems.conflict();
  if (!LIVE.has(b.status)) throw new HttpProblem(409, PROBLEM.BOOKING_CLOSED, "This booking can no longer be changed", { bookingStatus: b.status });
  return b;
}

/** POST /radiology/bookings/:id/reschedule: { booking }. */
export async function reschedule({ prisma, ctx, id, body, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const current = await lockBooking(tx, id);
    if (!current) throw problems.notFound();
    const item = await repo.lockItemForBooking(tx, current.orderItemId);
    if (!item) throw problems.notFound();
    await bookableMachine(tx, body.machineId, item.modality);
    const b = await lockOpenBooking(tx, id, body.version);
    const endsAt = checkTime(body.startsAt, b.slotMinutes, now);
    const startsAt = new Date(body.startsAt);
    // A checked-in patient was identified for today's slot: another day needs a new check-in, so the desk cancels and books again.
    if (b.status === "CHECKED_IN" && hospitalDate(startsAt) !== hospitalDate(b.startsAt)) {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "A checked-in study cannot move to another day", { bookingStatus: b.status });
    }
    if (b.machineId === body.machineId && b.startsAt.getTime() === startsAt.getTime()) return { booking: bookingView(await bookingRowById(tx, id), today) };
    await assertFree(tx, { machineId: body.machineId, from: startsAt, to: endsAt, exceptBookingId: id });
    try {
      if ((await repo.moveBooking(tx, { id, version: b.version, machineId: body.machineId, startsAt, endsAt })) !== 1) throw new Error("reschedule: the locked booking did not change");
    } catch (e) {
      throw slotTakenOr(e);
    }
    return { booking: bookingView(await bookingRowById(tx, id), today) };
  });
}

/** POST /radiology/bookings/:id/cancel: { booking }. */
export async function cancel({ prisma, ctx, id, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const b = await lockOpenBooking(tx, id, body.version);
    if ((await repo.cancelBooking(tx, { id, version: b.version, reason: body.reason })) !== 1) throw new Error("cancel: the locked booking did not change");
    return { booking: bookingView(await bookingRowById(tx, id), today) };
  });
}

/** POST /radiology/bookings/:id/no-show: { booking }. 409 not_yet_ended before the slot's end time. */
export async function noShow({ prisma, ctx, id, body, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const b = await lockOpenBooking(tx, id, body.version);
    if (now.getTime() < b.endsAt.getTime()) throw new HttpProblem(409, PROBLEM.NOT_YET_ENDED, "A study can be marked as not come only after its slot has ended");
    if ((await repo.markNoShow(tx, { id, version: b.version })) !== 1) throw new Error("noShow: the locked booking did not change");
    return { booking: bookingView(await bookingRowById(tx, id), today) };
  });
}

/** GET /radiology/bookings/:id/slip: { slip }. 404; 409 booking_closed for a cancelled or missed booking. Logged as an access to the booking. */
export async function getSlip({ prisma, ctx, id, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await bookingRowById(tx, id);
    if (!row) throw problems.notFound();
    if (row.status === "CANCELLED" || row.status === "NO_SHOW") throw new HttpProblem(409, PROBLEM.BOOKING_CLOSED, "This booking was cancelled", { bookingStatus: row.status });
    await recordAccess(tx, "rad_booking", row.id);
    return { slip: slipView(row, HOSPITAL_NAME, now, today) };
  });
}
