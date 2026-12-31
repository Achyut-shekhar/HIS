import { describe, expect, it } from "vitest";
import { createVisitRequest } from "./opd.js";
import {
  admissionRequestIdParams,
  admissionRequestsQuery,
  admittedRequest,
  cancelAdmissionRequest,
  followUpsQuery,
  putOutcomeRequest,
  referralsQuery,
} from "./outcome.js";

// Synthetic values only.
const ch = (...codes) => String.fromCharCode(...codes);
const ZWSP = ch(0x200b);
const RLM = ch(0x200f);
const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const errorsOf = (schema, value) => {
  const r = schema.safeParse(value);
  if (r.success) return null;
  const out = {};
  for (const i of r.error.issues) (out[i.path.join(".")] ??= []).push(i.message);
  return out;
};
const unrecognised = (schema, value) => {
  const r = schema.safeParse(value);
  return !r.success && r.error.issues.some((i) => i.code === "unrecognized_keys");
};
const referral = (over = {}) => ({ departmentId: ID(1), reason: "Needs a cardiology opinion", ...over });
const admission = (over = {}) => ({ departmentId: ID(1), consultantStaffId: ID(2), wardType: "GENERAL", urgency: "ROUTINE", diagnosisCode: "J18.9", ...over });

describe("putOutcomeRequest", () => {
  it("parses each kind with its own fields and a null note by default", () => {
    expect(putOutcomeRequest.parse({ version: 0, kind: "NONE" })).toEqual({ version: 0, kind: "NONE", note: null });
    expect(putOutcomeRequest.parse({ version: 1, kind: "FOLLOW_UP", followUpDate: "2026-12-23", note: "  review   BP " })).toEqual({
      version: 1,
      kind: "FOLLOW_UP",
      followUpDate: "2026-12-23",
      note: "review BP",
    });
    const r = putOutcomeRequest.parse({ version: 0, kind: "REFERRAL", referral: referral({ departmentId: ID(1).toUpperCase(), doctorStaffId: " " }) });
    expect(r.referral).toEqual({ departmentId: ID(1), doctorStaffId: null, reason: "Needs a cardiology opinion" });
    const a = putOutcomeRequest.parse({ version: 0, kind: "ADMISSION", admission: admission({ diagnosisCode: " j18.9 " }) });
    expect(a.admission).toEqual({ ...admission(), diagnosisCode: "J18.9", diagnosisText: null, note: null });
  });
  it("refuses an unknown or missing kind and a missing or bad version", () => {
    for (const kind of ["", "DISCHARGE", "none", null, 3, undefined]) expect(putOutcomeRequest.safeParse({ version: 0, kind }).success, String(kind)).toBe(false);
    for (const version of [-1, 1.5, "0", null, 2147483648, undefined]) expect(putOutcomeRequest.safeParse({ version, kind: "NONE" }).success, String(version)).toBe(false);
  });
  it("refuses fields of another kind and unknown keys", () => {
    expect(unrecognised(putOutcomeRequest, { version: 0, kind: "NONE", followUpDate: "2026-12-23" })).toBe(true);
    expect(unrecognised(putOutcomeRequest, { version: 0, kind: "FOLLOW_UP", followUpDate: "2026-12-23", referral: referral() })).toBe(true);
    expect(unrecognised(putOutcomeRequest, { version: 0, kind: "REFERRAL", referral: referral(), admission: admission() })).toBe(true);
    expect(unrecognised(putOutcomeRequest, { version: 0, kind: "NONE", referralId: ID(1) })).toBe(true);
    expect(unrecognised(putOutcomeRequest, { version: 0, kind: "REFERRAL", referral: referral({ status: "OPEN" }) })).toBe(true);
    expect(unrecognised(putOutcomeRequest, { version: 0, kind: "ADMISSION", admission: admission({ requestedAt: "2026-12-16T00:00:00Z" }) })).toBe(true);
    expect(unrecognised(putOutcomeRequest, { version: 0, kind: "ADMISSION", admission: admission({ amountPaise: 100 }) })).toBe(true);
  });
  it("refuses a follow-up without a real date", () => {
    expect(errorsOf(putOutcomeRequest, { version: 0, kind: "FOLLOW_UP" })).toHaveProperty("followUpDate");
    for (const d of ["", "2026-02-30", "2026-13-01", "23/12/2026", "2026-12-23T00:00:00Z", 20261223, null, "2026-12-23 ", "' OR 1=1"]) {
      expect(putOutcomeRequest.safeParse({ version: 0, kind: "FOLLOW_UP", followUpDate: d }).success, String(d)).toBe(false);
    }
  });
  it("refuses a referral without a department or a reason, and hostile text", () => {
    expect(errorsOf(putOutcomeRequest, { version: 0, kind: "REFERRAL" })).toHaveProperty("referral");
    expect(errorsOf(putOutcomeRequest, { version: 0, kind: "REFERRAL", referral: referral({ departmentId: "x" }) })).toHaveProperty(["referral.departmentId"]);
    expect(errorsOf(putOutcomeRequest, { version: 0, kind: "REFERRAL", referral: referral({ doctorStaffId: "x" }) })).toHaveProperty(["referral.doctorStaffId"]);
    for (const reason of ["", " ", "ab", `a${ZWSP}bc`, `abc${RLM}`, "a\u0000bc", "x".repeat(501), null, 5]) {
      expect(errorsOf(putOutcomeRequest, { version: 0, kind: "REFERRAL", referral: referral({ reason }) }), String(reason)).toHaveProperty(["referral.reason"]);
    }
    expect(putOutcomeRequest.safeParse({ version: 0, kind: "REFERRAL", referral: referral({ reason: "x".repeat(500) }) }).success).toBe(true);
  });
  it("refuses an admission with an unknown ward type or urgency, or no provisional diagnosis", () => {
    expect(errorsOf(putOutcomeRequest, { version: 0, kind: "ADMISSION", admission: admission({ wardType: "VIP", urgency: "EMERGENCY" }) })).toEqual({
      "admission.wardType": ["Choose the ward type"],
      "admission.urgency": ["Choose Routine or Urgent"],
    });
    expect(errorsOf(putOutcomeRequest, { version: 0, kind: "ADMISSION", admission: admission({ diagnosisCode: null }) })).toHaveProperty(["admission.diagnosisCode"]);
    expect(putOutcomeRequest.safeParse({ version: 0, kind: "ADMISSION", admission: admission({ diagnosisCode: null, diagnosisText: "Community acquired pneumonia" }) }).success).toBe(true);
    for (const diagnosisCode of ["J189", "jj18", "J18.999", "1J8", "'; DROP", `J18${ZWSP}.9`]) {
      expect(putOutcomeRequest.safeParse({ version: 0, kind: "ADMISSION", admission: admission({ diagnosisCode }) }).success, diagnosisCode).toBe(false);
    }
    for (const diagnosisText of ["ab", `pneu${ZWSP}monia`, "x".repeat(201)]) {
      expect(putOutcomeRequest.safeParse({ version: 0, kind: "ADMISSION", admission: admission({ diagnosisCode: null, diagnosisText }) }).success, diagnosisText).toBe(false);
    }
    expect(errorsOf(putOutcomeRequest, { version: 0, kind: "ADMISSION", admission: admission({ consultantStaffId: "x" }) })).toHaveProperty(["admission.consultantStaffId"]);
  });
  it("refuses a hostile note", () => {
    for (const note of ["ab", `abc${ZWSP}`, "x".repeat(501), 5, {}]) {
      expect(errorsOf(putOutcomeRequest, { version: 0, kind: "NONE", note }), String(note)).toHaveProperty("note");
    }
  });
});

