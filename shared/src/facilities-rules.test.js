import { describe, expect, it } from "vitest";
import {
  ASSET_CATEGORIES,
  DEFAULT_PRIORITY_LIMITS,
  PHOTO_MAX_BYTES,
  REQUEST_ACTIONS,
  REQUEST_ACTION_STATES,
  REQUEST_STATES,
  REQUEST_TRANSITIONS,
  actionRefusal,
  allowedActions,
  assetFlags,
  assigneeRefusal,
  breakdownStartProblem,
  calibrationDueFrom,
  calibrationDueOn,
  calibrationValidUntilFor,
  closeWithoutSignOffOpensAt,
  contractListed,
  currentContract,
  deadlineFor,
  downtimeInMonth,
  downtimeMinutes,
  dueState,
  escalationsToWrite,
  isOverdue,
  isRepeatFault,
  limitInForce,
  maintenanceDoneOnProblem,
  monthWindow,
  nextPmDueOn,
  overdueKinds,
  photoProblem,
  repairedAtProblem,
  repeatFaultCount,
  repeatFaultWindowStart,
  requestTransitionAllowed,
  sniffPhotoType,
  uptimePercent,
  withinLimit,
  categoryForAsset,
  assetCategoryAllowed,
} from "./facilities-rules.js";

const T0 = "2026-12-23T04:00:00.000Z";
const plus = (iso, ms) => new Date(new Date(iso).getTime() + ms).toISOString();
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

describe("the request machine", () => {
  it("every action starts and ends where the transition table allows (the trigger's table)", () => {
    for (const a of REQUEST_ACTIONS) {
      const { from, to } = REQUEST_ACTION_STATES[a];
      for (const f of from) {
        if (f === to && !["ASSIGNED"].includes(f)) continue; // a flag or a photo changes no state
        expect(requestTransitionAllowed(f, to), `${a}: ${f} -> ${to}`).toBe(true);
      }
    }
  });
  it("CLOSED and CANCELLED are final; DONE closes or goes back to ASSIGNED only", () => {
    expect(REQUEST_TRANSITIONS.CLOSED).toEqual([]);
    expect(REQUEST_TRANSITIONS.CANCELLED).toEqual([]);
    expect(REQUEST_TRANSITIONS.DONE).toEqual(["CLOSED", "ASSIGNED"]);
    expect(requestTransitionAllowed("NEW", "DONE")).toBe(false);
    expect(requestTransitionAllowed("DONE", "CANCELLED")).toBe(false);
    expect(requestTransitionAllowed("ASSIGNED", "DONE")).toBe(false);
    expect(REQUEST_STATES).toHaveLength(6);
  });
});

