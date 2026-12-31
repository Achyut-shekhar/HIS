// The catalogue change rules that need no database (spec section 3.8, steps 1
// to 5): planCatalogueLine for each op and each code, the basis version taken
// from the current row (and checked at approval), no_change whatever the
// mode, doctor_prices_exist only from on to off, the preview's changed fields
// and flags, and summariseCatalogueChange's length and contents.
import { describe, expect, it } from "vitest";
import {
  CATALOGUE_CODE,
  CATALOGUE_FLAG,
  cataloguePreview,
  changedFields,
  MAX_SUMMARY,
  planCatalogueLine,
  summariseCatalogueChange,
  targetOf,
} from "./catalogue-change.policy.js";

const LAB = { id: "11111111-1111-4111-8111-111111111111", code: "LAB", name: "Laboratory", active: true };
const RAD = { id: "22222222-2222-4222-8222-222222222222", code: "RAD", name: "Radiology", active: true };
const service = (over = {}) => ({
  id: "33333333-3333-4333-8333-333333333333",
  code: "LAB-CBC",
  name: "Complete blood count",
  category: "INVESTIGATION",
  departmentId: LAB.id,
  departmentCode: LAB.code,
  departmentName: LAB.name,
  doctorPricing: false,
  active: true,
  version: 3,
  ...over,
});
const panel = (over = {}) => ({
  id: "44444444-4444-4444-8444-444444444444",
  code: "DEMO-TPA",
  name: "Demo TPA",
  payerType: "TPA",
  fallbackToCash: true,
  active: true,
  version: 1,
  ...over,
});
const createService = (over = {}) => ({ op: "SERVICE_CREATE", code: "LAB-NEW", name: "New test", category: "INVESTIGATION", departmentCode: null, doctorPricing: false, ...over });
const updateService = (over = {}) => ({
  op: "SERVICE_UPDATE",
  code: "LAB-CBC",
  name: "Complete blood count",
  category: "INVESTIGATION",
  departmentCode: "LAB",
  doctorPricing: false,
  ...over,
});
const createPanel = (over = {}) => ({ op: "PRICE_LIST_CREATE", code: "NEW-TPA", name: "New TPA", payerType: "TPA", fallbackToCash: false, ...over });
const refused = (code, extra = {}) => ({ ok: false, code, ...extra });

describe("planCatalogueLine: SERVICE_CREATE", () => {
  it("a free code: the line to store (no basis), the new state, every field changed", () => {
    const plan = planCatalogueLine({ input: createService({ departmentCode: "LAB", doctorPricing: true }), department: LAB });
    expect(plan).toEqual({
      ok: true,
      store: {
        op: "SERVICE_CREATE",
        code: "LAB-NEW",
        serviceId: null,
        priceListId: null,
        basisVersion: null,
        name: "New test",
        category: "INVESTIGATION",
        departmentId: LAB.id,
        doctorPricing: true,
        payerType: null,
        fallbackToCash: null,
      },
      before: null,
      after: { name: "New test", category: "INVESTIGATION", department: { id: LAB.id, code: "LAB", name: "Laboratory" }, doctorPricing: true, active: true },
      changed: ["name", "category", "department", "doctorPricing", "active"],
      flags: [CATALOGUE_FLAG.DOCTOR_PRICING_ON],
    });
  });

  it("code_taken when any service has the code, active or not (codes are never reused)", () => {
    expect(planCatalogueLine({ input: createService(), current: service() })).toEqual(refused("code_taken"));
    expect(planCatalogueLine({ input: createService(), current: service({ active: false }) })).toEqual(refused("code_taken"));
  });

  it("unknown_department for a code no department has, or an inactive one; none named is fine", () => {
    expect(planCatalogueLine({ input: createService({ departmentCode: "NOPE" }), department: null })).toEqual(refused("unknown_department"));
    expect(planCatalogueLine({ input: createService({ departmentCode: "LAB" }), department: { ...LAB, active: false } })).toEqual(refused("unknown_department"));
    expect(planCatalogueLine({ input: createService({ departmentCode: "LAB" }), department: RAD })).toEqual(refused("unknown_department"));
    expect(planCatalogueLine({ input: createService(), department: null })).toMatchObject({ ok: true, store: { departmentId: null } });
  });
});

