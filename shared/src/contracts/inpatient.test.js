import { describe, expect, it } from "vitest";
import {
  admissionIdParams,
  admissionSearchRequest,
  allotBedRequest,
  blockBedRequest,
  boardQuery,
  cancelInpatientAdmissionRequest,
  cancelTransferRequest,
  censusQuery,
  cleaningDoneRequest,
  consentParams,
  consentRequest,
  depositWaiverPayload,
  depositWaiverRequest,
  estimateRequest,
  holdTransferBedRequest,
  receivePatientRequest,
  receiveTransferRequest,
  releaseReservationRequest,
  releaseTransferBedRequest,
  requestTransferRequest,
  reserveBedRequest,
  startAdmissionRequest,
  startCleaningRequest,
  toCleanQuery,
  transferSearchRequest,
  undoAllotmentRequest,
  unblockBedRequest,
  unitIdParams,
  voidConsentRequest,
  wristbandPrintRequest,
} from "./inpatient.js";
import { depositSearchRequest, proposeDepositRefundRequest, proposeRefundBody, takeDepositRequest } from "./billing-deposits.js";

const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const RLM = String.fromCharCode(0x200f);
const ZWSP = String.fromCharCode(0x200b);
const ok = (schema, v) => schema.safeParse(v).success;
const unrecognised = (schema, v) => {
  const r = schema.safeParse(v);
  return !r.success && JSON.stringify(r.error.issues).includes("unrecognized_keys");
};
const HOSTILE_TEXT = [`Reason${RLM}`, `Reason${ZWSP}`, "Re\u0000ason", "ab", "   ", "", null, 5, {}, "x".repeat(301)];

describe("params and empty bodies", () => {
  it("need real ids and nothing else", () => {
    for (const s of [admissionIdParams, unitIdParams]) {
      const key = s === unitIdParams ? "unitId" : "id";
      expect(ok(s, { [key]: ID(1) })).toBe(true);
      expect(ok(s, { [key]: "1" })).toBe(false);
      expect(unrecognised(s, { [key]: ID(1), extra: 1 })).toBe(true);
    }
    expect(ok(consentParams, { id: ID(1), consentId: ID(2) })).toBe(true);
    expect(ok(consentParams, { id: ID(1) })).toBe(false);
    expect(ok(releaseReservationRequest, {})).toBe(true);
    expect(unrecognised(releaseReservationRequest, { reason: "x" })).toBe(true);
    for (const q of [censusQuery, toCleanQuery]) expect(unrecognised(q, { name: "Ravi" })).toBe(true);
  });
});

describe("startAdmissionRequest", () => {
  it("defaults the payer, department and consultant to null", () => {
    expect(startAdmissionRequest.parse({ admissionRequestId: ID(1) })).toEqual({ admissionRequestId: ID(1), payer: null, departmentId: null, consultantStaffId: null });
    expect(ok(startAdmissionRequest, { admissionRequestId: ID(1), payer: { kind: "PANEL", priceListId: ID(2), reference: "POL-1" } })).toBe(true);
  });
  it("refuses a bad id, a typed status, an IP number, a price or a payer kind", () => {
    expect(ok(startAdmissionRequest, {})).toBe(false);
    expect(ok(startAdmissionRequest, { admissionRequestId: "x" })).toBe(false);
    for (const k of ["status", "admissionNo", "pricePaise", "patientId", "encounterId", "isEmergency"]) expect(unrecognised(startAdmissionRequest, { admissionRequestId: ID(1), [k]: 1 }), k).toBe(true);
    expect(ok(startAdmissionRequest, { admissionRequestId: ID(1), payer: { kind: "FREE" } })).toBe(false);
    expect(ok(startAdmissionRequest, { admissionRequestId: ID(1), payer: { kind: "PANEL", priceListId: ID(2) } })).toBe(false);
  });
});

