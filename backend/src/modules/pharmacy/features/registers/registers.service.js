// The H1 and narcotic registers and the bounce list (spec slice 8, D8, D9). Reads only: the
// register rows are written by the hand-over (dispensing.service.js), and the database fills
// each row's facts from the dispense. Work lists: no per-row access log.
import { daysBetween } from "@his/shared/dates";
import { problems } from "#platform/http/problem.js";
import * as repo from "./registers.repo.js";

/** Rows listed at most; a longer range is asked for in parts. */
export const REGISTER_ROWS_LISTED = 2000;
export const BOUNCES_LISTED = 1000;
/** The longest range one register read covers. */
export const REGISTER_MAX_DAYS = 366;

/** GET /pharmacy/registers/h1 and /narcotic: { from, to, rows } for the hospital dates (today when absent). */
export async function getRegister(prisma, register, { from, to }, today) {
  const start = from ?? to ?? today;
  const end = to ?? from ?? today;
  if (daysBetween(start, end) > REGISTER_MAX_DAYS) throw problems.validation([{ field: "from", message: `Ask for at most ${REGISTER_MAX_DAYS} days at a time` }]);
  const rows = await repo.registerRows(prisma, register, { from: start, to: end, limit: REGISTER_ROWS_LISTED });
  return {
    from: start,
    to: end,
    rows: rows.map((r) => ({
      at: r.at,
      patient: { uhid: r.uhid, fullName: r.patientName },
      prescriber: { fullName: r.prescriberName, registrationNo: r.registrationNo },
      item: { name: r.itemName, strength: r.strength },
      batchNo: r.batchNo,
      quantity: r.quantity,
      dispensedBy: r.dispensedBy ?? null,
      cancelled: r.cancelledAt !== null,
      cancelledAt: r.cancelledAt,
      cancelReason: r.cancelReason ?? null,
    })),
  };
}

/** GET /pharmacy/bounces?date=: { date, bounces } for the hospital date (today when absent). */
export async function getBounces(prisma, { date }, today) {
  const day = date ?? today;
  const rows = await repo.bouncesOnDate(prisma, { date: day, limit: BOUNCES_LISTED });
  return {
    date: day,
    bounces: rows.map((r) => ({
      at: r.at,
      item: { code: r.code, name: r.name, strength: r.strength },
      reason: r.reason,
      note: r.note,
      prescriber: { fullName: r.prescriberName },
      patient: { uhid: r.uhid },
    })),
  };
}
