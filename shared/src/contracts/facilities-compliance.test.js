import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "../permissions.js";
import { PROBLEM } from "../problems.js";
import {
  FACILITIES_COMPLIANCE_IDEMPOTENCY_SCOPES,
  FACILITIES_COMPLIANCE_PERMISSIONS,
  abandonRenewalRequest,
  alertsSearchRequest,
  areasQuery,
  assetPickerRequest,
  calendarRequest,
  cancelRoundRequest,
  changeOwnerRequest,
  cleaningCountsAnswer,
  complianceReportRequest,
  correctWasteEntryRequest,
  createAreaRequest,
  createDutyRequest,
  createHandoverRequest,
  createLicenceRequest,
  createOperatorRequest,
  createSlotRequest,
  createWasteEntryRequest,
  deactivateDutyRequest,
  doneRoundRequest,
  dutiesSearchRequest,
  extraRequest,
  handoverSearchRequest,
  inspectRoundRequest,
  licencesSearchRequest,
  operatorWeightRequest,
  operatorsQuery,
  recordDutyDoneRequest,
  recordTermRequest,
  roundIdParams,
  roundsSearchRequest,
  startRenewalRequest,
  surrenderLicenceRequest,
  updateAreaRequest,
  updateDutyRequest,
  updateLicenceRequest,
  updateOperatorRequest,
  updateSlotRequest,
  wasteDailyReportRequest,
  wasteEntriesSearchRequest,
  wasteMonthlyReportRequest,
} from "./facilities-compliance.js";

const U = "6f1e0a3c-8f4d-4b7e-9a21-0c3d5e7f9a11";
const U2 = "7a2b1c4d-9e5f-4c8a-8b32-1d4e6f8a0b22";
const ok = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(true);
const bad = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(false);
const BIDI = "\u202Eabc";
const ZERO_WIDTH = "ab\u200Bcd";

describe("the header lists every route", () => {
  const header = readFileSync(new URL("./facilities-compliance.js", import.meta.url), "utf8").split("\nimport")[0];
  const routes = [...header.matchAll(/^\/\/\s+(GET|POST|PUT|PATCH)\s+(\/facilities\/\S+)/gm)].map((m) => `${m[1]} ${m[2]}`);
  it("has 53 routes, each once, under /facilities, with no id other than :id and no query but the two list filters", () => {
    expect(new Set(routes).size).toBe(routes.length);
    expect(routes.length).toBe(53);
    for (const r of routes) expect(r).toMatch(/^(GET|POST|PATCH) \/facilities\/[a-z/:-]+(\?[a-zA-Z]+=(&[a-zA-Z]+=)?)?$/);
    for (const must of [
      "GET /facilities/cleaning/areas?unitId=&includeInactive=",
      "POST /facilities/cleaning/rounds/:id/inspect",
      "POST /facilities/waste/entries/:id/correct",
      "POST /facilities/waste/handovers/:id/operator-weight",
      "GET /facilities/licences/expired",
      "POST /facilities/licences/renewals/:id/abandon",
      "POST /facilities/duties/:id/done",
      "POST /facilities/compliance/calendar",
    ]) expect(routes).toContain(must);
  });
  it("a search or a report is never a GET, and every route's fixed words come before :id", () => {
    for (const r of routes) if (r.includes("search") || r.includes("/report/") || r.endsWith("/calendar")) expect(r.startsWith("POST")).toBe(true);
    expect(routes.indexOf("GET /facilities/licences/expired")).toBeLessThan(routes.indexOf("GET /facilities/licences/:id"));
  });
  it("names only permissions that exist in the registry", () => {
    const used = new Set(header.match(/facilities\.(?:cleaning|waste|licence|compliance)\.[a-z_]+/g));
    expect(used.size).toBe(10);
    for (const code of used) expect(PERMISSIONS[code], code).toBeTruthy();
    for (const code of Object.values(FACILITIES_COMPLIANCE_PERMISSIONS)) expect(PERMISSIONS[code], code).toBeTruthy();
  });
  it("has an idempotency scope for each of the 12 creating POSTs, all unique and prefixed", () => {
    expect(FACILITIES_COMPLIANCE_IDEMPOTENCY_SCOPES).toHaveLength(12);
    expect(new Set(FACILITIES_COMPLIANCE_IDEMPOTENCY_SCOPES).size).toBe(12);
    for (const s of FACILITIES_COMPLIANCE_IDEMPOTENCY_SCOPES) expect(s).toMatch(/^facilities\.[a-z_]+$/);
    expect(header.match(/^\/\/\s+POST\s+\S+\s+\(IK\)/gm)).toHaveLength(12);
  });
  it("the problem codes it names exist", () => {
    const named = new Set(header.match(/\b(?:round_not_due|round_window_not_open|inspect_own_round|area_slot_limit|area_inactive|waste_entry_handed_over|waste_entry_not_yours|waste_date_not_allowed|operator_authorisation_ended|operator_inactive|handover_empty|operator_weight_recorded|licence_surrendered|renewal_open|renewal_not_open|term_overlaps|not_owner|owner_not_allowed|duty_inactive|duty_done_not_allowed)\b/g));
    for (const code of named) expect(Object.values(PROBLEM), code).toContain(code);
    expect(named.size).toBeGreaterThanOrEqual(18);
  });
});

