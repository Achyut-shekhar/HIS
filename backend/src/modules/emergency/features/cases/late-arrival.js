// A late entry of an arrival (slice 36): the desk enters, afterwards, a case that arrived earlier (a paper register filled in after a rush, an arrival not entered
// before the day ended). It is the ordinary registerCase with the arrival time given: the case, its encounter and its fee are dated as of the arrival, so the
// daily number ed.arrivals of that date, counted again, is one higher (a restatement of the frozen number). The demo seed and the tests use it for that.
import { randomUUID } from "node:crypto";
import { fingerprint } from "#platform/idempotency/index.js";
import { registerCase } from "./cases.service.js";

const ALL = Object.freeze({ all: true, units: new Set() });

/**
 * Registers a case that arrived at `arrivedAt` (a Date in the past): { replayed, status, case }. `ctx` is the emergency desk user's { userId, sessionId, requestId };
 * `now` and `today` are the time of the entry and its hospital date. `patient` is the body's patient ({ kind: "UNKNOWN", sex, ageYears } and the like).
 */
export function enterLateArrival({ prisma, ctx, patient, arrivalMode = "WALK_IN", chiefComplaint = null, arrivedAt, now, today }) {
  const body = { patient, arrivalMode, broughtBy: null, chiefComplaint, payer: { kind: "CASH" } };
  const scope = "ed.case_register";
  const idem = { key: randomUUID(), scope, requestHash: fingerprint(scope, body) };
  return registerCase({ prisma, ctx, idem, body, scope: ALL, now, today, arrivedAt });
}
