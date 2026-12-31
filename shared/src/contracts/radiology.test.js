import { describe, expect, it } from "vitest";
import {
  amendRequest, bookRequest, bookingIdParams, calendarRequest, cancelBookingRequest, checkInRequest, communicationRequest, criticalSearchRequest,
  downtimeParams, downtimeRequest, machineCreateRequest, machineUpdateRequest, releaseRequest, reportingSearchRequest, rescheduleRequest,
  saveDraftRequest, startRequest, toBookSearchRequest, todaySearchRequest,
} from "./radiology.js";

const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const RLM = String.fromCharCode(0x200f);
const ok = (schema, v) => schema.safeParse(v).success;
const unrecognised = (schema, v) => {
  const r = schema.safeParse(v);
  return !r.success && JSON.stringify(r.error.issues).includes("unrecognized_keys");
};
const draft = (o = {}) => ({ version: 1, technique: "Plain CT", findings: "Normal.", impression: "No abnormality.", critical: false, ...o });

describe("booking requests", () => {
  const book = { orderItemId: ID(1), machineId: ID(2), startsAt: "2026-12-18T04:50:00.000Z" };
  it("accept a normal booking and refuse extras, bad ids and times without a zone", () => {
    expect(ok(bookRequest, book)).toBe(true);
    for (const k of ["accession", "endsAt", "status", "price", "slotMinutes"]) expect(unrecognised(bookRequest, { ...book, [k]: "x" })).toBe(true);
    expect(ok(bookRequest, { ...book, orderItemId: "x" })).toBe(false);
    for (const t of ["2026-12-18T10:20:00", "2026-12-18", "2026-02-31T10:00:00Z", "tomorrow", 1766000000000, null]) expect(ok(bookRequest, { ...book, startsAt: t })).toBe(false);
    expect(ok(bookRequest, { ...book, startsAt: "2026-12-18T10:20:00+05:30" })).toBe(true);
  });
  it("reschedule and cancel need a version; cancel a real reason", () => {
    expect(ok(rescheduleRequest, { version: 0, machineId: ID(2), startsAt: book.startsAt })).toBe(true);
    expect(ok(rescheduleRequest, { machineId: ID(2), startsAt: book.startsAt })).toBe(false);
    expect(ok(cancelBookingRequest, { version: 1, reason: "Patient asked to move" })).toBe(true);
    for (const r of ["", "abc", "   ", `Bad${RLM}reason`, "x".repeat(201), undefined]) expect(ok(cancelBookingRequest, { version: 1, reason: r })).toBe(false);
    expect(ok(startRequest, { version: -1 })).toBe(false);
    expect(ok(startRequest, { version: 1.5 })).toBe(false);
  });
  it("calendar takes a real date and at most 20 distinct machines", () => {
    expect(ok(calendarRequest, { date: "2026-12-18" })).toBe(true);
    for (const d of ["2026-02-30", "18/12/2026", "", 5]) expect(ok(calendarRequest, { date: d })).toBe(false);
    expect(ok(calendarRequest, { date: "2026-12-18", machineIds: [ID(1), ID(1)] })).toBe(false);
    expect(ok(calendarRequest, { date: "2026-12-18", machineIds: [] })).toBe(false);
    const many = Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    expect(ok(calendarRequest, { date: "2026-12-18", machineIds: many })).toBe(false);
  });
  it("search requests take only a cursor, tab or machine", () => {
    expect(ok(toBookSearchRequest, {})).toBe(true);
    expect(unrecognised(toBookSearchRequest, { name: "Asha" })).toBe(true);
    expect(ok(todaySearchRequest, { machineId: ID(1), cursor: "abc" })).toBe(true);
    expect(ok(reportingSearchRequest, { tab: "drafts" })).toBe(true);
    expect(ok(reportingSearchRequest, { tab: "everything" })).toBe(false);
    expect(ok(reportingSearchRequest, {})).toBe(false);
  });
});

