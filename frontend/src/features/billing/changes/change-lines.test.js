// The propose form's reducer and request, without a screen.
import { describe, expect, it } from "vitest";
import { amountReading, buildRequest, changeReducer, endLinesFor, fieldName, firstError, initChange, isCleanCheck, requestKey } from "./change-lines.js";
import { RUPEE } from "../../../shared/rupees.js";

const TODAY = "2026-12-14";
const LAB = { id: "00000000-0000-4000-8000-0000000005e1", code: "ZQ-LAB", name: "Zqlab blood count", doctorPricing: false };
const CONS = { id: "00000000-0000-4000-8000-0000000005e2", code: "ZQ-CONS", name: "Zqcons consultation", doctorPricing: true };

function run(state, ...actions) {
  return actions.reduce(changeReducer, state);
}

/** A form with one complete SET line: CASH, ZQ-LAB, `amount` rupees; reason Revision. */
function oneLine(amount = "1250.50", service = LAB) {
  const s = initChange({ today: TODAY });
  const id = s.lines[0].id;
  return run(
    s,
    { type: "header", field: "reason", value: "REVISION" },
    { type: "edit", id, field: "priceListCode", value: "CASH" },
    { type: "service", id, service },
    { type: "edit", id, field: "amountText", value: amount },
  );
}