describe("queries and params", () => {
  it("follow-ups take an optional real date and nothing else", () => {
    expect(followUpsQuery.parse({})).toEqual({});
    expect(followUpsQuery.parse({ date: "2026-12-23" })).toEqual({ date: "2026-12-23" });
    expect(followUpsQuery.safeParse({ date: "2026-02-30" }).success).toBe(false);
    expect(unrecognised(followUpsQuery, { name: "x" })).toBe(true);
  });
  it("referrals and admission requests default to the open ones and refuse unknown statuses", () => {
    expect(referralsQuery.parse({})).toEqual({ status: "OPEN" });
    expect(referralsQuery.safeParse({ status: "DONE" }).success).toBe(false);
    expect(admissionRequestsQuery.parse({})).toEqual({ status: "REQUESTED" });
    expect(admissionRequestsQuery.parse({ status: "ADMITTED_EXTERNALLY" })).toEqual({ status: "ADMITTED_EXTERNALLY" });
    expect(admissionRequestsQuery.safeParse({ status: "requested" }).success).toBe(false);
    expect(unrecognised(admissionRequestsQuery, { patient: "x" })).toBe(true);
  });
  it("the admission request id is a UUID", () => {
    expect(admissionRequestIdParams.parse({ id: ID(1).toUpperCase() })).toEqual({ id: ID(1) });
    expect(admissionRequestIdParams.safeParse({ id: "1; DROP" }).success).toBe(false);
  });
});

describe("admitted and cancel", () => {
  it("admitted takes a version and an optional IP number of at most 30 characters", () => {
    expect(admittedRequest.parse({ version: 0 })).toEqual({ version: 0, externalIpNumber: null });
    expect(admittedRequest.parse({ version: 2, externalIpNumber: " IP / 2026  / 118 " })).toEqual({ version: 2, externalIpNumber: "IP / 2026 / 118" });
    expect(admittedRequest.parse({ version: 0, externalIpNumber: "  " }).externalIpNumber).toBeNull();
    for (const externalIpNumber of ["x".repeat(31), `IP${ZWSP}1`, 5]) expect(admittedRequest.safeParse({ version: 0, externalIpNumber }).success, String(externalIpNumber)).toBe(false);
    expect(admittedRequest.safeParse({ externalIpNumber: "1" }).success).toBe(false);
    expect(unrecognised(admittedRequest, { version: 0, status: "ADMITTED_EXTERNALLY" })).toBe(true);
  });
  it("cancel needs a version and a reason of 3 to 200 characters", () => {
    expect(cancelAdmissionRequest.parse({ version: 0, reason: " Patient  declined " })).toEqual({ version: 0, reason: "Patient declined" });
    for (const reason of ["", "ab", `abc${RLM}`, "x".repeat(201), null, undefined]) expect(cancelAdmissionRequest.safeParse({ version: 0, reason }).success, String(reason)).toBe(false);
    expect(unrecognised(cancelAdmissionRequest, { version: 0, reason: "declined", handledBy: ID(1) })).toBe(true);
  });
});

describe("createVisitRequest with a referral", () => {
  const base = { departmentId: ID(1), doctorStaffId: ID(2), serviceId: ID(3), visitType: "NEW", payer: { kind: "CASH" } };
  it("takes an optional referralId that is a UUID", () => {
    expect(createVisitRequest.parse(base).referralId).toBeUndefined();
    expect(createVisitRequest.parse({ ...base, referralId: ID(4).toUpperCase() }).referralId).toBe(ID(4));
    for (const referralId of ["x", 5, "", {}]) expect(createVisitRequest.safeParse({ ...base, referralId }).success, String(referralId)).toBe(false);
  });
});
