import { describe, expect, it } from "vitest";
import {
  cancelPrescriptionRequest,
  checkPrescriptionRequest,
  formularyQuery,
  MAX_PRESCRIPTION_LINES,
  prescriptionIdParams,
  signPrescriptionRequest,
} from "./prescriptions.js";

// Synthetic values only.
const ch = (...codes) => String.fromCharCode(...codes);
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
const line = (over = {}) => ({ itemId: ID(1), dose: 500, doseUnit: "MG", route: "ORAL", frequency: "TDS", durationDays: 3, ...over });

describe("checkPrescriptionRequest", () => {
  it("parses a line, lower-casing the id, collapsing instructions, blank instructions are null", () => {
    const out = checkPrescriptionRequest.parse({ lines: [line({ itemId: ID(1).toUpperCase(), instructions: "  after   food " }), line({ instructions: "  " })] });
    expect(out.lines[0]).toEqual(line({ instructions: "after food" }));
    expect(out.lines[1].instructions).toBeNull();
    expect(checkPrescriptionRequest.parse({ lines: [line()] }).lines[0].instructions).toBeNull();
  });
  it("takes 1 to 20 lines", () => {
    expect(errorsOf(checkPrescriptionRequest, { lines: [] })).toEqual({ lines: ["Add at least one drug"] });
    expect(errorsOf(checkPrescriptionRequest, {})).toHaveProperty("lines");
    expect(errorsOf(checkPrescriptionRequest, { lines: Array.from({ length: MAX_PRESCRIPTION_LINES + 1 }, () => line()) })).toHaveProperty("lines");
    expect(checkPrescriptionRequest.safeParse({ lines: Array.from({ length: MAX_PRESCRIPTION_LINES }, () => line()) }).success).toBe(true);
  });
  it("refuses a hostile dose: zero, negative, too small, too many places, text, NaN, huge", () => {
    for (const dose of [0, -1, 0.0001, 1.2345, "500", NaN, Infinity, 100001, null, [], {}]) {
      expect(errorsOf(checkPrescriptionRequest, { lines: [line({ dose })] }), String(dose)).toHaveProperty(["lines.0.dose"]);
    }
    expect(checkPrescriptionRequest.safeParse({ lines: [line({ dose: 0.001 })] }).success).toBe(true);
    expect(checkPrescriptionRequest.safeParse({ lines: [line({ dose: 100000 })] }).success).toBe(true);
  });
  it("refuses unknown units, routes, frequencies and days out of 1 to 90 or not whole", () => {
    expect(errorsOf(checkPrescriptionRequest, { lines: [line({ doseUnit: "KG", route: "RECTUM", frequency: "WEEKLY" })] })).toEqual({
      "lines.0.doseUnit": ["Choose the dose unit"],
      "lines.0.route": ["Choose the route"],
      "lines.0.frequency": ["Choose how often"],
    });
    for (const durationDays of [0, 91, 1.5, "3", -1, null]) expect(errorsOf(checkPrescriptionRequest, { lines: [line({ durationDays })] }), String(durationDays)).toHaveProperty(["lines.0.durationDays"]);
    expect(checkPrescriptionRequest.safeParse({ lines: [line({ durationDays: 90 })] }).success).toBe(true);
  });
  it("refuses a bad item id, hidden characters and a long instruction", () => {
    expect(errorsOf(checkPrescriptionRequest, { lines: [line({ itemId: "nope" })] })).toHaveProperty(["lines.0.itemId"]);
    expect(errorsOf(checkPrescriptionRequest, { lines: [line({ instructions: `a${RLM}b` })] })).toHaveProperty(["lines.0.instructions"]);
    expect(errorsOf(checkPrescriptionRequest, { lines: [line({ instructions: "x".repeat(201) })] })).toHaveProperty(["lines.0.instructions"]);
  });
  it("refuses every key the server owns, at the top and on a line", () => {
    for (const k of ["price", "amountPaise", "status", "doctorStaffId", "allergyCheck", "doseCheck", "allergyOverrideReason", "doseOverrideReason", "__proto__x"]) {
      expect(unrecognised(checkPrescriptionRequest, { lines: [line({ [k]: "x" })] }), k).toBe(true);
    }
    expect(unrecognised(checkPrescriptionRequest, { lines: [line()], status: "SIGNED" })).toBe(true);
  });
  it("is not fooled by a prototype-polluting body", () => {
    expect(checkPrescriptionRequest.safeParse(JSON.parse('{"lines":[],"__proto__":{"x":1}}')).success).toBe(false);
  });
});

describe("signPrescriptionRequest", () => {
  it("takes the two reasons, defaulting to null and collapsing spaces", () => {
    const out = signPrescriptionRequest.parse({ lines: [line(), line({ allergyOverrideReason: "  patient   tolerated before ", doseOverrideReason: " " })] });
    expect(out.lines[0]).toMatchObject({ allergyOverrideReason: null, doseOverrideReason: null });
    expect(out.lines[1]).toMatchObject({ allergyOverrideReason: "patient tolerated before", doseOverrideReason: null });
  });
  it("refuses a too short or hidden-character reason and unknown keys", () => {
    expect(errorsOf(signPrescriptionRequest, { lines: [line({ allergyOverrideReason: "ab" })] })).toHaveProperty(["lines.0.allergyOverrideReason"]);
    expect(errorsOf(signPrescriptionRequest, { lines: [line({ doseOverrideReason: `ok${RLM}ok` })] })).toHaveProperty(["lines.0.doseOverrideReason"]);
    expect(errorsOf(signPrescriptionRequest, { lines: [line({ doseOverrideReason: "x".repeat(201) })] })).toHaveProperty(["lines.0.doseOverrideReason"]);
    expect(unrecognised(signPrescriptionRequest, { lines: [line({ doseCheck: "IN_RANGE" })] })).toBe(true);
  });
});

describe("cancelPrescriptionRequest", () => {
  it("needs a reason of 3 to 200 characters and a version", () => {
    expect(cancelPrescriptionRequest.parse({ reason: "  wrong   drug ", version: 0 })).toEqual({ reason: "wrong drug", version: 0 });
    expect(errorsOf(cancelPrescriptionRequest, { reason: "ab", version: 0 })).toHaveProperty("reason");
    expect(errorsOf(cancelPrescriptionRequest, { reason: "x".repeat(201), version: 0 })).toHaveProperty("reason");
    expect(errorsOf(cancelPrescriptionRequest, { reason: `a${RLM}bc`, version: 0 })).toHaveProperty("reason");
    expect(errorsOf(cancelPrescriptionRequest, { reason: "wrong drug" })).toHaveProperty("version");
    expect(unrecognised(cancelPrescriptionRequest, { reason: "wrong drug", version: 0, status: "X" })).toBe(true);
  });
});

describe("params and query", () => {
  it("takes a uuid id and an optional search", () => {
    expect(prescriptionIdParams.parse({ id: ID(2).toUpperCase() })).toEqual({ id: ID(2) });
    expect(errorsOf(prescriptionIdParams, { id: "1" })).toHaveProperty("id");
    expect(formularyQuery.parse({})).toEqual({});
    expect(formularyQuery.parse({ q: "  para  " })).toEqual({ q: "para" });
    expect(formularyQuery.parse({ q: " " })).toEqual({ q: null });
    expect(errorsOf(formularyQuery, { q: "a" })).toHaveProperty("q");
    expect(unrecognised(formularyQuery, { q: "para", limit: 5 })).toBe(true);
  });
});