describe("who may take each action", () => {
  const base = { raisedById: "raiser", assigneeId: "tech", doneById: null, doneAt: null };
  const actor = (staffId, extra = {}) => ({ staffId, mayManage: false, maySignOff: false, ...extra });
  const ctx = (state, a, request = {}) => ({ actor: a, request: { ...base, state, ...request }, now: T0 });

  it("assigning needs the manager, only while NEW; reassigning while ASSIGNED or IN_PROGRESS", () => {
    expect(actionRefusal("ASSIGN", ctx("NEW", actor("m", { mayManage: true })))).toBeNull();
    expect(actionRefusal("ASSIGN", ctx("NEW", actor("m")))).toBe("NOT_ALLOWED");
    expect(actionRefusal("ASSIGN", ctx("ASSIGNED", actor("m", { mayManage: true })))).toBe("WRONG_STATE");
    expect(actionRefusal("REASSIGN", ctx("IN_PROGRESS", actor("m", { mayManage: true })))).toBeNull();
    expect(actionRefusal("REASSIGN", ctx("DONE", actor("m", { mayManage: true })))).toBe("WRONG_STATE");
  });
  it("only the assignee starts, pauses and finishes; the state is checked first", () => {
    expect(actionRefusal("START", ctx("ASSIGNED", actor("tech")))).toBeNull();
    expect(actionRefusal("START", ctx("ASSIGNED", actor("other", { mayManage: true })))).toBe("NOT_ASSIGNEE");
    expect(actionRefusal("START", ctx("NEW", actor("other")))).toBe("WRONG_STATE");
    expect(actionRefusal("WAITING_PARTS", ctx("IN_PROGRESS", actor("tech")))).toBeNull();
    expect(actionRefusal("WAITING_PARTS", ctx("ASSIGNED", actor("tech")))).toBe("WRONG_STATE");
    expect(actionRefusal("WORK_DONE", ctx("IN_PROGRESS", actor("tech")))).toBeNull();
    expect(actionRefusal("WORK_DONE", ctx("IN_PROGRESS", actor(null)))).toBe("NOT_ASSIGNEE");
  });
  it("sign-off: the raiser or a unit holder, never the person who did or was assigned the work", () => {
    const done = { doneById: "tech", doneAt: T0 };
    expect(actionRefusal("SIGN_OFF_FIXED", ctx("DONE", actor("raiser"), done))).toBeNull();
    expect(actionRefusal("SIGN_OFF_NOT_FIXED", ctx("DONE", actor("nurse", { maySignOff: true }), done))).toBeNull();
    expect(actionRefusal("SIGN_OFF_FIXED", ctx("DONE", actor("stranger"), done))).toBe("NOT_ALLOWED");
    expect(actionRefusal("SIGN_OFF_FIXED", ctx("DONE", actor("tech", { maySignOff: true }), done))).toBe("DID_THE_WORK");
    // the assignee who somehow did not mark it done is still excluded; so is whoever marked it done after a reassignment
    expect(actionRefusal("SIGN_OFF_FIXED", ctx("DONE", actor("tech"), { doneById: null }))).toBe("DID_THE_WORK");
    expect(actionRefusal("SIGN_OFF_FIXED", ctx("DONE", actor("old", { maySignOff: true }), { doneById: "old", assigneeId: "tech" }))).toBe("DID_THE_WORK");
    // a raiser who is also the technician cannot sign off
    expect(actionRefusal("SIGN_OFF_FIXED", ctx("DONE", actor("raiser"), { ...done, assigneeId: "raiser", doneById: "raiser" }))).toBe("DID_THE_WORK");
    expect(actionRefusal("SIGN_OFF_FIXED", ctx("IN_PROGRESS", actor("raiser")))).toBe("WRONG_STATE");
  });
  it("closing without sign-off: a manager, DONE for MORE than 72 hours, never the person who did the work", () => {
    const m = actor("m", { mayManage: true });
    const doneAt = T0;
    const at = (ms) => ({ actor: m, request: { ...base, state: "DONE", doneById: "tech", doneAt }, now: plus(doneAt, ms) });
    expect(closeWithoutSignOffOpensAt(doneAt)).toBe(plus(doneAt, 72 * HOUR));
    expect(actionRefusal("CLOSE_WITHOUT_SIGN_OFF", at(72 * HOUR - 1))).toBe("TOO_EARLY");
    expect(actionRefusal("CLOSE_WITHOUT_SIGN_OFF", at(72 * HOUR))).toBe("TOO_EARLY"); // exactly 72 hours is not more
    expect(actionRefusal("CLOSE_WITHOUT_SIGN_OFF", at(72 * HOUR + 1))).toBeNull();
    expect(actionRefusal("CLOSE_WITHOUT_SIGN_OFF", { ...at(73 * HOUR), actor: actor("x") })).toBe("NOT_ALLOWED");
    expect(actionRefusal("CLOSE_WITHOUT_SIGN_OFF", { ...at(73 * HOUR), actor: actor("tech", { mayManage: true }) })).toBe("DID_THE_WORK");
  });
  it("cancel: the raiser while NEW, a manager before DONE, nobody after", () => {
    expect(actionRefusal("CANCEL", ctx("NEW", actor("raiser")))).toBeNull();
    expect(actionRefusal("CANCEL", ctx("ASSIGNED", actor("raiser")))).toBe("NOT_ALLOWED");
    expect(actionRefusal("CANCEL", ctx("IN_PROGRESS", actor("m", { mayManage: true })))).toBeNull();
    expect(actionRefusal("CANCEL", ctx("DONE", actor("m", { mayManage: true })))).toBe("WRONG_STATE");
    expect(actionRefusal("CANCEL", ctx("CLOSED", actor("raiser")))).toBe("WRONG_STATE");
  });
  it("a photo is added by the raiser while NEW", () => {
    expect(actionRefusal("ADD_PHOTO", ctx("NEW", actor("raiser")))).toBeNull();
    expect(actionRefusal("ADD_PHOTO", ctx("NEW", actor("m", { mayManage: true })))).toBe("NOT_ALLOWED");
    expect(actionRefusal("ADD_PHOTO", ctx("ASSIGNED", actor("raiser")))).toBe("WRONG_STATE");
  });
  it("allowedActions lists what is open to the caller, and the raiser can never be the assignee", () => {
    expect(allowedActions(ctx("NEW", actor("raiser")))).toEqual(["CANCEL", "ADD_PHOTO"]);
    expect(assigneeRefusal({ assigneeStaffId: "raiser", raisedById: "raiser" })).toBe("IS_RAISER");
    expect(assigneeRefusal({ assigneeStaffId: "tech", raisedById: "raiser" })).toBeNull();
    expect(() => actionRefusal("NOPE", ctx("NEW", actor("x")))).toThrow(TypeError);
  });
});