describe("planCatalogueLine: SERVICE_UPDATE", () => {
  it("takes basis_version from the current row; changed lists only what differs; departments compare by id", () => {
    const plan = planCatalogueLine({ input: updateService({ name: "CBC (full)", departmentCode: "RAD" }), current: service(), department: RAD });
    expect(plan).toMatchObject({
      ok: true,
      store: { op: "SERVICE_UPDATE", code: "LAB-CBC", serviceId: service().id, basisVersion: 3, name: "CBC (full)", departmentId: RAD.id, doctorPricing: false },
      before: { name: "Complete blood count", department: { id: LAB.id, code: "LAB", name: "Laboratory" }, active: true },
      after: { name: "CBC (full)", department: { id: RAD.id, code: "RAD", name: "Radiology" }, active: true },
      changed: ["name", "department"],
      flags: [],
    });
    const removed = planCatalogueLine({ input: updateService({ departmentCode: null }), current: service(), department: null });
    expect(removed).toMatchObject({ ok: true, changed: ["department"], store: { departmentId: null } });
  });

  it("unknown_service, then service_inactive", () => {
    expect(planCatalogueLine({ input: updateService(), current: null, department: LAB })).toEqual(refused("unknown_service"));
    expect(planCatalogueLine({ input: updateService(), current: service({ active: false }), department: LAB })).toEqual(refused("service_inactive"));
  });

  it("no_change when every value equals the current row (the service decides form or import)", () => {
    expect(planCatalogueLine({ input: updateService(), current: service(), department: LAB })).toEqual(refused("no_change"));
  });

  it("doctor_prices_exist only when doctor pricing goes from on to off with a doctor-specific price in force", () => {
    const on = service({ doctorPricing: true });
    expect(planCatalogueLine({ input: updateService({ doctorPricing: false }), current: on, department: LAB, doctorPricesInForce: 1 })).toEqual(refused("doctor_prices_exist"));
    // Off without doctor prices: allowed, and flagged.
    expect(planCatalogueLine({ input: updateService({ doctorPricing: false }), current: on, department: LAB, doctorPricesInForce: 0 })).toMatchObject({
      ok: true,
      changed: ["doctorPricing"],
      flags: [CATALOGUE_FLAG.DOCTOR_PRICING_OFF],
    });
    // Staying on, or going on, never asks about doctor prices.
    expect(planCatalogueLine({ input: updateService({ doctorPricing: true, name: "Renamed" }), current: on, department: LAB, doctorPricesInForce: 5 })).toMatchObject({ ok: true });
    expect(planCatalogueLine({ input: updateService({ doctorPricing: true }), current: service(), department: LAB, doctorPricesInForce: 5 })).toMatchObject({
      ok: true,
      flags: [CATALOGUE_FLAG.DOCTOR_PRICING_ON],
    });
  });

  it("unknown_department comes before doctor_prices_exist and no_change", () => {
    expect(planCatalogueLine({ input: updateService({ departmentCode: "GONE" }), current: service({ doctorPricing: true }), department: null, doctorPricesInForce: 2 })).toEqual(
      refused("unknown_department"),
    );
  });

  it("at approval: changed_since_proposed when the version is no longer the basis; the same version plans again", () => {
    const input = updateService({ name: "Renamed" });
    expect(planCatalogueLine({ input, current: service({ version: 4 }), department: LAB, basisVersion: 3 })).toEqual(refused("changed_since_proposed"));
    expect(planCatalogueLine({ input, current: service(), department: LAB, basisVersion: 3 })).toMatchObject({ ok: true, store: { basisVersion: 3 } });
    // An inactive target says so, rather than "changed".
    expect(planCatalogueLine({ input, current: service({ active: false, version: 4 }), department: LAB, basisVersion: 3 })).toEqual(refused("service_inactive"));
  });
});