describe("every request is strict and refuses hostile values", () => {
  const schemas = [
    [createAreaRequest, { unitId: U, name: "Patient bays", riskLevel: "HIGH" }],
    [updateAreaRequest, { version: 0, active: false }],
    [createSlotRequest, { timeOfDay: "06:30", kind: "ROUTINE" }],
    [updateSlotRequest, { version: 1, active: false }],
    [roundsSearchRequest, {}],
    [doneRoundRequest, {}],
    [inspectRoundRequest, { result: "PASS" }],
    [cancelRoundRequest, { reason: "Ward closed" }],
    [extraRequest, { unitId: U, areaId: U2, urgency: "URGENT", reason: "Blood spill near bed 4" }],
    [complianceReportRequest, { from: "2026-12-01", to: "2026-12-23" }],
    [createWasteEntryRequest, { unitId: U, date: "2026-12-23", category: "YELLOW", bags: 3, weightKg: "2.5" }],
    [correctWasteEntryRequest, { reason: "Weighed wrongly", category: "RED", bags: 2, weightKg: "1.25" }],
    [wasteEntriesSearchRequest, {}],
    [createOperatorRequest, { name: "Example Waste Services", authorisationNo: "AUTH-0001", authorisedUntil: "2027-06-30" }],
    [updateOperatorRequest, { version: 0, active: false }],
    [createHandoverRequest, { operatorId: U, vehicleNo: "UK07AB1234", collectorName: "Collector One" }],
    [handoverSearchRequest, {}],
    [operatorWeightRequest, { weightKg: "125.5" }],
    [wasteDailyReportRequest, { from: "2026-12-01", to: "2026-12-23" }],
    [wasteMonthlyReportRequest, { year: 2026 }],
    [createLicenceRequest, { kind: "DRUG", name: "Drug licence", authority: "State drug controller" }],
    [licencesSearchRequest, {}],
    [updateLicenceRequest, { version: 0, name: "New name" }],
    [changeOwnerRequest, { ownerId: U }],
    [startRenewalRequest, { appliedOn: "2026-12-23", applicationRef: "APP-1" }],
    [recordTermRequest, { licenceNumber: "L-1", validFrom: "2027-01-01", validUntil: "2027-12-31", filedAt: "Admin office, cabinet 2" }],
    [abandonRenewalRequest, { reason: "Service closed" }],
    [surrenderLicenceRequest, { reason: "Service closed" }],
    [createDutyRequest, { name: "Fire drill", kind: "DRILL", frequencyMonths: 3, firstDueOn: "2027-01-31" }],
    [dutiesSearchRequest, {}],
    [updateDutyRequest, { version: 0, leadDays: 14 }],
    [recordDutyDoneRequest, { doneOn: "2026-12-23", reference: "CERT-1" }],
    [deactivateDutyRequest, { reason: "No longer required" }],
    [calendarRequest, { from: "2026-12-01", to: "2027-11-30" }],
    [alertsSearchRequest, {}],
    [assetPickerRequest, { q: "gen" }],
  ];
  it("accepts a minimal valid body", () => {
    for (const [schema, body] of schemas) ok(schema, body);
  });
  it("refuses an unknown key and a non-object", () => {
    for (const [schema, body] of schemas) {
      bad(schema, { ...body, price: 100 });
      bad(schema, { ...body, staffId: U });
      bad(schema, { ...body, __proto__x: 1, constructor: 1 });
      bad(schema, null);
      bad(schema, "x");
      bad(schema, [body]);
    }
  });
  it("refuses hidden and text-direction characters in free text and stores text collapsed", () => {
    bad(createAreaRequest, { unitId: U, name: BIDI, riskLevel: "LOW" });
    bad(createAreaRequest, { unitId: U, name: ZERO_WIDTH, riskLevel: "LOW" });
    bad(cancelRoundRequest, { reason: `Ward closed${"\u0000"}` });
    bad(extraRequest, { unitId: U, areaId: U2, urgency: "NORMAL", reason: `Spill${"\u202E"} here` });
    bad(abandonRenewalRequest, { reason: "Service\u200Bclosed" });
    expect(createAreaRequest.parse({ unitId: U.toUpperCase(), name: "  Patient   bays\n", riskLevel: "LOW" })).toEqual({ unitId: U, name: "Patient bays", riskLevel: "LOW" });
  });
  it("refuses ids that are not UUIDs", () => {
    for (const id of ["1", "", "abc", `${U}x`, "../../etc", "null", 5, null]) {
      bad(createAreaRequest, { unitId: id, name: "Patient bays", riskLevel: "LOW" });
      bad(roundIdParams, { id });
    }
    ok(roundIdParams, { id: U });
    bad(roundIdParams, { id: U, extra: 1 });
  });
});