describe("estimateRequest", () => {
  const base = { bedClass: "PRIVATE", expectedDays: 3 };
  it("accepts 1 to 60 days and defaults the extras", () => {
    expect(estimateRequest.parse(base).extras).toEqual([]);
    expect(ok(estimateRequest, { ...base, expectedDays: 1 })).toBe(true);
    expect(ok(estimateRequest, { ...base, expectedDays: 60 })).toBe(true);
    expect(ok(estimateRequest, { ...base, extras: [{ serviceId: ID(1), quantity: 2 }] })).toBe(true);
  });
  it("refuses hostile days and quantities", () => {
    for (const expectedDays of [0, 61, -1, 1.5, "3", null, NaN, Infinity]) expect(ok(estimateRequest, { ...base, expectedDays }), String(expectedDays)).toBe(false);
    for (const quantity of [0, 100, -1, 1.5, "1", null, NaN]) expect(ok(estimateRequest, { ...base, extras: [{ serviceId: ID(1), quantity }] }), String(quantity)).toBe(false);
  });
  it("refuses a typed price at every level, a bad class, a repeated service and too many extras", () => {
    for (const k of ["pricePaise", "totalPaise", "lines", "unitPricePaise"]) expect(unrecognised(estimateRequest, { ...base, [k]: 1 }), k).toBe(true);
    expect(unrecognised(estimateRequest, { ...base, extras: [{ serviceId: ID(1), quantity: 1, pricePaise: 5 }] })).toBe(true);
    for (const bedClass of ["VIP", "private", "", null]) expect(ok(estimateRequest, { ...base, bedClass })).toBe(false);
    expect(ok(estimateRequest, { ...base, extras: [{ serviceId: ID(1), quantity: 1 }, { serviceId: ID(1), quantity: 2 }] })).toBe(false);
    expect(ok(estimateRequest, { ...base, extras: Array.from({ length: 31 }, (_, i) => ({ serviceId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, quantity: 1 })) })).toBe(false);
  });
});

describe("consentRequest", () => {
  const patient = { formNo: "GC-1042", signer: { kind: "PATIENT" }, language: "HINDI", signedAt: "2026-12-18T05:00:00Z" };
  const relative = { kind: "RELATIVE", name: "Sunita Bisht", relationship: "Wife", phone: "+91 98765 43210" };
  it("accepts the patient or a relative (phone normalised)", () => {
    expect(ok(consentRequest, patient)).toBe(true);
    expect(consentRequest.parse({ ...patient, signer: relative }).signer.phone).toBe("9876543210");
  });
  it("needs a name, relationship and phone for a relative, and nothing extra for the patient", () => {
    for (const k of ["name", "relationship", "phone"]) {
      const { [k]: _gone, ...rest } = relative;
      expect(ok(consentRequest, { ...patient, signer: rest }), k).toBe(false);
    }
    expect(unrecognised(consentRequest, { ...patient, signer: { kind: "PATIENT", name: "X" } })).toBe(true);
    expect(ok(consentRequest, { ...patient, signer: { ...relative, phone: "12345" } })).toBe(false);
    expect(ok(consentRequest, { ...patient, signer: { ...relative, name: `Sunita${RLM}` } })).toBe(false);
  });
  it("refuses a hostile form number, language and time", () => {
    for (const formNo of ["", "=SUM(A1)", `GC${RLM}1`, "x".repeat(31), null, 5]) expect(ok(consentRequest, { ...patient, formNo }), String(formNo)).toBe(false);
    for (const language of ["Klingon", "hindi", null]) expect(ok(consentRequest, { ...patient, language })).toBe(false);
    for (const signedAt of ["2026-12-18", "yesterday", "2026-12-18T05:00:00", 5, null]) expect(ok(consentRequest, { ...patient, signedAt }), String(signedAt)).toBe(false);
    for (const k of ["kind", "recordedBy", "voidedAt"]) expect(unrecognised(consentRequest, { ...patient, [k]: 1 }), k).toBe(true);
  });
});

