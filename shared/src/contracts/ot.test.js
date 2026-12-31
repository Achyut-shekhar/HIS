import { describe, expect, it } from "vitest";
import {
  addendumRequest,
  bookingIdParams,
  cancelBookingRequest,
  cancelItemUseRequest,
  caseIdParams,
  checkInRequest,
  checklistItems,
  closeCaseRequest,
  completeChecklistPhaseRequest,
  consentIdParams,
  createBookingRequest,
  createPacRequest,
  dayQuery,
  freeSlotsQuery,
  implantRegisterRequest,
  itemUseParams,
  procedureConsentRequest,
  recordItemUseRequest,
  rescheduleBookingRequest,
  saveAnaesthesiaRecordRequest,
  saveOperationNoteRequest,
  scheduleQuery,
  serialNumber,
  setCaseTimesRequest,
  signRecordRequest,
  storeItemSearchRequest,
  voidProcedureConsentRequest,
} from "./ot.js";

// Synthetic values only.
const ch = (...codes) => String.fromCharCode(...codes);
const RLM = ch(0x200f);
const NUL = ch(0);
const ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const ID2 = "4f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const T = "2026-12-20T10:00:00.000Z";
const ok = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(true);
const bad = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(false);
const TEXT_HOSTILE = [NUL, `abc${RLM}d`, "x".repeat(5000), 7, {}, [], true];
const ID_HOSTILE = ["", "1", "x", NUL, null, "../etc", `${ID}x`, 7, {}];

const BOOKING = {
  procedureServiceId: ID,
  procedureText: "Open reduction and fixation of the thigh bone",
  side: "LEFT",
  surgeonStaffId: ID,
  theatreId: ID2,
  startAt: T,
  durationMin: 120,
};
const PAC = { asaClass: "II", emergency: false, mallampati: 2, history: "Hypertension on treatment", fitness: "FIT", plannedAnaesthesia: "SPINAL" };

// Each request is tried with an unknown key, a blank/hostile value in every text field and a wrong type in every other.
function hostileEveryField(schema, valid, textFields = []) {
  ok(schema, valid);
  bad(schema, { ...valid, extra: 1 });
  bad(schema, { ...valid, price: 100 });
  bad(schema, null);
  bad(schema, "x");
  bad(schema, []);
  for (const f of textFields) for (const v of TEXT_HOSTILE) bad(schema, { ...valid, [f]: v });
  for (const f of Object.keys(valid)) bad(schema, { ...valid, [f]: { nested: "x" } });
}

describe("ids and queries", () => {
  it("accept UUIDs and dates only", () => {
    ok(bookingIdParams, { id: ID });
    ok(caseIdParams, { id: ID });
    ok(consentIdParams, { id: ID, consentId: ID2 });
    ok(itemUseParams, { id: ID, itemUseId: ID2 });
    for (const v of ID_HOSTILE) {
      bad(bookingIdParams, { id: v });
      bad(caseIdParams, { id: v });
      bad(consentIdParams, { id: ID, consentId: v });
      bad(itemUseParams, { id: ID, itemUseId: v });
    }
    bad(bookingIdParams, { id: ID, extra: 1 });
    ok(dayQuery, { date: "2026-12-20" });
    ok(scheduleQuery, { date: "2026-12-20", theatreId: ID });
    for (const d of ["2026-02-30", "20-12-2026", "", NUL, null, "2026-12-20T00:00:00Z"]) {
      bad(dayQuery, { date: d });
      bad(scheduleQuery, { date: d });
    }
    bad(scheduleQuery, { date: "2026-12-20", name: "A Patient" });
    ok(freeSlotsQuery, { date: "2026-12-20", theatreId: ID, durationMin: "90" });
    for (const d of ["14", "721", "x", "1.5", "", "-5"]) bad(freeSlotsQuery, { date: "2026-12-20", theatreId: ID, durationMin: d });
  });
});