describe("cleaning requests", () => {
  it("areas: the name is 3 to 80 characters, the risk level one of three", () => {
    bad(createAreaRequest, { unitId: U, name: "ab", riskLevel: "HIGH" });
    ok(createAreaRequest, { unitId: U, name: "abc", riskLevel: "HIGH" });
    ok(createAreaRequest, { unitId: U, name: "a".repeat(80), riskLevel: "MODERATE" });
    bad(createAreaRequest, { unitId: U, name: "a".repeat(81), riskLevel: "HIGH" });
    bad(createAreaRequest, { unitId: U, name: "Bays", riskLevel: "SEVERE" });
    bad(updateAreaRequest, { version: 0 });
    bad(updateAreaRequest, { name: "Bays" });
    bad(updateAreaRequest, { version: -1, name: "Bays" });
    bad(updateAreaRequest, { version: 1.5, name: "Bays" });
    bad(updateAreaRequest, { version: 0, active: "false" });
    expect(areasQuery.parse({ includeInactive: "true" }).includeInactive).toBe(true);
    bad(areasQuery, { includeInactive: "yes" });
    bad(areasQuery, { unitId: "x" });
  });
  it("slots: time HH:MM, mask 1 to 127, window 15 to 720", () => {
    for (const t of ["24:00", "6:30", "06:61", "06:30:00", "", null, 630]) bad(createSlotRequest, { timeOfDay: t, kind: "ROUTINE" });
    expect(createSlotRequest.parse({ timeOfDay: "23:59", kind: "DEEP" }).weekdayMask).toBe(127);
    for (const m of [0, 128, -1, 1.5, "3"]) bad(createSlotRequest, { timeOfDay: "06:30", kind: "ROUTINE", weekdayMask: m });
    for (const w of [14, 721, 0, -5, 60.5, "60"]) bad(createSlotRequest, { timeOfDay: "06:30", kind: "ROUTINE", windowMinutes: w });
    ok(createSlotRequest, { timeOfDay: "06:30", kind: "ROUTINE", windowMinutes: 15 });
    ok(createSlotRequest, { timeOfDay: "06:30", kind: "ROUTINE", windowMinutes: 720, weekdayMask: 64 });
    bad(createSlotRequest, { timeOfDay: "06:30", kind: "EXTRA" });
    bad(updateSlotRequest, { version: 0 });
  });
  it("rounds: filters and queues are enums, an inspection needs its reason", () => {
    expect(roundsSearchRequest.parse({}).day).toBe("TODAY");
    expect(roundsSearchRequest.parse({}).queue).toBe("ALL");
    bad(roundsSearchRequest, { day: "TOMORROW" });
    bad(roundsSearchRequest, { state: "LATE" });
    bad(roundsSearchRequest, { cursor: "x".repeat(401) });
    ok(roundsSearchRequest, { day: "LAST_7_DAYS", queue: "TO_INSPECT", state: "DONE", kind: "EXTRA", unitId: U, areaId: U2 });
    bad(inspectRoundRequest, { result: "FAIL" });
    bad(inspectRoundRequest, { result: "FAIL", reason: "bad" });
    ok(inspectRoundRequest, { result: "FAIL", reason: "Floor still wet" });
    bad(inspectRoundRequest, { result: "PASS", reason: "Fine" });
    bad(inspectRoundRequest, { result: "MAYBE" });
    bad(doneRoundRequest, { note: "x".repeat(301) });
    ok(doneRoundRequest, { note: "x".repeat(300) });
    bad(doneRoundRequest, { note: "ab" });
    expect(doneRoundRequest.parse({ note: "   " }).note).toBeNull();
    bad(cancelRoundRequest, { reason: "four" });
    bad(cancelRoundRequest, { reason: "x".repeat(301) });
    bad(cancelRoundRequest, {});
  });
  it("extra cleaning: urgency and a reason", () => {
    bad(extraRequest, { unitId: U, areaId: U2, urgency: "SOON", reason: "Blood spill" });
    bad(extraRequest, { unitId: U, areaId: U2, urgency: "URGENT", reason: "Spil" });
    bad(extraRequest, { unitId: U, urgency: "URGENT", reason: "Blood spill" });
  });
  it("the report: at most 92 days, from not after to", () => {
    ok(complianceReportRequest, { from: "2026-01-01", to: "2026-04-02", groupBy: "WEEK" });
    bad(complianceReportRequest, { from: "2026-01-01", to: "2026-04-03" });
    bad(complianceReportRequest, { from: "2026-01-02", to: "2026-01-01" });
    bad(complianceReportRequest, { from: "2026-02-30", to: "2026-03-01" });
    bad(complianceReportRequest, { from: "2026-01-01", to: "2026-01-02", groupBy: "HOUR" });
    bad(complianceReportRequest, { from: "2026-01-01" });
    expect(complianceReportRequest.parse({ from: "2026-01-01", to: "2026-01-02" }).groupBy).toBe("AREA");
  });
});

