// The New OPD visit form's rules, without rendering: the shared contract's
// checks, plus "one of the department's options".
import { describe, expect, it } from "vitest";
import { checkVisitForm, EMPTY_VISIT_FORM, firstVisitError, lastVisitTo, serverVisitErrors, withDepartment, withSingleChoices } from "./new-visit-form.js";

const D = "00000000-0000-4000-8000-0000000000d1";
const DOC = "00000000-0000-4000-8000-0000000000a1";
const SVC = "00000000-0000-4000-8000-0000000000b1";
const PANEL = "00000000-0000-4000-8000-0000000000c2";
const OPTIONS = {
  doctors: [{ staffId: DOC, fullName: "Dr Zq One" }],
  services: [{ id: SVC, code: "ZQ-CONS", name: "Consultation" }],
  panels: [{ id: PANEL, code: "ZQ-TPA", name: "Zq TPA", payerType: "TPA" }],
};
const FILLED = { ...EMPTY_VISIT_FORM, departmentId: D, doctorStaffId: DOC, serviceId: SVC, visitType: "NEW" };

describe("checkVisitForm", () => {
  it("asks for every choice on an empty form, Cash being the default payer", () => {
    const { errors } = checkVisitForm(EMPTY_VISIT_FORM);
    expect(errors).toEqual({
      departmentId: "Choose the department",
      doctorStaffId: "Choose the doctor",
      visitType: "Choose New or Follow-up",
      serviceId: "Choose the consultation",
    });
    expect(firstVisitError(errors)).toBe("departmentId");
  });

  it("a cash visit with everything chosen gives the body to send, with no price in it", () => {
    expect(checkVisitForm(FILLED, OPTIONS)).toEqual({
      body: { departmentId: D, doctorStaffId: DOC, serviceId: SVC, visitType: "NEW", payer: { kind: "CASH" } },
    });
  });

  it("a panel visit needs the panel and a reference of 1 to 40 characters, sent with its spaces tidied", () => {
    const panel = { ...FILLED, payerKind: "PANEL" };
    expect(checkVisitForm(panel, OPTIONS).errors).toEqual({ priceListId: "Choose the panel", reference: "Enter the panel's reference number" });
    expect(checkVisitForm({ ...panel, priceListId: PANEL, reference: "   " }).errors.reference).toBe("Enter the panel's reference number");
    expect(checkVisitForm({ ...panel, priceListId: PANEL, reference: "x".repeat(41) }).errors.reference).toBe("Use at most 40 characters");
    expect(checkVisitForm({ ...panel, priceListId: PANEL, reference: "POL‮123" }).errors.reference).toMatch(/hidden characters/);
    const ok = { ...panel, priceListId: PANEL, reference: "  POL  123  " };
    expect(checkVisitForm(ok, OPTIONS).body.payer).toEqual({ kind: "PANEL", priceListId: PANEL, reference: "POL 123" });
  });

  it("refuses a doctor, consultation or panel not in the department's options", () => {
    const other = "00000000-0000-4000-8000-0000000000ff";
    const { errors } = checkVisitForm({ ...FILLED, doctorStaffId: other, serviceId: other, payerKind: "PANEL", priceListId: other, reference: "R1" }, OPTIONS);
    expect(Object.keys(errors).sort()).toEqual(["doctorStaffId", "priceListId", "serviceId"]);
  });

  it("a cash visit never sends the panel fields", () => {
    expect(checkVisitForm({ ...FILLED, priceListId: PANEL, reference: "R1" }, OPTIONS).body.payer).toEqual({ kind: "CASH" });
  });
});

describe("withDepartment and withSingleChoices", () => {
  it("a new department clears the doctor, consultation and panel; the same one changes nothing", () => {
    const filled = { ...FILLED, priceListId: PANEL };
    const other = "00000000-0000-4000-8000-0000000000d2";
    expect(withDepartment(filled, other)).toMatchObject({ departmentId: other, doctorStaffId: "", serviceId: "", priceListId: "", visitType: "NEW" });
    expect(withDepartment(filled, D)).toBe(filled);
  });

  it("chooses the only doctor, consultation and panel, never over a choice made", () => {
    expect(withSingleChoices({ ...EMPTY_VISIT_FORM, departmentId: D }, OPTIONS)).toMatchObject({ doctorStaffId: DOC, serviceId: SVC, priceListId: PANEL });
    const two = { ...OPTIONS, doctors: [...OPTIONS.doctors, { staffId: "x", fullName: "Dr Zq Two" }] };
    expect(withSingleChoices({ ...EMPTY_VISIT_FORM, departmentId: D }, two).doctorStaffId).toBe("");
    expect(withSingleChoices({ ...FILLED, serviceId: "kept" }, OPTIONS).serviceId).toBe("kept");
    expect(withSingleChoices(FILLED, null)).toBe(FILLED);
  });
});

describe("serverVisitErrors", () => {
  it("maps the body's field names onto the form", () => {
    expect(
      serverVisitErrors([
        { field: "serviceId", message: "Not a consultation of this department" },
        { field: "payer.reference", message: "Too long" },
        { field: "something.else", message: "x" },
      ]),
    ).toEqual({ serviceId: "Not a consultation of this department", reference: "Too long" });
  });
});

describe("lastVisitTo", () => {
  const visit = (id, departmentId, serviceDate, status = "COMPLETED") => ({ id, department: { id: departmentId }, serviceDate, status });

  it("uses the server's last visit per department first", () => {
    const history = { visits: [], lastVisits: [{ department: { id: D, name: "Medicine" }, serviceDate: "2026-06-01", visitId: "v1" }] };
    expect(lastVisitTo(history, D)).toEqual({ serviceDate: "2026-06-01", visitId: "v1" });
  });

  it("else the newest visit to that department that was not cancelled", () => {
    const history = { visits: [visit("v3", D, "2026-12-10", "CANCELLED"), visit("v2", D, "2026-12-01"), visit("v1", D, "2026-11-01")] };
    expect(lastVisitTo(history, D)).toEqual({ serviceDate: "2026-12-01", visitId: "v2" });
    expect(lastVisitTo(history, "other")).toBeNull();
    expect(lastVisitTo(null, D)).toBeNull();
    expect(lastVisitTo(history, "")).toBeNull();
  });
});