describe("limits, overdue and escalation", () => {
  const limits = { assignWithinMinutes: 30, doneWithinMinutes: 240 };
  const req = (state, extra = {}) => ({ state, raisedAt: T0, ...limits, ...extra });
  it("starting values are FA2's", () => {
    expect(DEFAULT_PRIORITY_LIMITS.CRITICAL).toEqual({ assignWithinMinutes: 30, doneWithinMinutes: 240 });
    expect(DEFAULT_PRIORITY_LIMITS.LOW).toEqual({ assignWithinMinutes: 1440, doneWithinMinutes: 10080 });
  });
  it("a limit holds at exactly the minute and is crossed one millisecond later", () => {
    expect(withinLimit(T0, plus(T0, 30 * MIN), 30)).toBe(true);
    expect(withinLimit(T0, plus(T0, 30 * MIN + 1), 30)).toBe(false);
    expect(overdueKinds(req("NEW"), plus(T0, 30 * MIN))).toEqual([]);
    expect(overdueKinds(req("NEW"), plus(T0, 30 * MIN + 1))).toEqual(["NOT_ASSIGNED"]);
    expect(overdueKinds(req("NEW"), plus(T0, 240 * MIN))).toEqual(["NOT_ASSIGNED"]);
    expect(overdueKinds(req("NEW"), plus(T0, 240 * MIN + 1))).toEqual(["NOT_ASSIGNED", "NOT_DONE"]);
    expect(deadlineFor(T0, 30)).toBe(plus(T0, 30 * MIN));
  });
  it("a date object and an ISO string give the same answer", () => {
    expect(isOverdue(req("NEW", { raisedAt: new Date(T0) }), new Date(plus(T0, 31 * MIN)))).toBe(true);
  });
  it("only NEW can be late to assign; DONE, CLOSED and CANCELLED are never late to finish", () => {
    const late = plus(T0, 10 * DAY);
    expect(overdueKinds(req("ASSIGNED"), late)).toEqual(["NOT_DONE"]);
    expect(overdueKinds(req("IN_PROGRESS"), late)).toEqual(["NOT_DONE"]);
    for (const s of ["DONE", "CLOSED", "CANCELLED"]) expect(overdueKinds(req(s), late)).toEqual([]);
  });
  it("escalations are written once per kind", () => {
    const late = plus(T0, 5 * HOUR);
    expect(escalationsToWrite(req("NEW"), late)).toEqual(["NOT_ASSIGNED", "NOT_DONE"]);
    expect(escalationsToWrite(req("NEW"), late, ["NOT_ASSIGNED"])).toEqual(["NOT_DONE"]);
    expect(escalationsToWrite(req("NEW"), late, ["NOT_ASSIGNED", "NOT_DONE"])).toEqual([]);
  });
  it("the limit in force is the one at the raise, even when raised just before a change", () => {
    const history = [
      { priority: "CRITICAL", assignWithinMinutes: 30, doneWithinMinutes: 240, effectiveFrom: "2026-01-01T00:00:00.000Z" },
      { priority: "CRITICAL", assignWithinMinutes: 15, doneWithinMinutes: 120, effectiveFrom: T0 },
      { priority: "HIGH", assignWithinMinutes: 120, doneWithinMinutes: 1440, effectiveFrom: "2026-01-01T00:00:00.000Z" },
    ];
    expect(limitInForce(history, "CRITICAL", plus(T0, -1))).toEqual({ assignWithinMinutes: 30, doneWithinMinutes: 240 });
    expect(limitInForce(history, "CRITICAL", T0)).toEqual({ assignWithinMinutes: 15, doneWithinMinutes: 120 });
    expect(limitInForce(history, "CRITICAL", "2025-01-01T00:00:00.000Z")).toEqual({ assignWithinMinutes: 30, doneWithinMinutes: 240 });
    expect(limitInForce(history, "LOW", T0)).toBeNull();
  });
});