describe("booking", () => {
  it("accepts the minimal and a full request", () => {
    ok(createBookingRequest, BOOKING);
    const full = createBookingRequest.parse({
      ...BOOKING,
      assistantText: "Dr Sharma",
      anaesthetistStaffId: ID2,
      plannedAnaesthesia: "GENERAL",
      implantsNeeded: [{ itemId: ID, quantity: 1 }, { itemId: ID2, quantity: 8 }],
      implantsNote: "Spare plate size",
      notes: "Diabetic",
    });
    expect(full.implantsNeeded).toHaveLength(2);
    const min = createBookingRequest.parse(BOOKING);
    expect(min).toMatchObject({ anaesthetistStaffId: null, plannedAnaesthesia: null, implantsNeeded: [], assistantText: null, notes: null });
  });
  it("refuses hostile values in every field", () => {
    hostileEveryField(createBookingRequest, BOOKING, ["procedureText", "assistantText", "implantsNote", "notes"]);
    for (const v of ID_HOSTILE) for (const f of ["procedureServiceId", "surgeonStaffId", "theatreId"]) bad(createBookingRequest, { ...BOOKING, [f]: v });
    for (const v of ["", "left", "BOTH", null, 1, NUL]) bad(createBookingRequest, { ...BOOKING, side: v });
    for (const v of [14, 721, 0, -1, 30.5, "60", null, NaN, Infinity]) bad(createBookingRequest, { ...BOOKING, durationMin: v });
    for (const d of [15, 720]) ok(createBookingRequest, { ...BOOKING, durationMin: d });
    for (const v of ["", "tomorrow", "2026-12-20", "2026-12-20T10:00:00", NUL, null, 0]) bad(createBookingRequest, { ...BOOKING, startAt: v });
    for (const v of ["SPINALL", "", 3, NUL]) bad(createBookingRequest, { ...BOOKING, plannedAnaesthesia: v });
    bad(createBookingRequest, { ...BOOKING, procedureText: "ab" });
    bad(createBookingRequest, { ...BOOKING, procedureText: "x".repeat(201) });
    bad(createBookingRequest, { ...BOOKING, implantsNeeded: [{ itemId: ID, quantity: 1, price: 5 }] });
    bad(createBookingRequest, { ...BOOKING, implantsNeeded: [{ itemId: ID, quantity: 0 }] });
    bad(createBookingRequest, { ...BOOKING, implantsNeeded: [{ itemId: ID, quantity: 21 }] });
    bad(createBookingRequest, { ...BOOKING, implantsNeeded: [{ itemId: ID, quantity: 1 }, { itemId: ID.toUpperCase(), quantity: 2 }] });
    bad(createBookingRequest, { ...BOOKING, implantsNeeded: Array.from({ length: 11 }, (_, i) => ({ itemId: `3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a${String(i).padStart(2, "0")}`, quantity: 1 })) });
    bad(createBookingRequest, { ...BOOKING, status: "CONFIRMED" });
    bad(createBookingRequest, { ...BOOKING, admissionId: ID });
  });
  it("reschedules and cancels with a version and a reason", () => {
    const resched = { version: 1, theatreId: ID, startAt: T, durationMin: 60, reason: "Surgeon unavailable" };
    hostileEveryField(rescheduleBookingRequest, resched, ["reason"]);
    for (const v of [-1, 1.5, 2_147_483_648, "1", null, undefined]) bad(rescheduleBookingRequest, { ...resched, version: v });
    bad(rescheduleBookingRequest, { ...resched, reason: "" });
    bad(rescheduleBookingRequest, { ...resched, reason: "no" });
    bad(rescheduleBookingRequest, { ...resched, durationMin: 5 });
    const cancel = { version: 0, reason: "Patient declined" };
    hostileEveryField(cancelBookingRequest, cancel, ["reason"]);
    bad(cancelBookingRequest, { version: 0 });
  });
});

