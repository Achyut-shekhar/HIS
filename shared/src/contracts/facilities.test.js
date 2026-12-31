import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  FACILITIES_PERMISSIONS,
  assetAnswer,
  assetsSearchRequest,
  assignRequest,
  backInServiceRequest,
  breakdownsSearchRequest,
  cancelRequest,
  closeWithoutSignOffRequest,
  contractsEndingSearchRequest,
  createAssetRequest,
  createContractRequest,
  downtimeReportQuery,
  escalationsSearchRequest,
  limitPriorityParams,
  linkMachineRequest,
  logBreakdownRequest,
  mineSearchRequest,
  raiseRequest,
  reassignRequest,
  recordCalibrationRequest,
  recordPmRequest,
  requestAnswer,
  requestIdParams,
  requestsSearchRequest,
  retireAssetRequest,
  signOffRequest,
  signOffSearchRequest,
  startRequest,
  updateAssetRequest,
  updateBreakdownRequest,
  updateContractRequest,
  updateLimitRequest,
  upkeepDueSearchRequest,
  waitingPartsRequest,
  workDoneRequest,
  workSearchRequest,
} from "./facilities.js";
import { PERMISSIONS } from "../permissions.js";
import { PROBLEM, REFRESHABLE, RETRYABLE } from "../problems.js";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = id(1);
const S = id(2);
const A = id(3);
const ok = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(true);
const bad = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(false);
const long = (n) => "x".repeat(n);

// Hostile values that every request schema must refuse in every text and id field.
const HOSTILE_TEXT = ["a\u0000bcdefghijkl", "abc\u202Edefghijkl", "abcdefghij\u200Bk", "\ud800 unpaired surrogate"];

describe("permissions and problems of the slice", () => {
  it("every permission the routes name is in the registry", () => {
    for (const code of Object.values(FACILITIES_PERMISSIONS)) expect(PERMISSIONS[code], code).toBeTruthy();
    expect(Object.keys(PERMISSIONS).filter((c) => c.startsWith("facilities."))).toHaveLength(18); // slice 32's 8 and slice 33's 10 (facilities-compliance.js)
  });
  it("the new codes exist, none retryable or refreshable", () => {
    for (const c of ["request_not_open", "not_your_request", "sign_off_not_allowed", "assignee_not_allowed", "close_too_early", "photo_too_large", "photo_not_image", "photo_exists", "asset_retired", "breakdown_open", "no_open_breakdown", "machine_out_of_service", "machine_linked", "asset_not_biomedical", "serial_number_in_use", "facility_time_not_allowed"]) {
      expect(Object.values(PROBLEM)).toContain(c);
      expect(RETRYABLE).not.toContain(c);
      expect(REFRESHABLE).not.toContain(c);
    }
  });
});

describe("the header lists every route", () => {
  const header = readFileSync(new URL("./facilities.js", import.meta.url), "utf8").split("\nimport")[0];
  const routes = [...header.matchAll(/^\/\/\s+(GET|POST|PUT|PATCH)\s+(\/facilities\/\S+)/gm)].map((m) => `${m[1]} ${m[2]}`);
  it("has 44 routes, each once, under /facilities, with no id other than :id or :priority and no query but the report's", () => {
    expect(new Set(routes).size).toBe(routes.length);
    expect(routes.length).toBe(44);
    for (const r of routes) expect(r).toMatch(/^(GET|POST|PUT|PATCH) \/facilities\/[a-z/:-]+(\?month=YYYY-MM&kind=)?$/);
    for (const must of ["POST /facilities/requests", "PUT /facilities/requests/:id/photo", "GET /facilities/requests/:id/photo", "POST /facilities/requests/mine/search", "PUT /facilities/limits/:priority", "GET /facilities/downtime/report?month=YYYY-MM&kind="]) expect(routes).toContain(must);
  });
  it("a search is never a GET", () => {
    for (const r of routes) if (r.includes("search")) expect(r.startsWith("POST")).toBe(true);
  });
});