describe("repeat faults (FA3)", () => {
  const raised = "2026-12-23T04:00:00.000Z";
  it("counts other requests in the 30 x 24 hours before, the boundary included", () => {
    expect(repeatFaultWindowStart(raised)).toBe(plus(raised, -30 * DAY));
    const exactly = plus(raised, -30 * DAY);
    expect(repeatFaultCount(raised, [exactly, plus(exactly, -1)])).toBe(1); // one millisecond further back does not count
    expect(isRepeatFault(raised, [exactly, plus(raised, -1)])).toBe(true);
    expect(isRepeatFault(raised, [exactly, plus(exactly, -1)])).toBe(false);
  });
  it("needs two; later or simultaneous requests do not count", () => {
    expect(isRepeatFault(raised, [plus(raised, -DAY)])).toBe(false);
    expect(isRepeatFault(raised, [plus(raised, -DAY), plus(raised, -2 * DAY)])).toBe(true);
    expect(isRepeatFault(raised, [plus(raised, DAY), raised, plus(raised, -DAY)])).toBe(false);
  });
});

describe("PM and calibration dates", () => {
  it("PM: last PM plus months, else commissioning plus months; none without an interval", () => {
    expect(nextPmDueOn({ lastPmOn: "2026-06-15", commissionedOn: "2020-01-01", everyMonths: 6 })).toBe("2026-12-15");
    expect(nextPmDueOn({ lastPmOn: null, commissionedOn: "2026-03-10", everyMonths: 3 })).toBe("2026-06-10");
    expect(nextPmDueOn({ lastPmOn: "2026-06-15", commissionedOn: "2020-01-01", everyMonths: null })).toBeNull();
  });
  it("29 February and month ends clamp to the month's last day", () => {
    expect(nextPmDueOn({ lastPmOn: "2023-08-29", commissionedOn: "2020-01-01", everyMonths: 6 })).toBe("2024-02-29");
    expect(nextPmDueOn({ lastPmOn: "2023-08-31", commissionedOn: "2020-01-01", everyMonths: 6 })).toBe("2024-02-29");
    expect(nextPmDueOn({ lastPmOn: "2024-02-29", commissionedOn: "2020-01-01", everyMonths: 12 })).toBe("2025-02-28");
    expect(nextPmDueOn({ lastPmOn: "2024-02-29", commissionedOn: "2020-01-01", everyMonths: 48 })).toBe("2028-02-29");
    expect(nextPmDueOn({ lastPmOn: "2026-01-31", commissionedOn: "2020-01-01", everyMonths: 1 })).toBe("2026-02-28");
    expect(nextPmDueOn({ lastPmOn: "2026-12-31", commissionedOn: "2020-01-01", everyMonths: 2 })).toBe("2027-02-28");
  });
  it("hostile intervals throw", () => {
    for (const bad of [0, -1, 121, 1.5, "6", Number.NaN]) expect(() => nextPmDueOn({ lastPmOn: null, commissionedOn: "2026-01-01", everyMonths: bad })).toThrow(RangeError);
  });
  it("calibration: valid until is done on plus months (a FAIL has none); due from the latest PASS or commissioning", () => {
    expect(calibrationValidUntilFor("2024-02-29", 12)).toBe("2025-02-28");
    expect(calibrationValidUntilFor("2026-01-31", 1, "PASS")).toBe("2026-02-28");
    expect(calibrationValidUntilFor("2026-01-31", 1, "FAIL")).toBeNull();
    expect(calibrationValidUntilFor("2026-01-31", null)).toBeNull();
    expect(() => calibrationValidUntilFor("2026-02-30", 6)).toThrow(TypeError);
    expect(calibrationDueOn({ latestValidUntil: "2027-01-10", commissionedOn: "2020-01-01", everyMonths: 12 })).toBe("2027-01-10");
    expect(calibrationDueFrom({ result: "FAIL", doneOn: "2026-12-21", validUntil: null })).toBe("2026-12-21");
    expect(calibrationDueFrom({ result: "PASS", doneOn: "2026-12-21", validUntil: "2027-12-21" })).toBe("2027-12-21");
    expect(calibrationDueOn({ latestValidUntil: null, commissionedOn: "2026-01-31", everyMonths: 1 })).toBe("2026-02-28");
    expect(calibrationDueOn({ latestValidUntil: null, commissionedOn: "2026-01-31", everyMonths: null })).toBeNull();
  });
  it("done on: not in the future, not more than 30 days back (30 allowed)", () => {
    expect(maintenanceDoneOnProblem("2026-12-23", "2026-12-23")).toBeNull();
    expect(maintenanceDoneOnProblem("2026-11-23", "2026-12-23")).toBeNull();
    expect(maintenanceDoneOnProblem("2026-11-22", "2026-12-23")).toBe("TOO_OLD");
    expect(maintenanceDoneOnProblem("2026-12-24", "2026-12-23")).toBe("IN_THE_FUTURE");
  });
});

