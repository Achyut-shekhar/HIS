// OPD visit rules (spec slice 3), pure.
import { isDateOnly } from "@his/shared/dates";
import { doctorProblem } from "#modules/hr/index.js";

/**
 * A new visit waits for its fee at the cashier (REGISTERED) only when it is a
 * cash visit priced above zero. A panel visit, a zero fee or a missing price
 * gets its token at once (WAITING): care is never held for a missing price.
 */
export function initialStatus(payerKind, fee) {
  return payerKind === "CASH" && fee.status === "PRICED" && fee.amountPaise > 0 ? "REGISTERED" : "WAITING";
}

/**
 * Why the doctor `facts` (hr's loadDoctorFacts) cannot take a visit in
 * `departmentId` at `now` (OPD_DOCTOR_INELIGIBLE_REASONS), or null: hr's four
 * reasons first, then NOT_IN_DEPARTMENT.
 */
export function visitDoctorProblem(facts, departmentId, now) {
  const problem = doctorProblem(facts, now);
  if (problem !== null) return problem;
  return facts.departmentId === departmentId ? null : "NOT_IN_DEPARTMENT";
}

/** Whole minutes from `since` to `now`, never below 0 (the clocks of two machines may differ by a little). */
export function minutesSince(since, now) {
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / 60_000));
}

const LEFT_OPEN_CURSOR = /^(\d{4}-\d\d-\d\d)\|(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** The cursor of the left-open list: where the last row of a page was (opaque to the client). */
export const encodeLeftOpenCursor = (date, at, id) => Buffer.from(`${date}|${at}|${id}`).toString("base64url");

/** { date, at, id } from a cursor this server made, or null. */
export function decodeLeftOpenCursor(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(text)) return null;
  const m = LEFT_OPEN_CURSOR.exec(Buffer.from(text, "base64url").toString("utf8"));
  return m && isDateOnly(m[1]) ? { date: m[1], at: m[2], id: m[3] } : null;
}