describe("raising a request", () => {
  const good = { unitId: U, place: "Room 4, bathroom", category: "PLUMBING", description: "The tap in the bathroom keeps running." };
  it("accepts a normal request and defaults the asset and the priority", () => {
    const r = raiseRequest.parse(good);
    expect(r.assetId).toBeNull();
    expect(r.priority).toBe("NORMAL");
    expect(raiseRequest.parse({ ...good, assetId: A, priority: "CRITICAL", category: "BIOMEDICAL" }).priority).toBe("CRITICAL");
  });
  it("refuses a staff id, a state, a number or any unknown key (the raiser comes from the session)", () => {
    for (const extra of [{ raisedBy: S }, { staffId: S }, { state: "CLOSED" }, { number: "MR-1" }, { price: 5 }, { photo: "x" }]) bad(raiseRequest, { ...good, ...extra });
  });
  it("refuses short, long and hostile text, bad ids and unknown enums", () => {
    bad(raiseRequest, { ...good, place: "ab" });
    bad(raiseRequest, { ...good, place: long(121) });
    bad(raiseRequest, { ...good, description: "too short" });
    bad(raiseRequest, { ...good, description: long(1001) });
    for (const t of HOSTILE_TEXT) {
      bad(raiseRequest, { ...good, place: t });
      bad(raiseRequest, { ...good, description: t });
    }
    for (const v of [undefined, null, "", "not-a-uuid", 5, `${U}x`]) bad(raiseRequest, { ...good, unitId: v });
    bad(raiseRequest, { ...good, assetId: "nope" });
    bad(raiseRequest, { ...good, category: "ROOF" });
    bad(raiseRequest, { ...good, priority: "URGENT" });
    bad(raiseRequest, { ...good, priority: null });
    bad(raiseRequest, null);
    bad(raiseRequest, []);
    ok(raiseRequest, { ...good, assetId: "" }); // a blank asset means none
  });
});

describe("request lists", () => {
  it("default to the New tab; unknown tabs, keys and non-boolean flags are refused", () => {
    expect(requestsSearchRequest.parse({}).tab).toBe("NEW");
    ok(requestsSearchRequest, { tab: "ESCALATED", unitId: U, category: "LIFT", priority: "HIGH", assigneeId: S, repeatFault: true, overdue: false });
    bad(requestsSearchRequest, { tab: "ALL" });
    bad(requestsSearchRequest, { repeatFault: "true" });
    bad(requestsSearchRequest, { q: "patient name" });
    bad(requestsSearchRequest, { cursor: long(401) });
    expect(mineSearchRequest.parse({}).state).toBe("ALL");
    bad(mineSearchRequest, { staffId: S });
    bad(mineSearchRequest, { state: "DONE" });
    expect(workSearchRequest.parse({}).state).toBe("OPEN");
    bad(workSearchRequest, { state: "NEW" });
    ok(signOffSearchRequest, { unitId: U });
    bad(signOffSearchRequest, { unitId: "x" });
    expect(escalationsSearchRequest.parse({}).openOnly).toBe(true);
    ok(escalationsSearchRequest, { priority: "CRITICAL", kind: "NOT_DONE", openOnly: false });
    bad(escalationsSearchRequest, { kind: "LATE" });
  });
});