describe("flags", () => {
  const today = "2026-12-23";
  it("due state: overdue before today, due soon from today to 14 days ahead", () => {
    expect(dueState("2026-12-22", today)).toBe("OVERDUE");
    expect(dueState("2026-12-23", today)).toBe("DUE_SOON");
    expect(dueState("2027-01-06", today)).toBe("DUE_SOON"); // 14 days
    expect(dueState("2027-01-07", today)).toBeNull();
    expect(dueState(null, today)).toBeNull();
  });
  const asset = (extra) => ({ status: "IN_SERVICE", criticality: "NORMAL", pmDueOn: null, calibrationDueOn: null, contracts: [], ...extra });
  it("PM and calibration flags", () => {
    expect(assetFlags(asset({ pmDueOn: "2026-12-01", calibrationDueOn: "2026-12-30" }), today)).toEqual(["PM_OVERDUE", "CALIBRATION_DUE_SOON"]);
    expect(assetFlags(asset({ pmDueOn: "2026-12-30", calibrationDueOn: "2026-12-22" }), today)).toEqual(["PM_DUE_SOON", "CALIBRATION_OVERDUE"]);
  });
  it("contracts: ending within 60 days (today and the 60th day count), none for life support and high only", () => {
    const c = (endsOn, startsOn = "2025-01-01") => ({ startsOn, endsOn });
    expect(assetFlags(asset({ contracts: [c("2026-12-23")] }), today)).toEqual(["CONTRACT_ENDING"]);
    expect(assetFlags(asset({ contracts: [c("2027-02-21")] }), today)).toEqual(["CONTRACT_ENDING"]); // 60 days
    expect(assetFlags(asset({ contracts: [c("2027-02-22")] }), today)).toEqual([]);
    expect(assetFlags(asset({ contracts: [c("2026-12-22")] }), today)).toEqual([]); // ended: not current, and NORMAL needs none
    expect(assetFlags(asset({ criticality: "LIFE_SUPPORT" }), today)).toEqual(["NO_CONTRACT"]);
    expect(assetFlags(asset({ criticality: "HIGH", contracts: [c("2026-12-22")] }), today)).toEqual(["NO_CONTRACT"]);
    expect(assetFlags(asset({ criticality: "HIGH", contracts: [c("2027-06-01", "2027-01-01")] }), today)).toEqual(["NO_CONTRACT"]); // starts later
    expect(assetFlags(asset({ criticality: "HIGH", contracts: [c("2028-01-01")] }), today)).toEqual([]);
  });
  it("overlapping contracts: the one ending last is the current one", () => {
    const list = [{ startsOn: "2025-01-01", endsOn: "2026-12-30" }, { startsOn: "2025-01-01", endsOn: "2028-01-01" }];
    expect(currentContract(list, today).endsOn).toBe("2028-01-01");
    expect(assetFlags(asset({ contracts: list }), today)).toEqual([]);
    expect(currentContract([], today)).toBeNull();
  });
  it("a retired asset has no flags", () => {
    expect(assetFlags(asset({ status: "RETIRED", criticality: "LIFE_SUPPORT", pmDueOn: "2020-01-01" }), today)).toEqual([]);
  });
  it("the Contracts ending list: 30 days back to 60 days ahead", () => {
    expect(contractListed("2026-11-23", today)).toBe(true);
    expect(contractListed("2026-11-22", today)).toBe(false);
    expect(contractListed("2027-02-21", today)).toBe(true);
    expect(contractListed("2027-02-22", today)).toBe(false);
  });
});