describe("pre-anaesthetic check", () => {
  it("accepts a check and requires the conditions for fit with conditions", () => {
    ok(createPacRequest, PAC);
    ok(createPacRequest, { ...PAC, fitness: "FIT_WITH_CONDITIONS", conditions: "Continue the beta blocker" });
    bad(createPacRequest, { ...PAC, fitness: "FIT_WITH_CONDITIONS" });
    bad(createPacRequest, { ...PAC, fitness: "FIT_WITH_CONDITIONS", conditions: "  " });
    for (const f of ["NOT_FIT", "DEFERRED"]) ok(createPacRequest, { ...PAC, fitness: f });
  });
  it("refuses hostile values", () => {
    hostileEveryField(createPacRequest, PAC, ["history", "investigations", "airwayNotes", "fastingAdvice"]);
    for (const v of ["VI", "i", "", null, 2, NUL]) bad(createPacRequest, { ...PAC, asaClass: v });
    for (const v of [0, 5, 2.5, "2", null, NaN]) bad(createPacRequest, { ...PAC, mallampati: v });
    for (const v of ["yes", 1, null, undefined]) bad(createPacRequest, { ...PAC, emergency: v });
    for (const v of ["fit", "UNFIT", "", null]) bad(createPacRequest, { ...PAC, fitness: v });
    bad(createPacRequest, { ...PAC, plannedAnaesthesia: null });
    bad(createPacRequest, { ...PAC, history: "" });
    bad(createPacRequest, { ...PAC, history: "x".repeat(1001) });
    bad(createPacRequest, { ...PAC, signedBy: ID });
    bad(createPacRequest, { ...PAC, signedAt: T });
  });
});

describe("procedure consent", () => {
  const C = { formNo: "PC-1042", signer: { kind: "PATIENT" }, language: "HINDI", signedAt: T, anaesthesiaIncluded: true };
  it("accepts a patient or a relative", () => {
    ok(procedureConsentRequest, C);
    ok(procedureConsentRequest, { ...C, signer: { kind: "RELATIVE", name: "Meena Rawat", relationship: "Wife", phone: "9876543210" } });
  });
  it("refuses hostile values", () => {
    hostileEveryField(procedureConsentRequest, C, ["formNo"]);
    for (const v of [{}, { kind: "DOCTOR" }, { kind: "RELATIVE" }, { kind: "PATIENT", name: "X Y" }, { kind: "RELATIVE", name: "Meena Rawat", relationship: "Wife", phone: "123" }, { kind: "RELATIVE", name: NUL, relationship: "Wife", phone: "9876543210" }, null, "PATIENT"]) bad(procedureConsentRequest, { ...C, signer: v });
    for (const v of ["FRENCH", "", null]) bad(procedureConsentRequest, { ...C, language: v });
    for (const v of ["yes", 1, null, undefined]) bad(procedureConsentRequest, { ...C, anaesthesiaIncluded: v });
    for (const v of ["", "now", null]) bad(procedureConsentRequest, { ...C, signedAt: v });
    bad(procedureConsentRequest, { ...C, formNo: "" });
    bad(procedureConsentRequest, { ...C, formNo: "x".repeat(31) });
    hostileEveryField(voidProcedureConsentRequest, { reason: "Signed by the wrong person" }, ["reason"]);
  });
});