describe("waste requests", () => {
  const entry = { unitId: U, date: "2026-12-23", category: "YELLOW", bags: 3, weightKg: "2.5" };
  it("the weight is text in kilograms, 1 g to 200 kg", () => {
    for (const w of ["0.001", "200", "200.000", "0.5", "199.999"]) ok(createWasteEntryRequest, { ...entry, weightKg: w });
    for (const w of ["0", "0.000", "200.001", "201", "1000", "", ".5", "5.", "-1", "1e2", "1,5", "1.2345", " 2", 2.5, 2, null, undefined, ["2"], {}, "NaN", "٢"]) bad(createWasteEntryRequest, { ...entry, weightKg: w });
    bad(createWasteEntryRequest, { ...entry, grams: 2500 });
    bad(createWasteEntryRequest, { unitId: U, date: "2026-12-23", category: "YELLOW", bags: 3 });
  });
  it("bags are a whole number from 1 to 999", () => {
    for (const b of [1, 999]) ok(createWasteEntryRequest, { ...entry, bags: b });
    for (const b of [0, 1000, -1, 1.5, "3", null, NaN, Infinity]) bad(createWasteEntryRequest, { ...entry, bags: b });
  });
  it("category and date", () => {
    for (const c of ["GREEN", "yellow", "", "WHITE_TRANSLUCENT", null]) bad(createWasteEntryRequest, { ...entry, category: c });
    for (const d of ["2026-02-30", "23-12-2026", "2026-12-23T00:00:00Z", "", null]) bad(createWasteEntryRequest, { ...entry, date: d });
    ok(createWasteEntryRequest, { ...entry, category: "BLUE", date: "2028-02-29" });
  });
  it("a correction needs a reason of 5 to 300 characters", () => {
    for (const r of ["four", "", "x".repeat(301), null]) bad(correctWasteEntryRequest, { reason: r, category: "RED", bags: 2, weightKg: "1" });
    bad(correctWasteEntryRequest, { category: "RED", bags: 2, weightKg: "1" });
    bad(correctWasteEntryRequest, { reason: "Weighed wrongly", category: "RED", bags: 2, weightKg: "1", date: "2026-12-23" });
  });
  it("entry search: both dates or neither, up to 92 days", () => {
    ok(wasteEntriesSearchRequest, { from: "2026-12-01", to: "2026-12-23", status: "ALL", over48Only: true });
    bad(wasteEntriesSearchRequest, { from: "2026-12-01" });
    bad(wasteEntriesSearchRequest, { to: "2026-12-01" });
    bad(wasteEntriesSearchRequest, { from: "2026-01-01", to: "2026-04-03" });
    bad(wasteEntriesSearchRequest, { status: "VOID" });
    expect(wasteEntriesSearchRequest.parse({}).status).toBe("WAITING");
  });
  it("operators: name, authorisation number, valid-until date, phone", () => {
    const op = { name: "Example Waste Services", authorisationNo: "AUTH-0001", authorisedUntil: "2027-06-30" };
    ok(createOperatorRequest, { ...op, phone: "+91 135 2700000" });
    expect(createOperatorRequest.parse({ ...op, phone: "" }).phone).toBeNull();
    expect(createOperatorRequest.parse(op).phone).toBeNull();
    for (const p of ["abc", "12", "+", "1".repeat(30), "12345<script>", "--123456"]) bad(createOperatorRequest, { ...op, phone: p });
    bad(createOperatorRequest, { ...op, name: "ab" });
    bad(createOperatorRequest, { ...op, authorisationNo: "ab" });
    bad(createOperatorRequest, { ...op, authorisationNo: "a".repeat(61) });
    bad(createOperatorRequest, { ...op, authorisedUntil: "2027-02-29" });
    bad(updateOperatorRequest, { version: 0 });
    operatorsQuery.parse({ includeInactive: "false" });
    bad(operatorsQuery, { includeInactive: true });
  });
  it("handovers: vehicle, collector, manifest, entries left out with reasons, once each", () => {
    const h = { operatorId: U, vehicleNo: "UK07AB1234", collectorName: "Collector One" };
    expect(createHandoverRequest.parse(h)).toMatchObject({ manifestNo: null, leftOut: [] });
    ok(createHandoverRequest, { ...h, manifestNo: "MAN-1", leftOut: [{ entryId: U2, reason: "Bag torn, repack" }] });
    bad(createHandoverRequest, { ...h, leftOut: [{ entryId: U2, reason: "no" }] });
    bad(createHandoverRequest, { ...h, leftOut: [{ entryId: U2, reason: "Bag torn" }, { entryId: U2, reason: "Bag torn" }] });
    bad(createHandoverRequest, { ...h, leftOut: [{ entryId: U2, reason: "Bag torn", extra: 1 }] });
    bad(createHandoverRequest, { ...h, leftOut: new Array(501).fill({ entryId: U2, reason: "Bag torn" }) });
    bad(createHandoverRequest, { ...h, vehicleNo: "abc" });
    bad(createHandoverRequest, { ...h, collectorName: "a" });
    bad(createHandoverRequest, { ...h, number: "BMW-2627-000001" });
    bad(createHandoverRequest, { ...h, entryIds: [U2] });
  });
  it("the operator's weight: a positive amount in kilograms, text", () => {
    ok(operatorWeightRequest, { weightKg: "0.001" });
    ok(operatorWeightRequest, { weightKg: "1250.5" });
    for (const w of ["0", "0.000", "", "-5", 12, "1,000", "1e3", null]) bad(operatorWeightRequest, { weightKg: w });
  });
  it("reports: 92 days; a year from 2000 to 2100", () => {
    bad(wasteDailyReportRequest, { from: "2026-01-01", to: "2026-04-03" });
    ok(wasteDailyReportRequest, { from: "2026-01-01", to: "2026-04-02", unitId: U });
    for (const y of [1999, 2101, 2026.5, "2026", null]) bad(wasteMonthlyReportRequest, { year: y });
    ok(wasteMonthlyReportRequest, { year: 2000 });
    bad(handoverSearchRequest, { from: "2026-12-23" });
    ok(handoverSearchRequest, { from: "2026-12-01", to: "2026-12-23", differenceOnly: true, operatorId: U });
  });
});

