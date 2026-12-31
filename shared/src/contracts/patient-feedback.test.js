import { describe, expect, it } from "vitest";
import { feedbackToken, openAnswer, openRequest, submitAnswer, submitRequest } from "./patient-feedback.js";

const TOKEN = "Ab3-_".repeat(8) + "Ab3";
const bad = (schema, input) => expect(schema.safeParse(input).success, JSON.stringify(input)).toBe(false);
const ok = (schema, input) => {
  const r = schema.safeParse(input);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  return r.data;
};
const HOSTILE = [null, undefined, "", " ", 0, -1, 1.5, NaN, Infinity, "\u202e", "a\u0000b", [], {}, true, "\u200b", "<script>", "' OR 1=1 --"];

describe("the patient server's requests", () => {
  it("takes a 43-character base64url token and nothing else in the open call", () => {
    expect(TOKEN).toHaveLength(43);
    ok(openRequest, { token: TOKEN });
    for (const t of [TOKEN + "A", TOKEN.slice(1), TOKEN.slice(1) + "=", TOKEN.slice(1) + "+", TOKEN.slice(1) + "/", TOKEN.slice(1) + "\n", ...HOSTILE]) bad(openRequest, { token: t });
    for (const extra of [{ uhid: "x" }, { answers: {} }, { patientId: "x" }]) bad(openRequest, { token: TOKEN, ...extra });
    bad(openRequest, {});
  });
  it("takes the token and the answers in a submit, strictly", () => {
    ok(submitRequest, { token: TOKEN, answers: { overall: 5, aspects: { food: 4 } } });
    bad(submitRequest, { token: TOKEN });
    bad(submitRequest, { answers: { overall: 5 } });
    bad(submitRequest, { token: TOKEN, answers: { overall: 6 } });
    bad(submitRequest, { token: TOKEN, answers: { overall: 5, patientId: "x" } });
    bad(submitRequest, { token: TOKEN, answers: { overall: 5 }, source: "OPD_VISIT" });
    bad(submitRequest, { token: TOKEN, answers: { overall: 5, complaint: true } });
    for (const a of HOSTILE) bad(submitRequest, { token: TOKEN, answers: a });
  });
  it("never repeats the token in a message", () => {
    const r = feedbackToken.safeParse("SECRETSECRET");
    expect(JSON.stringify(r.error.issues)).not.toContain("SECRETSECRET");
    const r2 = submitRequest.safeParse({ token: "SECRETSECRET", answers: { overall: 9 } });
    expect(JSON.stringify(r2.error.issues)).not.toContain("SECRETSECRET");
  });
});

describe("the patient server's answers", () => {
  it("answers the state, the kind, the department, the dates and the aspects, never the patient", () => {
    const a = { state: "OPEN", kind: "OPD_VISIT", departmentName: "Medicine", serviceDate: "2026-12-23", expiresOn: "2027-01-06", aspects: [{ key: "doctorCare", label: "Doctor's care" }] };
    ok(openAnswer, a);
    expect(Object.keys(openAnswer.parse({ ...a, patientName: "x", uhid: "y", doctor: "z" })).sort()).toEqual(Object.keys(a).sort());
    bad(openAnswer, { ...a, state: "VOID" });
    bad(openAnswer, { ...a, aspects: [{ key: "speed", label: "x" }] });
  });
  it("answers the complaint number or null", () => {
    ok(submitAnswer, { complaintNumber: null });
    ok(submitAnswer, { complaintNumber: "CP-2627-000001" });
    bad(submitAnswer, {});
  });
});