describe("check in and times", () => {
  it("takes a scan and nothing else", () => {
    ok(checkInRequest, { wristbandCode: "HIS2600000123" });
    expect(checkInRequest.parse({ wristbandCode: "  HIS2600000123 " }).wristbandCode).toBe("HIS2600000123");
    for (const v of ["", "  ", NUL, `a${RLM}`, "x".repeat(41), null, 7, {}]) bad(checkInRequest, { wristbandCode: v });
    bad(checkInRequest, {});
    bad(checkInRequest, { wristbandCode: "A1", override: true });
    bad(checkInRequest, { wristbandCode: "A1", patientId: ID });
  });
  it("sets times", () => {
    ok(setCaseTimesRequest, { version: 1, inOtAt: T });
    ok(setCaseTimesRequest, { version: 1, outOtAt: T, outTo: "WARD" });
    ok(setCaseTimesRequest, { version: 1, outOtAt: T, outTo: "OTHER", outToText: "Another hospital" });
    bad(setCaseTimesRequest, { version: 1 });
    bad(setCaseTimesRequest, { version: 1, outTo: "WARD" });
    bad(setCaseTimesRequest, { version: 1, outOtAt: T, outTo: "OTHER" });
    bad(setCaseTimesRequest, { version: 1, outOtAt: T, outTo: "HOME" });
    bad(setCaseTimesRequest, { inOtAt: T });
    bad(setCaseTimesRequest, { version: 1, inOtAt: T, status: "CLOSED" });
    for (const f of ["inOtAt", "anaesthesiaStartAt", "incisionAt", "closureAt", "anaesthesiaEndAt", "outOtAt"]) {
      for (const v of ["", "now", 0, null, "2026-12-20", NUL, "2026-12-20T10:00:00"]) bad(setCaseTimesRequest, { version: 1, [f]: v });
      ok(setCaseTimesRequest, { version: 1, [f]: T });
    }
  });
});

describe("checklist phase", () => {
  const full = (phase) => checklistItems(phase).map((i) => ({ code: i.code, answer: i.answers.find((a) => !i.reasonOn.includes(a)) }));
  it("accepts a complete phase", () => {
    for (const phase of ["SIGN_IN", "TIME_OUT", "SIGN_OUT"]) ok(completeChecklistPhaseRequest, { phase, items: full(phase) });
    const parsed = completeChecklistPhaseRequest.parse({ phase: "SIGN_IN", items: full("SIGN_IN") });
    expect(parsed.items[0].reason).toBeNull();
  });
  it("accepts a NO with a reason and refuses it without one", () => {
    const withNo = (reason) => full("SIGN_IN").map((a) => (a.code === "IDENTITY_CONFIRMED" ? { ...a, answer: "NO", ...(reason === undefined ? {} : { reason }) } : a));
    ok(completeChecklistPhaseRequest, { phase: "SIGN_IN", items: withNo("Consent form still being fetched") });
    for (const r of [undefined, null, "", "  ", "no"]) bad(completeChecklistPhaseRequest, { phase: "SIGN_IN", items: withNo(r) });
    bad(completeChecklistPhaseRequest, { phase: "SIGN_IN", items: full("SIGN_IN").map((a) => (a.code === "PULSE_OXIMETER" ? { ...a, reason: "extra" } : a)) });
  });
  it("refuses missing, duplicate, foreign and wrongly answered items", () => {
    const items = full("TIME_OUT");
    bad(completeChecklistPhaseRequest, { phase: "TIME_OUT", items: items.slice(1) });
    bad(completeChecklistPhaseRequest, { phase: "TIME_OUT", items: [] });
    bad(completeChecklistPhaseRequest, { phase: "TIME_OUT", items: [...items, items[0]] });
    bad(completeChecklistPhaseRequest, { phase: "TIME_OUT", items: full("SIGN_IN") });
    bad(completeChecklistPhaseRequest, { phase: "SIGN_IN", items });
    bad(completeChecklistPhaseRequest, { phase: "TIME_OUT", items: items.map((a) => (a.code === "ANTIBIOTIC_PROPHYLAXIS" ? { ...a, answer: "NO" } : a)) });
    for (const v of ["yes", "", null, 1, NUL, "MAYBE"]) bad(completeChecklistPhaseRequest, { phase: "TIME_OUT", items: items.map((a, i) => (i === 0 ? { ...a, answer: v } : a)) });
    for (const v of ["", "LUNCH", "sign_in", null, 1]) bad(completeChecklistPhaseRequest, { phase: v, items });
    for (const v of ["", "NOPE", null, NUL]) bad(completeChecklistPhaseRequest, { phase: "TIME_OUT", items: items.map((a, i) => (i === 0 ? { ...a, code: v } : a)) });
    bad(completeChecklistPhaseRequest, { phase: "TIME_OUT", items: items.map((a) => ({ ...a, by: ID })) });
    bad(completeChecklistPhaseRequest, { phase: "TIME_OUT", items, completedAt: T });
    bad(completeChecklistPhaseRequest, { phase: "TIME_OUT", items: "all" });
    bad(completeChecklistPhaseRequest, { phase: "TIME_OUT", items: Array.from({ length: 500 }, () => items[0]) });
    for (const r of [NUL, `a${RLM}b`, "x".repeat(300)]) bad(completeChecklistPhaseRequest, { phase: "SIGN_IN", items: full("SIGN_IN").map((a) => (a.code === "IDENTITY_CONFIRMED" ? { ...a, answer: "NO", reason: r } : a)) });
  });
});