describe("licence requests", () => {
  const term = { licenceNumber: "L-14", validFrom: "2027-01-01", validUntil: "2027-12-31", filedAt: "Admin office, cabinet 2, file L-14" };
  it("a licence has a kind, a name, an authority, a lead time of 15 to 365 days and an optional first term", () => {
    const l = { kind: "FIRE_SAFETY", name: "Fire safety certificate", authority: "State fire service" };
    expect(createLicenceRequest.parse(l)).toMatchObject({ renewalLeadDays: 90, unitId: null, assetId: null, ownerId: null, firstTerm: null });
    ok(createLicenceRequest, { ...l, renewalLeadDays: 15, firstTerm: term });
    ok(createLicenceRequest, { ...l, renewalLeadDays: 365 });
    for (const d of [14, 366, 0, -1, 90.5, "90", null]) bad(createLicenceRequest, { ...l, renewalLeadDays: d });
    for (const k of ["GST", "fire_safety", "", null]) bad(createLicenceRequest, { ...l, kind: k });
    bad(createLicenceRequest, { ...l, name: "ab" });
    bad(createLicenceRequest, { ...l, authority: "ab" });
    bad(createLicenceRequest, { ...l, name: "a".repeat(121) });
    bad(createLicenceRequest, { ...l, firstTerm: { ...term, validUntil: "2026-12-31" } });
    bad(createLicenceRequest, { ...l, firstTerm: { ...term, extra: 1 } });
    bad(createLicenceRequest, { ...l, scan: "file.pdf" });
  });
  it("a term: valid until on or after valid from, or no expiry with a reason", () => {
    ok(recordTermRequest, term);
    ok(recordTermRequest, { ...term, validUntil: "2027-01-01" });
    bad(recordTermRequest, { ...term, validUntil: "2026-12-31" });
    bad(recordTermRequest, { ...term, validUntil: null });
    bad(recordTermRequest, { ...term, validUntil: null, noExpiryReason: "four" });
    ok(recordTermRequest, { ...term, validUntil: null, noExpiryReason: "Valid for life" });
    bad(recordTermRequest, { ...term, noExpiryReason: "Valid for life" });
    bad(recordTermRequest, { ...term, filedAt: "ab" });
    bad(recordTermRequest, { ...term, licenceNumber: "" });
    bad(recordTermRequest, { ...term, validFrom: "2027-02-29" });
    ok(recordTermRequest, { ...term, validFrom: "2028-02-29", validUntil: "2028-02-29" });
  });
  it("search, update, owner, renewal, abandon and surrender", () => {
    ok(licencesSearchRequest, { q: "fire", kind: "FIRE_SAFETY", ownerId: U, flag: "EXPIRED", state: "ACTIVE" });
    bad(licencesSearchRequest, { q: "f" });
    bad(licencesSearchRequest, { q: "a".repeat(61) });
    bad(licencesSearchRequest, { q: BIDI });
    bad(licencesSearchRequest, { flag: "LATE" });
    bad(updateLicenceRequest, { version: 0 });
    ok(updateLicenceRequest, { version: 0, unitId: null });
    ok(updateLicenceRequest, { version: 0, assetId: "" });
    bad(updateLicenceRequest, { version: 0, ownerId: U });
    bad(updateLicenceRequest, { name: "New name" });
    bad(changeOwnerRequest, {});
    bad(changeOwnerRequest, { ownerId: null });
    bad(startRenewalRequest, { appliedOn: "2026-12-23" });
    bad(startRenewalRequest, { appliedOn: "2026-12-23", applicationRef: "ab" });
    bad(startRenewalRequest, { appliedOn: "2026-12-23", applicationRef: "APP-1", note: "ab" });
    for (const s of [abandonRenewalRequest, surrenderLicenceRequest]) {
      bad(s, { reason: "four" });
      bad(s, { reason: "x".repeat(301) });
      bad(s, {});
      ok(s, { reason: "x".repeat(300) });
    }
  });
});