describe("assets and categories", () => {
  it("categories belong to a kind; a biomedical asset forces the request category", () => {
    expect(assetCategoryAllowed("BIOMEDICAL", "VENTILATOR")).toBe(true);
    expect(assetCategoryAllowed("FACILITY", "VENTILATOR")).toBe(false);
    expect(assetCategoryAllowed("FACILITY", "LIFT")).toBe(true);
    expect(assetCategoryAllowed("x", "OTHER")).toBe(false);
    expect(ASSET_CATEGORIES.BIOMEDICAL).toContain("OTHER");
    expect(categoryForAsset("BIOMEDICAL", "ELECTRICAL")).toBe("BIOMEDICAL");
    expect(categoryForAsset("FACILITY", "ELECTRICAL")).toBe("ELECTRICAL");
  });
});

describe("breakdowns and downtime", () => {
  it("a breakdown starts now or up to 24 hours back, never in the future", () => {
    expect(breakdownStartProblem(T0, T0)).toBeNull();
    expect(breakdownStartProblem(plus(T0, -24 * HOUR), T0)).toBeNull();
    expect(breakdownStartProblem(plus(T0, -24 * HOUR - 1), T0)).toBe("TOO_OLD");
    expect(breakdownStartProblem(plus(T0, 1), T0)).toBe("IN_THE_FUTURE");
  });
  it("back in service: not before the start, not in the future", () => {
    expect(repairedAtProblem(T0, T0, plus(T0, HOUR))).toBeNull();
    expect(repairedAtProblem(plus(T0, -1), T0, plus(T0, HOUR))).toBe("BEFORE_START");
    expect(repairedAtProblem(plus(T0, 2 * HOUR), T0, plus(T0, HOUR))).toBe("IN_THE_FUTURE");
  });
  it("downtime minutes, an open breakdown counting to now", () => {
    expect(downtimeMinutes(T0, plus(T0, 90 * MIN), T0)).toBe(90);
    expect(downtimeMinutes(T0, null, plus(T0, 45 * MIN))).toBe(45);
    expect(downtimeMinutes(T0, plus(T0, -5 * MIN), T0)).toBe(0);
  });
  it("a month window is the hospital month, cut at now for the running month", () => {
    expect(monthWindow("2026-02", "2026-12-23T00:00:00Z")).toEqual({ from: "2026-01-31T18:30:00.000Z", to: "2026-02-28T18:30:00.000Z" }); // 28 days
    expect(monthWindow("2026-12", "2026-12-23T00:00:00Z").to).toBe("2026-12-23T00:00:00.000Z");
    expect(monthWindow("2027-01", "2026-12-23T00:00:00Z").to).toBe(monthWindow("2027-01", "2026-12-23T00:00:00Z").from); // a future month is empty
    for (const bad of ["2026-13", "2026-1", "26-01", "2026-00", ""]) expect(() => monthWindow(bad, T0)).toThrow(TypeError);
  });
  it("downtime inside a month: a breakdown that straddles the month start or is still open", () => {
    const now = "2026-12-23T00:00:00.000Z";
    const w = monthWindow("2026-12", now);
    expect(downtimeInMonth({ startedAt: plus(w.from, -2 * HOUR), repairedAt: plus(w.from, HOUR) }, "2026-12", now)).toBe(60);
    expect(downtimeInMonth({ startedAt: plus(w.from, DAY), repairedAt: null }, "2026-12", now)).toBe(Math.round((new Date(now) - new Date(plus(w.from, DAY))) / MIN));
    expect(downtimeInMonth({ startedAt: "2026-01-01T00:00:00.000Z", repairedAt: "2026-01-02T00:00:00.000Z" }, "2026-12", now)).toBe(0);
  });
  it("uptime percent to one decimal, never outside 0 to 100", () => {
    const now = "2027-03-05T00:00:00.000Z";
    expect(uptimePercent(0, "2026-02", now)).toBe(100);
    expect(uptimePercent(28 * 24 * 60, "2026-02", now)).toBe(0);
    expect(uptimePercent(2 * 24 * 60, "2026-02", now)).toBe(92.9); // 2 of 28 days
    expect(uptimePercent(10 ** 9, "2026-02", now)).toBe(0);
    expect(uptimePercent(5, "2027-04", now)).toBe(100); // an empty window
  });
});