describe("state actions", () => {
  it("assign needs an assignee and the final priority; a note is optional", () => {
    ok(assignRequest, { assigneeId: S, priority: "HIGH" });
    bad(assignRequest, { assigneeId: S });
    bad(assignRequest, { priority: "HIGH" });
    bad(assignRequest, { assigneeId: S, priority: "HIGH", note: "ab" });
    bad(assignRequest, { assigneeId: S, priority: "HIGH", state: "ASSIGNED" });
  });
  it("reassign needs a reason of 10 characters", () => {
    ok(reassignRequest, { assigneeId: S, reason: "Technician is on leave" });
    bad(reassignRequest, { assigneeId: S, reason: "on leave" });
    bad(reassignRequest, { assigneeId: S });
    for (const t of HOSTILE_TEXT) bad(reassignRequest, { assigneeId: S, reason: t });
  });
  it("start takes nothing; waiting for parts needs a note when waiting", () => {
    ok(startRequest, {});
    bad(startRequest, { note: "x" });
    ok(waitingPartsRequest, { waiting: true, note: "Waiting for a capacitor" });
    bad(waitingPartsRequest, { waiting: true });
    bad(waitingPartsRequest, { waiting: true, note: "   " });
    ok(waitingPartsRequest, { waiting: false });
    bad(waitingPartsRequest, { waiting: "yes" });
  });
  it("work done needs the action taken and has no money field", () => {
    ok(workDoneRequest, { actionTaken: "Replaced the washer and tested" });
    ok(workDoneRequest, { actionTaken: "Replaced the washer and tested", partsNote: "One washer" });
    bad(workDoneRequest, { actionTaken: "fixed" });
    bad(workDoneRequest, { actionTaken: long(1001) });
    bad(workDoneRequest, { actionTaken: "Replaced the washer and tested", cost: 500 });
    bad(workDoneRequest, { actionTaken: "Replaced the washer and tested", costPaise: 50000 });
  });
  it("sign-off: Fixed alone; Not fixed needs a reason of 10 characters", () => {
    ok(signOffRequest, { outcome: "FIXED" });
    ok(signOffRequest, { outcome: "NOT_FIXED", reason: "The tap still leaks" });
    bad(signOffRequest, { outcome: "NOT_FIXED" });
    bad(signOffRequest, { outcome: "NOT_FIXED", reason: "leaks" });
    bad(signOffRequest, { outcome: "NOT_FIXED", reason: "          " });
    bad(signOffRequest, { outcome: "DONE" });
    bad(signOffRequest, { outcome: "FIXED", signedBy: S });
  });
  it("close and cancel need a note or a reason", () => {
    ok(closeWithoutSignOffRequest, { note: "Nobody signed" });
    bad(closeWithoutSignOffRequest, { note: "no" });
    bad(closeWithoutSignOffRequest, {});
    ok(cancelRequest, { reason: "Raised twice by mistake" });
    bad(cancelRequest, { reason: "mistake" });
  });
  it("ids in the path must be UUIDs", () => {
    ok(requestIdParams, { id: U.toUpperCase() });
    for (const v of ["1", "../x", `${U}/x`, "", null]) bad(requestIdParams, { id: v });
    bad(requestIdParams, { id: U, extra: 1 });
    ok(limitPriorityParams, { priority: "LOW" });
    bad(limitPriorityParams, { priority: "low" });
  });
});

describe("limits", () => {
  const good = { assignWithinMinutes: 30, doneWithinMinutes: 240, reason: "Board asked for faster cover", version: 0 };
  it("accepts whole minutes in range with assign not above done", () => {
    ok(updateLimitRequest, good);
    ok(updateLimitRequest, { ...good, assignWithinMinutes: 240 });
    bad(updateLimitRequest, { ...good, assignWithinMinutes: 241 });
  });
  it("refuses zero, fractions, huge, text and a missing reason or version", () => {
    for (const v of [0, -5, 1.5, 43201, "30", null, Number.NaN, Infinity]) bad(updateLimitRequest, { ...good, assignWithinMinutes: v });
    bad(updateLimitRequest, { ...good, doneWithinMinutes: 43201 });
    bad(updateLimitRequest, { ...good, reason: "short" });
    bad(updateLimitRequest, { ...good, version: -1 });
    bad(updateLimitRequest, { ...good, version: undefined });
    ok(updateLimitRequest, { ...good, doneWithinMinutes: 43200, assignWithinMinutes: 43200 });
  });
});