describe("duty requests", () => {
  const duty = { name: "Fire drill", kind: "DRILL", frequencyMonths: 3, firstDueOn: "2027-01-31" };
  it("takes dates from 1900 to 2199 only (a year typed wrong never reaches the alerts job)", () => {
    for (const d of ["1900-01-01", "2199-12-31"]) ok(createDutyRequest, { ...duty, firstDueOn: d });
    for (const d of ["1899-12-31", "2200-01-01", "9999-12-31", "0202-03-31"]) {
      bad(createDutyRequest, { ...duty, firstDueOn: d });
      bad(updateDutyRequest, { version: 0, dueOn: d });
    }
  });

  it("frequency 1 to 60 months or Once, lead 7 to 180 days, a mode", () => {
    expect(createDutyRequest.parse(duty)).toMatchObject({ leadDays: 30, mode: "FROM_DONE", unitId: null, assetId: null, ownerId: null });
    ok(createDutyRequest, { ...duty, frequencyMonths: 60, mode: "FIXED", leadDays: 180 });
    ok(createDutyRequest, { ...duty, frequencyMonths: 1, leadDays: 7 });
    for (const f of [0, 61, -1, 1.5, "3"]) bad(createDutyRequest, { ...duty, frequencyMonths: f });
    for (const d of [6, 181, 0, 30.5]) bad(createDutyRequest, { ...duty, leadDays: d });
    const { frequencyMonths: _once, ...noFrequency } = duty;
    bad(createDutyRequest, noFrequency); // Once must be said: null
    ok(createDutyRequest, { ...duty, frequencyMonths: null });
    ok(createDutyRequest, { ...duty, frequencyMonths: "" });
    bad(createDutyRequest, { ...duty, frequencyMonths: null, mode: "FIXED" });
    bad(createDutyRequest, { ...duty, mode: "MONTHLY" });
    bad(createDutyRequest, { ...duty, kind: "CHECK" });
    bad(createDutyRequest, { ...duty, name: "ab" });
    bad(createDutyRequest, { ...duty, firstDueOn: "2027-02-29" });
    bad(createDutyRequest, { ...duty, dueOn: "2027-01-31" });
    ok(createDutyRequest, { ...duty, firstDueOn: "2028-02-29" });
  });
  it("search, update, done and deactivate", () => {
    expect(dutiesSearchRequest.parse({}).active).toBe("ACTIVE");
    bad(dutiesSearchRequest, { active: "NO" });
    bad(dutiesSearchRequest, { flag: "EXPIRED" });
    ok(dutiesSearchRequest, { flag: "OVERDUE", kind: "TEST", q: "gen" });
    bad(updateDutyRequest, { version: 0 });
    ok(updateDutyRequest, { version: 0, dueOn: "2027-03-31", frequencyMonths: null });
    bad(updateDutyRequest, { version: 0, owner: U });
    bad(updateDutyRequest, { version: 0, active: false });
    bad(recordDutyDoneRequest, { doneOn: "2026-12-23" });
    bad(recordDutyDoneRequest, { doneOn: "2026-12-23", reference: "ab" });
    bad(recordDutyDoneRequest, { doneOn: "2026-02-30", reference: "CERT-1" });
    expect(recordDutyDoneRequest.parse({ doneOn: "2026-12-23", reference: "CERT-1" })).toMatchObject({ note: null, filedAt: null });
    bad(recordDutyDoneRequest, { doneOn: "2026-12-23", reference: "CERT-1", filedAt: "ab" });
    bad(deactivateDutyRequest, { reason: "four" });
    bad(deactivateDutyRequest, {});
  });
});

