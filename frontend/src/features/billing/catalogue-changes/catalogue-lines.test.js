// The catalogue form's reducer and request, without a screen.
import { describe, expect, it } from "vitest";
import { buildCatalogueRequest, catalogueReducer, fieldName, firstError, initCatalogue, isCleanCheck, OP_FIELDS, requestKey, serviceIdsOf } from "./catalogue-lines.js";

const XRAY = {
  id: "00000000-0000-4000-8000-0000000005e3",
  code: "ZQ-XRAY",
  name: "Zqxray chest",
  category: "INVESTIGATION",
  department: { id: "00000000-0000-4000-8000-0000000000d1", code: "RADIOLOGY", name: "Radiology" },
  doctorPricing: false,
  active: true,
};

const run = (state, ...actions) => actions.reduce(catalogueReducer, state);
const first = (s) => s.lines[0].id;

function newService() {
  const s = initCatalogue({ op: "SERVICE_CREATE" });
  const id = first(s);
  return run(
    s,
    { type: "edit", id, field: "code", value: "zq-ecg" },
    { type: "edit", id, field: "name", value: "Zqecg  resting" },
    { type: "edit", id, field: "category", value: "INVESTIGATION" },
  );
}

describe("catalogue-lines", () => {
  it("builds a new service as the API takes it: code upper case, spaces collapsed, no department, flags as booleans", () => {
    const built = buildCatalogueRequest(newService());
    expect(built.ok).toBe(true);
    expect(built.body).toEqual({
      note: null,
      lines: [{ op: "SERVICE_CREATE", code: "ZQ-ECG", name: "Zqecg resting", category: "INVESTIGATION", departmentCode: null, doctorPricing: false }],
    });
  });

  it("an update starts from the chosen service's values, and its code is the service's", () => {
    const s = run(initCatalogue({ op: "SERVICE_UPDATE" }), { type: "service", id: 1, service: XRAY });
    expect(s.lines[0]).toMatchObject({ op: "SERVICE_UPDATE", name: "Zqxray chest", category: "INVESTIGATION", departmentCode: "RADIOLOGY", doctorPricing: false });
    const changed = run(s, { type: "edit", id: 1, field: "doctorPricing", value: true }, { type: "edit", id: 1, field: "code", value: "OTHER" });
    expect(buildCatalogueRequest(changed).body.lines[0]).toEqual({
      op: "SERVICE_UPDATE",
      code: "ZQ-XRAY",
      name: "Zqxray chest",
      category: "INVESTIGATION",
      departmentCode: "RADIOLOGY",
      doctorPricing: true,
    });
    expect(serviceIdsOf(changed)).toEqual([XRAY.id]);
  });

  it("opened for a service (Edit service), the update line is filled in", () => {
    const s = initCatalogue({ lines: [{ op: "SERVICE_UPDATE", service: XRAY }] });
    expect(s.lines[0]).toMatchObject({ op: "SERVICE_UPDATE", name: XRAY.name, departmentCode: "RADIOLOGY" });
    const d = initCatalogue({ lines: [{ op: "SERVICE_DEACTIVATE", service: XRAY }] });
    expect(buildCatalogueRequest(d).body.lines).toEqual([{ op: "SERVICE_DEACTIVATE", code: "ZQ-XRAY" }]);
  });

  it("a deactivation sends only the target", () => {
    const s = initCatalogue({ lines: [{ op: "PRICE_LIST_DEACTIVATE", priceListCode: "ZQ-TPA" }] });
    expect(buildCatalogueRequest(s).body.lines).toEqual([{ op: "PRICE_LIST_DEACTIVATE", code: "ZQ-TPA" }]);
    const blank = buildCatalogueRequest(initCatalogue({ op: "PRICE_LIST_DEACTIVATE" }));
    expect(blank.errors).toContainEqual({ line: 1, field: "code", message: "Choose the panel" });
    expect(buildCatalogueRequest(initCatalogue({ op: "SERVICE_DEACTIVATE" })).errors).toContainEqual({ line: 1, field: "code", message: "Choose a service from the list" });
  });

  it("a new panel: a panel payer type only (never Cash), and the cash fallback", () => {
    let s = initCatalogue({ op: "PRICE_LIST_CREATE" });
    s = run(s, { type: "edit", id: 1, field: "code", value: "ZQ-NEW" }, { type: "edit", id: 1, field: "name", value: "Zqnew panel" });
    expect(buildCatalogueRequest(s).errors).toContainEqual(expect.objectContaining({ line: 1, field: "payerType" }));
    const cash = buildCatalogueRequest(run(s, { type: "edit", id: 1, field: "payerType", value: "CASH" }));
    expect(cash.errors).toContainEqual({ line: 1, field: "payerType", message: "The cash list already exists" });
    s = run(s, { type: "edit", id: 1, field: "payerType", value: "TPA" }, { type: "edit", id: 1, field: "fallbackToCash", value: true });
    expect(buildCatalogueRequest(s).body.lines).toEqual([{ op: "PRICE_LIST_CREATE", code: "ZQ-NEW", name: "Zqnew panel", payerType: "TPA", fallbackToCash: true }]);
  });

  it("changing the op keeps only what the new op takes", () => {
    let s = newService();
    s = run(s, { type: "edit", id: 1, field: "doctorPricing", value: true }, { type: "op", id: 1, op: "PRICE_LIST_CREATE" });
    expect(s.lines[0]).toMatchObject({ op: "PRICE_LIST_CREATE", code: "zq-ecg", name: "Zqecg  resting", category: "", doctorPricing: false });
    s = run(s, { type: "op", id: 1, op: "SERVICE_DEACTIVATE" });
    expect(s.lines[0]).toMatchObject({ op: "SERVICE_DEACTIVATE", code: "", name: "", service: null });
    // A field the op does not take cannot be set.
    expect(run(s, { type: "edit", id: 1, field: "name", value: "x" }).lines[0].name).toBe("");
    expect(run(s, { type: "op", id: 1, op: "NOT_AN_OP" })).toBe(s);
  });

  it("each op lists the fields it shows", () => {
    expect(OP_FIELDS.SERVICE_DEACTIVATE).toEqual(["service"]);
    expect(OP_FIELDS.PRICE_LIST_DEACTIVATE).toEqual(["priceListCode"]);
    expect(OP_FIELDS.PRICE_LIST_CREATE).toContain("fallbackToCash");
    expect(OP_FIELDS.PRICE_LIST_CREATE).not.toContain("doctorPricing");
  });

  it("any edit clears the check; Submit only for exactly what was checked", () => {
    let s = newService();
    s = run(s, { type: "checked", key: requestKey(s), result: { ok: true, lines: [], errors: [] } });
    expect(isCleanCheck(s)).toBe(true);
    for (const action of [
      { type: "note", value: "why" },
      { type: "edit", id: 1, field: "name", value: "Zqecg other" },
      { type: "op", id: 1, op: "PRICE_LIST_CREATE" },
      { type: "add" },
    ]) {
      expect(isCleanCheck(run(s, action))).toBe(false);
    }
    expect(run(newService(), { type: "checked", key: "something else", result: { ok: true } }).check).toBeNull();
  });

  it("orders errors as the screen does: the note, then each line's fields", () => {
    const errors = [
      { line: 2, field: "code" },
      { line: 1, field: "category" },
      { line: 1, field: "name" },
    ];
    expect(fieldName(firstError(errors))).toBe("lines.0.name");
    expect(fieldName(firstError([...errors, { line: null, field: "note" }]))).toBe("note");
  });

  it("adds up to 100 lines with the last line's op, and keeps at least one", () => {
    let s = initCatalogue({ op: "PRICE_LIST_CREATE" });
    for (let i = 0; i < 105; i++) s = run(s, { type: "add" });
    expect(s.lines).toHaveLength(100);
    expect(s.lines.every((l) => l.op === "PRICE_LIST_CREATE")).toBe(true);
    const one = initCatalogue();
    expect(run(one, { type: "remove", id: 1 }).lines).toHaveLength(1);
  });
});