describe("assets", () => {
  const good = { kind: "BIOMEDICAL", name: "Ventilator bay 2", category: "VENTILATOR", make: "Acme", unitId: U, place: "ICU bay 2", commissionedOn: "2024-02-29" };
  it("accepts a new asset and fills the defaults", () => {
    const a = createAssetRequest.parse(good);
    expect(a).toMatchObject({ model: null, serialNumber: null, criticality: "NORMAL", pmEveryMonths: null, calibrationEveryMonths: null });
    ok(createAssetRequest, { ...good, serialNumber: "SN-1", model: "V500", pmEveryMonths: 6, calibrationEveryMonths: 12, criticality: "LIFE_SUPPORT" });
  });
  it("refuses a category of the other kind, an unknown key, a status or a code", () => {
    bad(createAssetRequest, { ...good, category: "LIFT" });
    bad(createAssetRequest, { ...good, kind: "FACILITY" });
    ok(createAssetRequest, { ...good, kind: "FACILITY", category: "LIFT" });
    for (const extra of [{ status: "RETIRED" }, { code: "BME-00001" }, { assetId: A }]) bad(createAssetRequest, { ...good, ...extra });
  });
  it("refuses bad dates and intervals and hostile text", () => {
    for (const d of ["2025-02-29", "2024-13-01", "29/02/2024", "", null, 20240229]) bad(createAssetRequest, { ...good, commissionedOn: d });
    for (const m of [0, -1, 121, 1.5, "6", Number.NaN]) {
      bad(createAssetRequest, { ...good, pmEveryMonths: m });
      bad(createAssetRequest, { ...good, calibrationEveryMonths: m });
    }
    ok(createAssetRequest, { ...good, pmEveryMonths: 120 });
    ok(createAssetRequest, { ...good, pmEveryMonths: "" }); // blank = none
    for (const t of HOSTILE_TEXT) {
      bad(createAssetRequest, { ...good, name: t });
      bad(createAssetRequest, { ...good, make: t });
      bad(createAssetRequest, { ...good, serialNumber: t });
    }
    bad(createAssetRequest, { ...good, name: "x" });
    bad(createAssetRequest, { ...good, name: long(121) });
    bad(createAssetRequest, { ...good, criticality: "CRITICAL" });
  });
  it("an edit needs the version, a change, and a reason for a move", () => {
    ok(updateAssetRequest, { version: 1, name: "Ventilator bay 3" });
    bad(updateAssetRequest, { version: 1 });
    bad(updateAssetRequest, { version: 1, reason: "Moved to the new wing" });
    bad(updateAssetRequest, { version: 1, unitId: U });
    bad(updateAssetRequest, { version: 1, place: "ICU bay 4", reason: "short" });
    ok(updateAssetRequest, { version: 1, unitId: U, place: "ICU bay 4", reason: "Moved to the new wing" });
    bad(updateAssetRequest, { name: "No version" });
    bad(updateAssetRequest, { version: 1, kind: "FACILITY" });
    bad(updateAssetRequest, { version: 1, status: "RETIRED" });
    ok(retireAssetRequest, { version: 2, reason: "Condemned after the audit" });
    bad(retireAssetRequest, { version: 2, reason: "old" });
    ok(linkMachineRequest, { machineId: U });
    ok(linkMachineRequest, { machineId: null });
    bad(linkMachineRequest, { machineId: "x" });
    bad(linkMachineRequest, {});
  });
  it("lists take known filters only", () => {
    ok(assetsSearchRequest, { q: "vent", kind: "BIOMEDICAL", unitId: U, category: "LIFT", status: "IN_SERVICE", criticality: "HIGH", flag: "NO_CONTRACT" });
    bad(assetsSearchRequest, { q: "v" });
    bad(assetsSearchRequest, { flag: "PM_LATE" });
    bad(assetsSearchRequest, { status: "BROKEN" });
    ok(upkeepDueSearchRequest, { flag: "PM_OVERDUE", kind: "FACILITY" });
    bad(upkeepDueSearchRequest, { flag: "CONTRACT_ENDING" });
    expect(contractsEndingSearchRequest.parse({}).includeEnded).toBe(true);
    bad(contractsEndingSearchRequest, { includeEnded: "no" });
    bad(downtimeReportQuery, { month: "2026-13" });
    bad(downtimeReportQuery, {});
    ok(downtimeReportQuery, { month: "2026-12", kind: "BIOMEDICAL" });
  });
});