describe("photos", () => {
  const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 0];
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0];
  const webp = [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 0x56];
  const bytes = (a, n = a.length) => Uint8Array.from({ length: n }, (_, i) => a[i] ?? 0);
  it("recognises JPEG, PNG and WebP by their first bytes", () => {
    expect(sniffPhotoType(bytes(jpeg))).toBe("image/jpeg");
    expect(sniffPhotoType(bytes(png))).toBe("image/png");
    expect(sniffPhotoType(bytes(webp))).toBe("image/webp");
  });
  it("refuses everything else, however it is named", () => {
    const gif = Buffer.from("GIF89a....");
    const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>");
    const html = Buffer.from("<html><script>alert(1)</script>");
    const riffWav = Buffer.from("RIFF....WAVEfmt ");
    for (const b of [gif, svg, html, riffWav, Buffer.alloc(0), Buffer.from([0xff, 0xd8]), Buffer.from([0x89, 0x50, 0x4e, 0x47])]) {
      expect(sniffPhotoType(b)).toBeNull();
      expect(photoProblem(b)).toBe("NOT_IMAGE");
    }
  });
  it("2 MB is allowed, one byte more is not (size first)", () => {
    expect(PHOTO_MAX_BYTES).toBe(2_097_152);
    expect(photoProblem(bytes(jpeg, PHOTO_MAX_BYTES))).toBeNull();
    expect(photoProblem(bytes(jpeg, PHOTO_MAX_BYTES + 1))).toBe("TOO_LARGE");
    expect(photoProblem(bytes([0x47], PHOTO_MAX_BYTES + 1))).toBe("TOO_LARGE");
  });
});

describe("FC-P2: an earlier round's worker is refused as the database refuses", () => {
  it("workedByIds refuses sign-off and close without sign-off", () => {
    const request = { state: "DONE", raisedById: "r", assigneeId: "a", doneById: "a", doneAt: "2026-01-01T00:00:00.000Z", workedByIds: ["e1", "a"] };
    const now = "2026-02-01T00:00:00.000Z";
    expect(actionRefusal("CLOSE_WITHOUT_SIGN_OFF", { actor: { staffId: "e1", mayManage: true, maySignOff: false }, request, now })).toBe("DID_THE_WORK");
    expect(actionRefusal("SIGN_OFF_FIXED", { actor: { staffId: "e1", mayManage: false, maySignOff: true }, request, now })).toBe("DID_THE_WORK");
    expect(actionRefusal("SIGN_OFF_FIXED", { actor: { staffId: "r", mayManage: false, maySignOff: false }, request, now })).toBeNull();
  });
});