describe("planCatalogueLine: deactivations", () => {
  it("SERVICE_DEACTIVATE: only active changes; the basis is the current version", () => {
    expect(planCatalogueLine({ input: { op: "SERVICE_DEACTIVATE", code: "LAB-CBC" }, current: service() })).toEqual({
      ok: true,
      store: {
        op: "SERVICE_DEACTIVATE",
        code: "LAB-CBC",
        serviceId: service().id,
        priceListId: null,
        basisVersion: 3,
        name: null,
        category: null,
        departmentId: null,
        doctorPricing: null,
        payerType: null,
        fallbackToCash: null,
      },
      before: { name: "Complete blood count", category: "INVESTIGATION", department: { id: LAB.id, code: "LAB", name: "Laboratory" }, doctorPricing: false, active: true },
      after: { name: "Complete blood count", category: "INVESTIGATION", department: { id: LAB.id, code: "LAB", name: "Laboratory" }, doctorPricing: false, active: false },
      changed: ["active"],
      flags: [],
    });
  });

  it("prices_in_force with the count while a current or future price exists", () => {
    expect(planCatalogueLine({ input: { op: "SERVICE_DEACTIVATE", code: "LAB-CBC" }, current: service(), pricesInForce: 2 })).toEqual(refused("prices_in_force", { count: 2 }));
    expect(planCatalogueLine({ input: { op: "PRICE_LIST_DEACTIVATE", code: "DEMO-TPA" }, current: panel(), pricesInForce: 1 })).toEqual(refused("prices_in_force", { count: 1 }));
  });

  it("unknown, then inactive, then cash_list for the targets", () => {
    expect(planCatalogueLine({ input: { op: "SERVICE_DEACTIVATE", code: "X1" }, current: null })).toEqual(refused("unknown_service"));
    expect(planCatalogueLine({ input: { op: "SERVICE_DEACTIVATE", code: "LAB-CBC" }, current: service({ active: false }), pricesInForce: 3 })).toEqual(refused("service_inactive"));
    expect(planCatalogueLine({ input: { op: "PRICE_LIST_DEACTIVATE", code: "XX" }, current: null })).toEqual(refused("unknown_price_list"));
    expect(planCatalogueLine({ input: { op: "PRICE_LIST_DEACTIVATE", code: "DEMO-TPA" }, current: panel({ active: false }) })).toEqual(refused("price_list_inactive"));
    const cash = panel({ code: "CASH", payerType: "CASH", fallbackToCash: false });
    expect(planCatalogueLine({ input: { op: "PRICE_LIST_DEACTIVATE", code: "CASH" }, current: cash, pricesInForce: 0 })).toEqual(refused("cash_list"));
    expect(planCatalogueLine({ input: { op: "PRICE_LIST_DEACTIVATE", code: "CASH" }, current: cash, pricesInForce: 9 })).toEqual(refused("cash_list"));
  });

  it("PRICE_LIST_DEACTIVATE: the basis, and only active changes", () => {
    expect(planCatalogueLine({ input: { op: "PRICE_LIST_DEACTIVATE", code: "DEMO-TPA" }, current: panel() })).toMatchObject({
      ok: true,
      store: { op: "PRICE_LIST_DEACTIVATE", priceListId: panel().id, serviceId: null, basisVersion: 1, name: null, payerType: null, fallbackToCash: null },
      before: { name: "Demo TPA", payerType: "TPA", fallbackToCash: true, active: true },
      after: { name: "Demo TPA", payerType: "TPA", fallbackToCash: true, active: false },
      changed: ["active"],
      flags: [],
    });
  });
});

describe("planCatalogueLine: PRICE_LIST_CREATE", () => {
  it("a free code: the panel to store; fallback_to_cash flagged only when on", () => {
    expect(planCatalogueLine({ input: createPanel({ fallbackToCash: true }) })).toEqual({
      ok: true,
      store: {
        op: "PRICE_LIST_CREATE",
        code: "NEW-TPA",
        serviceId: null,
        priceListId: null,
        basisVersion: null,
        name: "New TPA",
        category: null,
        departmentId: null,
        doctorPricing: null,
        payerType: "TPA",
        fallbackToCash: true,
      },
      before: null,
      after: { name: "New TPA", payerType: "TPA", fallbackToCash: true, active: true },
      changed: ["name", "payerType", "fallbackToCash", "active"],
      flags: [CATALOGUE_FLAG.FALLBACK_TO_CASH],
    });
    expect(planCatalogueLine({ input: createPanel() })).toMatchObject({ ok: true, flags: [] });
  });

  it("code_taken when any list has the code, active or not", () => {
    expect(planCatalogueLine({ input: createPanel(), current: panel({ active: false }) })).toEqual(refused("code_taken"));
  });
});

describe("planCatalogueLine refuses what is not a line", () => {
  it("an unknown op, or counts that are not counts", () => {
    expect(() => planCatalogueLine({ input: { op: "SERVICE_DELETE", code: "X" } })).toThrow(TypeError);
    expect(() => planCatalogueLine({ input: createService(), pricesInForce: -1 })).toThrow(TypeError);
    expect(() => planCatalogueLine({ input: createService(), doctorPricesInForce: 1.5 })).toThrow(TypeError);
  });
});