describe("reasons on every state change", () => {
  const withReason = [
    [voidConsentRequest, {}],
    [undoAllotmentRequest, { version: 1 }],
    [cancelInpatientAdmissionRequest, { version: 1 }],
    [depositWaiverRequest, { version: 1 }],
    [cancelTransferRequest, { version: 1 }],
    [blockBedRequest, { version: 1 }],
  ];
  it("accept a reason and refuse hostile ones", () => {
    for (const [schema, rest] of withReason) {
      expect(ok(schema, { ...rest, reason: "Maintenance of the oxygen line" })).toBe(true);
      for (const reason of HOSTILE_TEXT) expect(ok(schema, { ...rest, reason }), JSON.stringify(reason)).toBe(false);
      expect(ok(schema, rest)).toBe(false);
    }
  });
  it("refuse unknown keys such as an amount on a waiver", () => {
    expect(unrecognised(depositWaiverRequest, { version: 1, reason: "Poor family", amountPaise: 100 })).toBe(true);
    expect(unrecognised(depositWaiverRequest, { version: 1, reason: "Poor family", shortByPaise: 100 })).toBe(true);
    expect(unrecognised(blockBedRequest, { version: 1, reason: "Leak", state: "BLOCKED" })).toBe(true);
  });
  it("refuse a hostile version", () => {
    for (const version of [-1, 1.5, "1", null, undefined, 2 ** 31]) expect(ok(cancelTransferRequest, { version, reason: "No longer needed" }), String(version)).toBe(false);
    for (const s of [unblockBedRequest, startCleaningRequest, cleaningDoneRequest, releaseTransferBedRequest]) {
      expect(ok(s, { version: 3 })).toBe(true);
      expect(ok(s, {})).toBe(false);
      expect(unrecognised(s, { version: 3, state: "VACANT_CLEAN" })).toBe(true);
    }
  });
});

describe("reserve, allot and wristband", () => {
  it("reserve takes only a bed id", () => {
    expect(ok(reserveBedRequest, { bedId: ID(1) })).toBe(true);
    expect(ok(reserveBedRequest, { bedId: "MW-01" })).toBe(false);
    expect(unrecognised(reserveBedRequest, { bedId: ID(1), expiresAt: "2030-01-01T00:00:00Z" })).toBe(true);
  });
  it("allot defaults the class reason to null and refuses a stray state", () => {
    expect(allotBedRequest.parse({ bedId: ID(1), version: 2 }).classDifferenceReason).toBeNull();
    expect(ok(allotBedRequest, { bedId: ID(1), version: 2, classDifferenceReason: "Private room not available; patient agreed to general ward" })).toBe(true);
    for (const classDifferenceReason of [`x${RLM}y`, "ab", "x".repeat(301)]) expect(ok(allotBedRequest, { bedId: ID(1), version: 2, classDifferenceReason })).toBe(false);
    for (const k of ["state", "stayStartedAt", "bedClassId", "admissionId"]) expect(unrecognised(allotBedRequest, { bedId: ID(1), version: 2, [k]: 1 }), k).toBe(true);
    expect(holdTransferBedRequest.parse({ bedId: ID(1), version: 0 }).classDifferenceReason).toBeNull();
  });
  it("wristband reason is optional text", () => {
    expect(wristbandPrintRequest.parse({}).reason).toBeNull();
    expect(wristbandPrintRequest.parse({ reason: "Band torn" }).reason).toBe("Band torn");
    expect(ok(wristbandPrintRequest, { reason: `Band${ZWSP}` })).toBe(false);
    expect(unrecognised(wristbandPrintRequest, { kind: "REPRINT" })).toBe(true);
  });
});