describe("machines and downtime", () => {
  it("machine code is normalised and checked; the code cannot be edited", () => {
    expect(machineCreateRequest.parse({ code: " ct-2 ", name: "CT scanner 2", modality: "CT" }).code).toBe("CT-2");
    for (const c of ["", "1CT", "C", "CT 2", "CT_2", "A".repeat(13)]) expect(ok(machineCreateRequest, { code: c, name: "CT", modality: "CT" })).toBe(false);
    expect(ok(machineCreateRequest, { code: "CT-2", name: "CT", modality: "PET" })).toBe(false);
    expect(unrecognised(machineUpdateRequest, { version: 1, name: "CT", active: true, code: "X-1" })).toBe(true);
    expect(ok(machineUpdateRequest, { version: 1, name: "CT", active: "yes" })).toBe(false);
  });
  it("downtime needs an end after the start, at most 30 days, and a reason", () => {
    const d = { from: "2026-12-18T04:00:00Z", to: "2026-12-18T08:00:00Z", reason: "Tube replacement" };
    expect(ok(downtimeRequest, d)).toBe(true);
    expect(ok(downtimeRequest, { ...d, to: d.from })).toBe(false);
    expect(ok(downtimeRequest, { ...d, to: "2026-12-18T03:00:00Z" })).toBe(false);
    expect(ok(downtimeRequest, { ...d, to: "2027-01-17T04:00:00Z" })).toBe(true);
    expect(ok(downtimeRequest, { ...d, to: "2027-01-17T04:00:01Z" })).toBe(false);
    expect(ok(downtimeRequest, { ...d, reason: "" })).toBe(false);
  });
});

describe("performing", () => {
  it("check-in needs identity checked to be literally true", () => {
    expect(ok(checkInRequest, { version: 1, idChecked: true })).toBe(true);
    for (const v of [false, "true", 1, undefined, null]) expect(ok(checkInRequest, { version: 1, idChecked: v })).toBe(false);
  });
  it("start takes the version only (the contrast check is the server's)", () => {
    for (const k of ["creatinine", "consent", "startedAt", "contrastOk"]) expect(unrecognised(startRequest, { version: 1, [k]: "1" })).toBe(true);
  });
});

describe("reports", () => {
  it("a draft may have empty sections but needs a boolean critical flag", () => {
    expect(ok(saveDraftRequest, draft({ technique: "", findings: "", impression: "" }))).toBe(true);
    for (const c of ["true", 1, undefined, null]) expect(ok(saveDraftRequest, draft({ critical: c }))).toBe(false);
  });
  it("keeps line breaks, normalises CRLF, refuses hidden characters and numbers", () => {
    expect(saveDraftRequest.parse(draft({ findings: "  Line one\r\nLine two  " })).findings).toBe("Line one\nLine two");
    expect(saveDraftRequest.parse(draft({ findings: "Liver:\tnormal" })).findings).toBe("Liver: normal"); // a pasted tab is a space (the database refuses U+0009)
    expect(ok(saveDraftRequest, draft({ findings: `Bad${RLM}text` }))).toBe(false);
    expect(ok(saveDraftRequest, draft({ findings: "a\u0000b" }))).toBe(false);
    expect(ok(saveDraftRequest, draft({ impression: 5 }))).toBe(false);
    expect(ok(saveDraftRequest, draft({ impression: "x".repeat(2001) }))).toBe(false);
    expect(ok(saveDraftRequest, draft({ impression: "x".repeat(2000) }))).toBe(true);
    expect(ok(saveDraftRequest, draft({ findings: "x".repeat(8001) }))).toBe(false);
  });
  it("refuses a status, a version number, a releaser or anything unknown", () => {
    for (const k of ["status", "versionNo", "releasedBy", "accession"]) expect(unrecognised(saveDraftRequest, draft({ [k]: 1 }))).toBe(true);
    expect(unrecognised(releaseRequest, { version: 1, critical: true })).toBe(true);
  });
  it("an amendment needs a reason and no empty section", () => {
    const a = draft({ reason: "Laterality corrected" });
    expect(ok(amendRequest, a)).toBe(true);
    expect(ok(amendRequest, { ...a, reason: "no" })).toBe(false);
    for (const k of ["technique", "findings", "impression"]) expect(ok(amendRequest, { ...a, [k]: "  " })).toBe(false);
  });
});

describe("shared critical requests and params", () => {
  it("reuse the lab's shapes", () => {
    expect(ok(criticalSearchRequest, { status: "overdue" })).toBe(true);
    expect(ok(criticalSearchRequest, { status: "pending" })).toBe(false);
    expect(ok(communicationRequest, { toName: "Dr Rao", toRole: "Ordering doctor", how: "PHONE", readBack: true })).toBe(true);
    expect(ok(communicationRequest, { toName: "Dr Rao", toRole: "Ordering doctor", how: "PHONE", readBack: false })).toBe(false);
  });
  it("params are UUIDs only", () => {
    expect(ok(bookingIdParams, { id: ID(1) })).toBe(true);
    expect(ok(bookingIdParams, { id: "1; drop table" })).toBe(false);
    expect(ok(downtimeParams, { id: ID(1), downtimeId: ID(2) })).toBe(true);
    expect(ok(downtimeParams, { id: ID(1) })).toBe(false);
  });
});