describe("calendar, alerts and lookups", () => {
  it("the calendar is at most 12 months", () => {
    ok(calendarRequest, { from: "2026-01-01", to: "2026-12-31", kind: "DRILL", ownerId: U, unitId: U2 });
    ok(calendarRequest, { from: "2026-01-01", to: "2026-12-31", kind: "FIRE_SAFETY" });
    bad(calendarRequest, { from: "2026-01-01", to: "2027-01-01" });
    bad(calendarRequest, { from: "2026-01-02", to: "2026-01-01" });
    bad(calendarRequest, { from: "2026-01-01", to: "2026-01-31", kind: "GST" });
    bad(calendarRequest, { from: "2026-01-01" });
  });
  it("alerts and the asset picker", () => {
    expect(alertsSearchRequest.parse({}).openOnly).toBe(true);
    ok(alertsSearchRequest, { subjectKind: "DUTY", threshold: "OVERDUE", openOnly: false, ownerId: U });
    bad(alertsSearchRequest, { subjectKind: "ASSET" });
    bad(alertsSearchRequest, { threshold: "DAYS_15" });
    bad(assetPickerRequest, { q: "g" });
    bad(assetPickerRequest, {});
    bad(assetPickerRequest, { q: ZERO_WIDTH });
  });
  it("an answer reads what the screens need and ignores extra fields", () => {
    expect(cleaningCountsAnswer.parse({ lateRounds: 2, toInspect: 1, more: true })).toEqual({ lateRounds: 2, toInspect: 1 });
    bad(cleaningCountsAnswer, { lateRounds: "2", toInspect: 1 });
    bad(cleaningCountsAnswer, { lateRounds: 2.5, toInspect: 1 });
  });
});