describe("change-lines", () => {
  it("starts tomorrow, with one blank SET line", () => {
    const s = initChange({ today: TODAY });
    expect(s.header).toEqual({ effectiveFrom: "2026-12-15", reason: "", note: "" });
    expect(s.lines).toHaveLength(1);
    expect(s.lines[0]).toMatchObject({ priceListCode: "", service: null, doctorEmployeeNo: "", action: "SET", amountText: "" });
    expect(s.check).toBeNull();
  });

  it("builds the request the API takes: integer paise, codes, null doctor and note", () => {
    const built = buildRequest(oneLine());
    expect(built.ok).toBe(true);
    expect(built.body).toEqual({
      effectiveFrom: "2026-12-15",
      reason: "REVISION",
      note: null,
      lines: [{ priceListCode: "CASH", serviceCode: "ZQ-LAB", doctorEmployeeNo: null, action: "SET", amountPaise: 125050 }],
    });
  });

  it.each([
    ["0.29", 29],
    ["0.1", 10],
    ["1.15", 115],
    ["1250", 125000],
    ["1250.5", 125050],
    ["0", 0],
    ["10000000", 1_000_000_000],
  ])("reads %s rupees with string maths as %i paise", (typed, paise) => {
    expect(amountReading({ action: "SET", amountText: typed })).toEqual({ ok: true, paise, text: expect.stringContaining(RUPEE) });
    expect(buildRequest(oneLine(typed)).body.lines[0].amountPaise).toBe(paise);
  });

  it("refuses more than the cap", () => {
    expect(amountReading({ action: "SET", amountText: "10000000.01" }).ok).toBe(false);
    expect(amountReading({ action: "SET", amountText: "100000000" }).ok).toBe(false);
  });

  it.each(["12.345", "1,250", "1e3", "-5", "12.", ".5", "01", " ", `${RUPEE}100`, "0x10", "Infinity", "NaN"])("refuses %j and sends nothing", (typed) => {
    const built = buildRequest(oneLine(typed));
    expect(built.ok).toBe(false);
    expect(built.errors).toContainEqual(expect.objectContaining({ line: 1, field: "amountPaise" }));
  });

  it("shows the reading as rupees: 125050 paise is 1,250.50", () => {
    expect(amountReading({ action: "SET", amountText: "1250.50" }).text).toBe(`${RUPEE}1,250.50`);
    expect(amountReading({ action: "SET", amountText: "1234567.8" }).text).toBe(`${RUPEE}12,34,567.80`);
    expect(amountReading({ action: "END", amountText: "" })).toBeNull();
  });

  it("keeps a doctor only for a doctor-priced service, and drops it when the service changes", () => {
    let s = oneLine("500", LAB);
    const id = s.lines[0].id;
    s = run(s, { type: "edit", id, field: "doctorEmployeeNo", value: "E-0077" });
    expect(s.lines[0].doctorEmployeeNo).toBe("");
    s = run(s, { type: "service", id, service: CONS }, { type: "edit", id, field: "doctorEmployeeNo", value: "E-0077" });
    expect(s.lines[0].doctorEmployeeNo).toBe("E-0077");
    expect(buildRequest(s).body.lines[0].doctorEmployeeNo).toBe("E-0077");
    s = run(s, { type: "service", id, service: LAB });
    expect(s.lines[0].doctorEmployeeNo).toBe("");
    expect(buildRequest(s).body.lines[0].doctorEmployeeNo).toBeNull();
  });

  it("END lines carry no amount; switching to END clears the typed amount", () => {
    let s = oneLine("500");
    const id = s.lines[0].id;
    s = run(s, { type: "edit", id, field: "action", value: "END" });
    expect(s.lines[0].amountText).toBe("");
    s = run(s, { type: "edit", id, field: "amountText", value: "900" });
    expect(s.lines[0].amountText).toBe("");
    expect(buildRequest(s).body.lines[0]).toMatchObject({ action: "END", amountPaise: null });
  });

  it("needs a list, a chosen service and an amount, one message per field", () => {
    const { ok, errors } = buildRequest(initChange({ today: TODAY }));
    expect(ok).toBe(false);
    const fields = errors.map((e) => `${e.line}:${e.field}`);
    expect(fields).toEqual(expect.arrayContaining(["null:reason", "1:priceListCode", "1:serviceCode", "1:amountPaise"]));
    expect(new Set(fields).size).toBe(fields.length);
    expect(fieldName(firstError(errors))).toBe("reason");
  });

  it("needs a note for Other", () => {
    const s = run(oneLine(), { type: "header", field: "reason", value: "OTHER" });
    expect(buildRequest(s).errors).toEqual([{ line: null, field: "note", message: expect.any(String) }]);
    expect(buildRequest(run(s, { type: "header", field: "note", value: "Agreed with the panel" })).ok).toBe(true);
  });

  it("orders errors as the screen does: header, then each line's fields", () => {
    const errors = [
      { line: 2, field: "priceListCode" },
      { line: 1, field: "amountPaise" },
      { line: 1, field: "serviceCode" },
    ];
    expect(fieldName(firstError(errors))).toBe("lines.0.serviceCode");
    expect(firstError([])).toBeNull();
  });

  it("any edit clears the check; a check of other inputs is ignored", () => {
    let s = oneLine();
    const key = requestKey(s);
    s = run(s, { type: "checked", key, result: { ok: true, lines: [], errors: [], counts: { lines: 1, errors: 0 } } });
    expect(isCleanCheck(s)).toBe(true);
    // Leaving the amount box shows its reading: not an edit.
    expect(isCleanCheck(run(s, { type: "amountLeft", id: s.lines[0].id }))).toBe(true);
    for (const action of [
      { type: "header", field: "note", value: "x" },
      { type: "edit", id: s.lines[0].id, field: "amountText", value: "1300" },
      { type: "add" },
      { type: "service", id: s.lines[0].id, service: CONS },
    ]) {
      const after = run(s, action);
      expect(after.check).toBeNull();
      expect(isCleanCheck(after)).toBe(false);
    }
    const stale = run(oneLine("999"), { type: "checked", key, result: { ok: true } });
    expect(stale.check).toBeNull();
  });

  it("a check that found problems never allows Submit", () => {
    const s = oneLine();
    const checked = run(s, { type: "checked", key: requestKey(s), result: { ok: false, lines: [], errors: [{ line: 1, field: "serviceCode", code: "change_pending" }] } });
    expect(checked.check).not.toBeNull();
    expect(isCleanCheck(checked)).toBe(false);
  });

  it("adds up to 100 lines (each on the last line's list) and keeps at least one", () => {
    let s = oneLine();
    for (let i = 0; i < 120; i++) s = run(s, { type: "add" });
    expect(s.lines).toHaveLength(100);
    expect(s.lines[99].priceListCode).toBe("CASH");
    expect(new Set(s.lines.map((l) => l.id)).size).toBe(100);
    let one = oneLine();
    one = run(one, { type: "remove", id: one.lines[0].id });
    expect(one.lines).toHaveLength(1);
  });

  it("ignores fields that are not the form's", () => {
    const s = oneLine();
    expect(run(s, { type: "edit", id: s.lines[0].id, field: "amountPaise", value: 1 })).toBe(s);
    expect(run(s, { type: "header", field: "lines", value: "x" })).toBe(s);
    expect(run(s, { type: "nonsense" })).toBe(s);
  });

  it("END lines for every current or scheduled price of a service, once per list and doctor", () => {
    const row = (doctor) => ({ doctor: doctor ? { employeeNo: doctor } : null });
    const tariffs = {
      lists: [
        { priceList: { code: "CASH" }, current: [row(null), row("E-1")], future: [row(null)], past: [row("E-9")] },
        { priceList: { code: "ZQ-CORP" }, current: [], future: [], past: [row(null)] },
      ],
    };
    const lines = endLinesFor(tariffs, CONS);
    expect(lines).toEqual([
      { priceListCode: "CASH", service: CONS, doctorEmployeeNo: "", action: "END" },
      { priceListCode: "CASH", service: CONS, doctorEmployeeNo: "E-1", action: "END" },
    ]);
    const s = run(initChange({ today: TODAY }), { type: "prefill", lines });
    expect(s.lines.map((l) => [l.priceListCode, l.doctorEmployeeNo, l.action])).toEqual([
      ["CASH", "", "END"],
      ["CASH", "E-1", "END"],
    ]);
  });
});