describe("receivePatientRequest (initial nursing assessment)", () => {
  const assessment = {
    temperature: { value: 37.2, unit: "C" },
    pulse: 80,
    systolic: 120,
    diastolic: 80,
    respiratoryRate: 18,
    spo2: 98,
    pain: 2,
    consciousness: "ALERT",
    mobility: "ASSISTED",
    fallRisk: "HIGH",
    pressureRisk: "LOW",
    diet: "NORMAL",
    identityChecked: true,
    allergiesReviewed: true,
  };
  const body = (over = {}) => ({ version: 1, assessment: { ...assessment, ...over } });
  it("accepts a full assessment and defaults notes to null", () => {
    const a = receivePatientRequest.parse(body()).assessment;
    expect(a.dietNote).toBeNull();
    expect(a.belongings).toBeNull();
  });
  it("accepts some vitals missing but not all", () => {
    expect(ok(receivePatientRequest, body({ temperature: null, respiratoryRate: null, pain: null }))).toBe(true);
    expect(ok(receivePatientRequest, body({ temperature: null, pulse: null, systolic: null, diastolic: null, respiratoryRate: null, spo2: null }))).toBe(false);
  });
  it("keeps the blood pressure a pair with the diastolic lower", () => {
    expect(ok(receivePatientRequest, body({ diastolic: null }))).toBe(false);
    expect(ok(receivePatientRequest, body({ systolic: 80, diastolic: 80 }))).toBe(false);
  });
  it("holds every vital to its limits", () => {
    for (const [k, v] of [["pulse", 19], ["pulse", 301], ["spo2", 39], ["spo2", 101], ["respiratoryRate", 3], ["respiratoryRate", 81], ["pain", -1], ["pain", 11], ["pain", 2.5], ["pain", "2"], ["pulse", NaN], ["pulse", Infinity], ["systolic", 39]]) {
      expect(ok(receivePatientRequest, body({ [k]: v })), `${k} ${v}`).toBe(false);
    }
    for (const [k, v] of [["pain", 0], ["pain", 10], ["respiratoryRate", 4], ["respiratoryRate", 80]]) expect(ok(receivePatientRequest, body({ [k]: v })), `${k} ${v}`).toBe(true);
    expect(ok(receivePatientRequest, body({ temperature: { value: 99, unit: "C" } }))).toBe(false);
  });
  it("needs a note for a special diet and none otherwise", () => {
    expect(ok(receivePatientRequest, body({ diet: "SPECIAL" }))).toBe(false);
    expect(ok(receivePatientRequest, body({ diet: "SPECIAL", dietNote: "Diabetic, low salt" }))).toBe(true);
    expect(ok(receivePatientRequest, body({ diet: "NIL_BY_MOUTH", dietNote: "Surgery in the morning" }))).toBe(false);
  });
  it("refuses a bad enum, a non-boolean check and unknown keys; false is left for the server to refuse", () => {
    for (const [k, v] of [["consciousness", "ASLEEP"], ["mobility", "RUNNING"], ["fallRisk", "MEDIUM"], ["pressureRisk", "high"], ["diet", "KETO"], ["identityChecked", "true"], ["identityChecked", 1], ["identityChecked", null], ["allergiesReviewed", undefined]]) {
      expect(ok(receivePatientRequest, body({ [k]: v })), `${k} ${v}`).toBe(false);
    }
    expect(ok(receivePatientRequest, body({ identityChecked: false }))).toBe(true);
    expect(unrecognised(receivePatientRequest, body({ flags: {} }))).toBe(true);
    expect(unrecognised(receivePatientRequest, { ...body(), wardArrivedAt: "2026-12-18T05:00:00Z" })).toBe(true);
    expect(ok(receivePatientRequest, body({ belongings: `Watch${RLM}` }))).toBe(false);
  });
});