describe("anaesthesia record and operation note", () => {
  const A = { version: 0, anaesthesiaType: "SPINAL", asaClass: "II" };
  const N = { version: 0 };
  it("accept a draft and refuse hostile values", () => {
    ok(saveAnaesthesiaRecordRequest, A);
    const parsed = saveAnaesthesiaRecordRequest.parse({ ...A, drugsAndDoses: "Bupivacaine heavy 3 ml", estimatedBloodLossMl: 300, events: "" });
    expect(parsed).toMatchObject({ estimatedBloodLossMl: 300, events: null, airwayDevice: null });
    hostileEveryField(saveAnaesthesiaRecordRequest, A, []);
    for (const f of ["airwayDevice", "drugsAndDoses", "fluidsAndBlood", "events"]) for (const v of TEXT_HOSTILE) bad(saveAnaesthesiaRecordRequest, { ...A, [f]: v });
    for (const v of ["", "ALL", null]) bad(saveAnaesthesiaRecordRequest, { ...A, anaesthesiaType: v });
    for (const v of ["", "VI", null]) bad(saveAnaesthesiaRecordRequest, { ...A, asaClass: v });
    for (const v of [-1, 20001, 1.5, "10", NaN, Infinity]) bad(saveAnaesthesiaRecordRequest, { ...A, estimatedBloodLossMl: v });
    for (const v of [0, 20000]) ok(saveAnaesthesiaRecordRequest, { ...A, estimatedBloodLossMl: v });
    bad(saveAnaesthesiaRecordRequest, { ...A, status: "SIGNED" });
    bad(saveAnaesthesiaRecordRequest, { ...A, signedBy: ID });
    bad(saveAnaesthesiaRecordRequest, { anaesthesiaType: "SPINAL", asaClass: "II" });

    ok(saveOperationNoteRequest, N);
    ok(saveOperationNoteRequest, { ...N, procedureServiceId: ID, procedureText: "ORIF femur", side: "LEFT", findings: "Fracture", steps: "x".repeat(4000), estimatedBloodLossMl: 200 });
    hostileEveryField(saveOperationNoteRequest, N, []);
    for (const f of ["procedureText", "findings", "steps", "specimens", "complications", "postOpInstructions"]) for (const v of TEXT_HOSTILE) bad(saveOperationNoteRequest, { ...N, [f]: v });
    bad(saveOperationNoteRequest, { ...N, steps: "x".repeat(4001) });
    bad(saveOperationNoteRequest, { ...N, implants: [] });
    bad(saveOperationNoteRequest, { ...N, status: "SIGNED" });
    bad(saveOperationNoteRequest, { ...N, side: "UP" });
    for (const v of ID_HOSTILE.filter((x) => x !== null)) bad(saveOperationNoteRequest, { ...N, procedureServiceId: v });
  });
  it("sign, addendum and close carry only what they should", () => {
    ok(signRecordRequest, { version: 3 });
    ok(closeCaseRequest, { version: 3 });
    for (const r of [signRecordRequest, closeCaseRequest]) {
      bad(r, {});
      bad(r, { version: -1 });
      bad(r, { version: 1, extra: 1 });
      bad(r, { version: "1" });
    }
    hostileEveryField(addendumRequest, { text: "Blood loss corrected to 250 ml" }, ["text"]);
    bad(addendumRequest, { text: "x".repeat(1001) });
    bad(addendumRequest, { text: "" });
  });
});