describe("contracts", () => {
  const good = { kind: "AMC", vendorName: "Acme Service", startsOn: "2026-01-01", endsOn: "2026-12-31" };
  it("needs a vendor (an id or a name), real dates and an end that is not before the start", () => {
    ok(createContractRequest, good);
    ok(createContractRequest, { ...good, vendorName: undefined, vendorId: U });
    ok(createContractRequest, { ...good, endsOn: "2026-01-01" });
    bad(createContractRequest, { ...good, endsOn: "2025-12-31" });
    bad(createContractRequest, { ...good, vendorName: undefined });
    bad(createContractRequest, { ...good, kind: "INSURANCE" });
    bad(createContractRequest, { ...good, startsOn: "2026-02-30" });
    bad(createContractRequest, { ...good, vendorId: "x" });
    bad(createContractRequest, { ...good, current: true });
  });
  it("an edit needs the version and a change", () => {
    ok(updateContractRequest, { version: 0, endsOn: "2027-06-30" });
    bad(updateContractRequest, { version: 0 });
    bad(updateContractRequest, { endsOn: "2027-06-30" });
    bad(updateContractRequest, { version: 0, startsOn: "2027-07-01", endsOn: "2027-06-30" });
  });
});

describe("preventive maintenance and calibration", () => {
  const pm = { doneOn: "2026-12-20", doneByKind: "INTERNAL", doneByStaffId: S, notes: "Cleaned filters", result: "OK" };
  it("PM: done by exactly one of our staff or a vendor", () => {
    ok(recordPmRequest, pm);
    ok(recordPmRequest, { ...pm, doneByKind: "VENDOR", doneByStaffId: undefined, vendorName: "Acme Service" });
    bad(recordPmRequest, { ...pm, doneByStaffId: undefined });
    bad(recordPmRequest, { ...pm, vendorName: "Acme Service" });
    bad(recordPmRequest, { ...pm, doneByKind: "VENDOR" });
    bad(recordPmRequest, { ...pm, doneByKind: "VENDOR", vendorName: "Acme Service" });
    bad(recordPmRequest, { ...pm, doneByKind: "OTHER" });
    bad(recordPmRequest, { ...pm, result: "FAIL" });
    bad(recordPmRequest, { ...pm, doneOn: "20-12-2026" });
    bad(recordPmRequest, { ...pm, notes: "" });
    bad(recordPmRequest, { ...pm, validUntil: "2027-01-01" });
    for (const t of HOSTILE_TEXT) bad(recordPmRequest, { ...pm, notes: t });
  });
  it("calibration: agency, certificate and result; valid until is never sent", () => {
    const c = { doneOn: "2026-12-20", agency: "NABL lab", certificateNo: "C-123", result: "PASS" };
    ok(recordCalibrationRequest, c);
    ok(recordCalibrationRequest, { ...c, result: "FAIL" });
    bad(recordCalibrationRequest, { ...c, result: "OK" });
    bad(recordCalibrationRequest, { ...c, validUntil: "2027-12-20" });
    bad(recordCalibrationRequest, { ...c, certificateNo: "" });
    bad(recordCalibrationRequest, { ...c, agency: "x" });
  });
});