describe("transfers", () => {
  const base = { wardType: "ICU", reason: "Needs ventilator support", urgency: "URGENT" };
  it("accept a request with or without a ward", () => {
    expect(requestTransferRequest.parse(base).unitId).toBeNull();
    expect(ok(requestTransferRequest, { ...base, unitId: ID(3) })).toBe(true);
  });
  it("refuse a bad type, urgency, ward id and hostile reason", () => {
    expect(ok(requestTransferRequest, { ...base, wardType: "LOUNGE" })).toBe(false);
    expect(ok(requestTransferRequest, { ...base, urgency: "NOW" })).toBe(false);
    expect(ok(requestTransferRequest, { ...base, unitId: "icu" })).toBe(false);
    for (const reason of HOSTILE_TEXT) expect(ok(requestTransferRequest, { ...base, reason }), JSON.stringify(reason)).toBe(false);
    for (const k of ["status", "bedId", "admissionId", "requestedBy"]) expect(unrecognised(requestTransferRequest, { ...base, [k]: 1 }), k).toBe(true);
  });
  it("receive needs a boolean wristband check", () => {
    expect(ok(receiveTransferRequest, { version: 1, wristbandChecked: true })).toBe(true);
    expect(ok(receiveTransferRequest, { version: 1, wristbandChecked: false })).toBe(true);
    expect(ok(receiveTransferRequest, { version: 1, wristbandChecked: "yes" })).toBe(false);
    expect(ok(receiveTransferRequest, { version: 1 })).toBe(false);
  });
});

describe("searches and queries", () => {
  it("admission search is all optional and strict", () => {
    expect(ok(admissionSearchRequest, {})).toBe(true);
    expect(ok(admissionSearchRequest, { statuses: ["IN_WARD"], unitId: ID(1), departmentId: ID(2), text: "IP-2627-000001" })).toBe(true);
    for (const statuses of [["DISCHARGED"], "IN_WARD", [1], ["STARTED", "ALLOTTED", "IN_WARD", "CANCELLED", "ENDED", "STARTED"]]) expect(ok(admissionSearchRequest, { statuses })).toBe(false);
    for (const text of ["a", `Ravi${RLM}`, "x".repeat(61), 5]) expect(ok(admissionSearchRequest, { text }), String(text)).toBe(false);
    for (const k of ["uhid", "name", "patientId"]) expect(unrecognised(admissionSearchRequest, { [k]: "x" }), k).toBe(true);
  });
  it("transfer search defaults to the live statuses", () => {
    expect(transferSearchRequest.parse({}).statuses).toEqual(["REQUESTED", "BED_HELD"]);
    expect(ok(transferSearchRequest, { statuses: [] })).toBe(false);
    expect(ok(transferSearchRequest, { statuses: ["PENDING"] })).toBe(false);
  });
  it("board query takes ids and enums only", () => {
    expect(ok(boardQuery, {})).toBe(true);
    expect(ok(boardQuery, { unitId: ID(1), bedClass: "ICU", state: "VACANT_DIRTY", chooseFor: `admission:${ID(2)}` })).toBe(true);
    expect(boardQuery.parse({ chooseFor: `TRANSFER:${ID(2)}`.replace("TRANSFER", "transfer") }).chooseFor).toBe(`transfer:${ID(2)}`);
    for (const q of [{ state: "FREE" }, { bedClass: "icu" }, { unitId: "MW" }, { chooseFor: "admission:1" }, { chooseFor: `bed:${ID(2)}` }, { patientName: "Ravi" }]) expect(ok(boardQuery, q), JSON.stringify(q)).toBe(false);
  });
});

describe("depositWaiverPayload", () => {
  const payload = { admissionId: ID(1), admissionNo: "IP-2627-000001", patient: { id: ID(2), uhid: "48219937010", fullName: "Rakesh Bisht" }, bedClass: "PRIVATE", className: "Private", minimumPaise: 2_000_000, depositedPaise: 500_000, shortByPaise: 1_500_000, reason: "Family arranging funds" };
  it("accepts what the approval shows and refuses floats, a zero shortfall and extra keys", () => {
    expect(ok(depositWaiverPayload, payload)).toBe(true);
    expect(ok(depositWaiverPayload, { ...payload, shortByPaise: 0 })).toBe(false);
    expect(ok(depositWaiverPayload, { ...payload, depositedPaise: 1.5 })).toBe(false);
    expect(ok(depositWaiverPayload, { ...payload, minimumPaise: -1 })).toBe(false);
    expect(unrecognised(depositWaiverPayload, { ...payload, phone: "9876543210" })).toBe(true);
  });
});