describe("items used", () => {
  const U = { itemId: ID, units: 2 };
  it("accepts the record of a use", () => {
    expect(recordItemUseRequest.parse(U)).toEqual({ itemId: ID, batchId: null, units: 2, serialNo: null });
    ok(recordItemUseRequest, { ...U, batchId: ID2 });
    expect(recordItemUseRequest.parse({ itemId: ID, units: 1, serialNo: " sn-0042/a " }).serialNo).toBe("SN-0042/A");
  });
  it("refuses hostile values and any price", () => {
    hostileEveryField(recordItemUseRequest, U, []);
    for (const v of [0, 1000, -1, 1.5, "2", null, NaN, Infinity]) bad(recordItemUseRequest, { ...U, units: v });
    for (const v of [1, 999]) ok(recordItemUseRequest, { ...U, units: v });
    for (const v of ID_HOSTILE) {
      bad(recordItemUseRequest, { ...U, itemId: v });
      if (v !== null) bad(recordItemUseRequest, { ...U, batchId: v });
    }
    for (const v of ["", "  ", "SN 1", "SN\n1", `SN${RLM}1`, NUL, "x".repeat(61), "-SN1", "SN#1", "SN;DROP", 12, {}]) bad(recordItemUseRequest, { ...U, serialNo: v });
    bad(recordItemUseRequest, { ...U, unitPrice: 100 });
    bad(recordItemUseRequest, { ...U, mrpPaise: 100 });
    bad(recordItemUseRequest, { ...U, status: "ACTIVE" });
    expect(serialNumber.safeParse("a".repeat(60)).success).toBe(true);
    hostileEveryField(cancelItemUseRequest, { reason: "Opened and not used" }, ["reason"]);
  });
  it("searches the store by text and kind", () => {
    ok(storeItemSearchRequest, { q: "suture" });
    ok(storeItemSearchRequest, { q: "suture", kind: "CONSUMABLE" });
    for (const v of ["", "a", NUL, `ab${RLM}`, "x".repeat(61), 7, null]) bad(storeItemSearchRequest, { q: v });
    for (const v of ["TOY", "", null]) bad(storeItemSearchRequest, { q: "suture", kind: v });
    bad(storeItemSearchRequest, { q: "suture", batchId: ID });
  });
});

describe("implant register search", () => {
  it("accepts filters and refuses hostile ones", () => {
    ok(implantRegisterRequest, {});
    ok(implantRegisterRequest, { itemId: ID, serialNo: "sn-1", from: "2026-12-01", to: "2026-12-19", cursor: "abc" });
    bad(implantRegisterRequest, { from: "2026-12-19", to: "2026-12-01" });
    for (const v of ["2026-13-01", "x", NUL, null, "2026-12-01T00:00:00Z"]) {
      bad(implantRegisterRequest, { from: v });
      bad(implantRegisterRequest, { to: v });
    }
    for (const v of ID_HOSTILE) bad(implantRegisterRequest, { itemId: v });
    for (const v of ["", "a b", NUL, "x".repeat(61)]) bad(implantRegisterRequest, { serialNo: v });
    bad(implantRegisterRequest, { cursor: "x".repeat(101) });
    bad(implantRegisterRequest, { patientName: "A B" });
    bad(implantRegisterRequest, { uhid: "HIS26" });
  });
});