describe("breakdowns", () => {
  const good = { description: "Ventilator alarm and no output" };
  it("log: description needed, started at and expected back optional, expected after the start", () => {
    const b = logBreakdownRequest.parse(good);
    expect(b).toMatchObject({ expectedBackAt: null, requestId: null });
    expect(b.startedAt).toBeUndefined();
    ok(logBreakdownRequest, { ...good, startedAt: "2026-12-23T03:00:00+05:30", expectedBackAt: "2026-12-24T10:00:00Z", requestId: U });
    expect(logBreakdownRequest.parse({ ...good, startedAt: "2026-12-23T03:00:00+05:30" }).startedAt).toBe("2026-12-22T21:30:00.000Z");
    bad(logBreakdownRequest, { ...good, startedAt: "2026-12-23", expectedBackAt: "2026-12-24T10:00:00Z" });
    bad(logBreakdownRequest, { ...good, startedAt: "2026-12-24T10:00:00Z", expectedBackAt: "2026-12-24T10:00:00Z" });
    bad(logBreakdownRequest, { ...good, startedAt: "yesterday" });
    bad(logBreakdownRequest, { description: "alarm" });
    bad(logBreakdownRequest, { ...good, status: "OPEN" });
    bad(logBreakdownRequest, { ...good, assetId: A });
  });
  it("edit and back in service", () => {
    ok(updateBreakdownRequest, { version: 0, expectedBackAt: null });
    bad(updateBreakdownRequest, { version: 0 });
    ok(backInServiceRequest, { actionTaken: "Replaced the blower", doneByKind: "VENDOR", vendorName: "Acme Service" });
    ok(backInServiceRequest, { repairedAt: "2026-12-23T05:00:00Z", actionTaken: "Replaced the blower", doneByKind: "INTERNAL", doneByStaffId: S });
    bad(backInServiceRequest, { actionTaken: "Replaced the blower", doneByKind: "INTERNAL" });
    bad(backInServiceRequest, { actionTaken: "done", doneByKind: "VENDOR", vendorName: "Acme" });
    bad(backInServiceRequest, { repairedAt: "later", actionTaken: "Replaced the blower", doneByKind: "VENDOR", vendorName: "Acme Service" });
    expect(breakdownsSearchRequest.parse({}).status).toBe("ALL");
    bad(breakdownsSearchRequest, { status: "CLOSED" });
  });
});

describe("answers", () => {
  const staff = { id: S, fullName: "A B", employeeNo: "EMP-1" };
  const summary = {
    id: U, number: "MR-2627-000001", state: "NEW", priority: "NORMAL", suggestedPriority: "NORMAL", category: "OTHER", unit: { id: U, name: "ICU" }, place: "Room 4", description: "A fault here",
    asset: null, raisedAt: "2026-12-23T04:00:00.000Z", raisedBy: staff, assignee: null, assignedAt: null, doneAt: null, closedAt: null, overdue: [], escalated: [], repeatFault: false,
    waitingForParts: false, reopenCount: 0, closedWithoutSignOff: false, hasPhoto: false,
  };
  const youCan = { assign: true, reassign: false, start: false, waitingParts: false, workDone: false, signOff: false, closeWithoutSignOff: false, cancel: true, addPhoto: false, logBreakdown: false };
  const detail = { ...summary, events: [], escalations: [], limits: { assignWithinMinutes: 30, doneWithinMinutes: 240, assignDueAt: "x", doneDueAt: "y" }, repeatFaultCount: 0, actionTaken: null, partsNote: null, waitingForPartsSince: null, closeWithoutSignOffOpensAt: null, photo: null, openBreakdownId: null, youCan };
  it("a request answer parses and refuses an unknown state or a missing youCan", () => {
    ok(requestAnswer, { request: detail });
    bad(requestAnswer, { request: { ...detail, state: "REOPENED" } });
    bad(requestAnswer, { request: { ...detail, youCan: undefined } });
    bad(requestAnswer, { request: { ...detail, overdue: ["LATE"] } });
    ok(requestAnswer, { request: { ...detail, someNewField: 1 } }); // extra fields from a newer server are ignored
    bad(assetAnswer, { asset: {} });
  });
});