describe("takeDepositRequest", () => {
  const base = { admissionId: ID(1), amountPaise: 500_000, mode: "CASH" };
  it("accepts cash without a reference and card or UPI with one", () => {
    expect(takeDepositRequest.parse(base).reference).toBeNull();
    expect(ok(takeDepositRequest, { ...base, mode: "UPI", reference: "UPI123456" })).toBe(true);
    expect(ok(takeDepositRequest, { ...base, mode: "CARD" })).toBe(false);
    expect(ok(takeDepositRequest, { ...base, reference: "X1" })).toBe(false);
  });
  it("refuses hostile amounts: zero, negative, float, rupees as text, over the cap", () => {
    for (const amountPaise of [0, -1, 1.5, "5000", NaN, Infinity, null, 10_000_000_001]) expect(ok(takeDepositRequest, { ...base, amountPaise }), String(amountPaise)).toBe(false);
    expect(ok(takeDepositRequest, { ...base, amountPaise: 10_000_000_000 })).toBe(true);
    expect(ok(takeDepositRequest, { ...base, mode: "CHEQUE" })).toBe(false);
    expect(ok(takeDepositRequest, { ...base, mode: "UPI", reference: "=cmd" })).toBe(false);
  });
  it("refuses a typed receipt number, balance, minimum or session", () => {
    for (const k of ["number", "balancePaise", "minimumPaise", "sessionId", "kind", "receivedAt"]) expect(unrecognised(takeDepositRequest, { ...base, [k]: 1 }), k).toBe(true);
  });
});

describe("deposit search and the deposit refund", () => {
  it("search defaults lowOnly to false", () => {
    expect(depositSearchRequest.parse({}).lowOnly).toBe(false);
    expect(ok(depositSearchRequest, { text: "IP-2627-000001", lowOnly: true })).toBe(true);
    for (const lowOnly of ["yes", 1, null]) expect(ok(depositSearchRequest, { lowOnly })).toBe(false);
    expect(ok(depositSearchRequest, { text: "a" })).toBe(false);
  });
  it("refunds a whole deposit receipt, never a typed amount", () => {
    const r = { depositReceiptId: ID(1), reasonCode: "billing_error" };
    expect(proposeDepositRefundRequest.parse(r).reasonCode).toBe("BILLING_ERROR");
    expect(ok(proposeDepositRefundRequest, { ...r, reasonCode: "OTHER" })).toBe(false);
    expect(ok(proposeDepositRefundRequest, { ...r, reasonCode: "OTHER", note: "Admission cancelled by the family" })).toBe(true);
    for (const k of ["amountPaise", "chargeId", "admissionId"]) expect(unrecognised(proposeDepositRefundRequest, { ...r, [k]: 1 }), k).toBe(true);
  });
  it("proposeRefundBody takes a charge or a deposit receipt, never both or neither", () => {
    expect(ok(proposeRefundBody, { chargeId: ID(1), reasonCode: "NOT_SEEN" })).toBe(true);
    expect(ok(proposeRefundBody, { depositReceiptId: ID(1), reasonCode: "BILLING_ERROR" })).toBe(true);
    expect(ok(proposeRefundBody, { chargeId: ID(1), depositReceiptId: ID(2), reasonCode: "NOT_SEEN" })).toBe(false);
    expect(ok(proposeRefundBody, { reasonCode: "NOT_SEEN" })).toBe(false);
  });
});