describe("previews and targets", () => {
  it("changedFields compares departments by id and treats a missing before as all-new", () => {
    const d1 = { id: "a", code: "A", name: "A" };
    expect(changedFields({ department: d1, name: "x" }, { department: { ...d1, name: "renamed elsewhere" }, name: "x" })).toEqual([]);
    expect(changedFields({ department: null }, { department: d1 })).toEqual(["department"]);
    expect(changedFields({ department: d1 }, { department: null })).toEqual(["department"]);
    expect(changedFields(null, { name: "x", active: true })).toEqual(["name", "active"]);
  });

  it("cataloguePreview carries the line, row, op and code", () => {
    expect(cataloguePreview({ line: 2, op: "PRICE_LIST_CREATE", code: "P1", before: null, after: { name: "P", payerType: "TPA", fallbackToCash: false, active: true } })).toEqual({
      line: 2,
      row: null,
      op: "PRICE_LIST_CREATE",
      code: "P1",
      before: null,
      after: { name: "P", payerType: "TPA", fallbackToCash: false, active: true },
      changed: ["name", "payerType", "fallbackToCash", "active"],
      flags: [],
    });
  });

  it("a target is a kind and a code: a service and a list may share a code", () => {
    expect(targetOf("SERVICE_CREATE", "ABC")).toBe("SERVICE:ABC");
    expect(targetOf("SERVICE_DEACTIVATE", "ABC")).toBe("SERVICE:ABC");
    expect(targetOf("PRICE_LIST_CREATE", "ABC")).toBe("PRICE_LIST:ABC");
  });
});

describe("summariseCatalogueChange", () => {
  const ops = (counts) => Object.entries(counts).flatMap(([op, n]) => Array.from({ length: n }, () => ({ op })));

  it("counts services and panels by what happens to them", () => {
    expect(summariseCatalogueChange({ lines: ops({ SERVICE_CREATE: 10, SERVICE_UPDATE: 1, SERVICE_DEACTIVATE: 1, PRICE_LIST_CREATE: 1 }), source: "CSV" })).toBe(
      "Catalogue: 12 services (10 new, 1 changed, 1 deactivated), 1 panel (new); csv",
    );
    expect(summariseCatalogueChange({ lines: ops({ SERVICE_UPDATE: 1 }), source: "FORM" })).toBe("Catalogue: 1 service (changed); form");
    expect(summariseCatalogueChange({ lines: ops({ PRICE_LIST_CREATE: 2, PRICE_LIST_DEACTIVATE: 1 }), source: "FORM" })).toBe("Catalogue: 3 panels (2 new, 1 deactivated); form");
  });

  it("stays within 200 characters with 1,000 lines and never names a code, a name or the note", () => {
    const lines = Array.from({ length: 1000 }, (_, i) => ({ op: ["SERVICE_CREATE", "SERVICE_UPDATE", "SERVICE_DEACTIVATE", "PRICE_LIST_CREATE", "PRICE_LIST_DEACTIVATE"][i % 5], code: `CODE-${i}`, name: `Name ${i}`, note: "secret note" }));
    const text = summariseCatalogueChange({ lines, source: "CSV" });
    expect(text.length).toBeLessThanOrEqual(MAX_SUMMARY);
    expect(text).toBe("Catalogue: 600 services (200 new, 200 changed, 200 deactivated), 400 panels (200 new, 200 deactivated); csv");
    for (const word of ["CODE-", "Name", "secret"]) expect(text).not.toContain(word);
  });

  it("refuses an empty change or an unknown op", () => {
    expect(() => summariseCatalogueChange({ lines: [], source: "FORM" })).toThrow(RangeError);
    expect(() => summariseCatalogueChange({ lines: [{ op: "NOPE" }], source: "FORM" })).toThrow(TypeError);
  });
});

describe("codes", () => {
  it("are the stable strings the API answers", () => {
    expect(Object.values(CATALOGUE_CODE).sort()).toEqual(
      [
        "cash_list",
        "change_pending",
        "changed_since_proposed",
        "code_taken",
        "doctor_prices_exist",
        "duplicate_line",
        "no_change",
        "price_list_inactive",
        "prices_in_force",
        "service_inactive",
        "unknown_department",
        "unknown_price_list",
        "unknown_service",
      ].sort(),
    );
  });
});
