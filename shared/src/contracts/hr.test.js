// Staff record contracts: every rule is tried with the values a careless or
// hostile client could send (wrong types, look-alike letters, hidden
// characters, formulas, oversized input, unknown and prototype keys).
import { describe, expect, it } from "vitest";
import {
  createStaffRequest,
  DEPARTMENT_CHANGE_OPS,
  DEPARTMENT_LINE_CODE,
  departmentChangeIdParams,
  departmentChangeRequest,
  departmentCode,
  departmentName,
  employeeNumber,
  MAX_DEPARTMENT_LINES,
  STAFF_EDIT_STATUSES,
  STAFF_STATUSES,
  staffFullName,
  staffIdParams,
  staffListQuery,
  updateStaffRequest,
} from "./hr.js";

const ID = "8f3b1c2a-1d2e-4f5a-9b6c-7d8e9f0a1b2c";
const RLO = String.fromCharCode(0x202e); // right-to-left override
const ZWSP = String.fromCharCode(0x200b); // zero-width space
const NUL = String.fromCharCode(0);

function errorsOf(schema, value) {
  const r = schema.safeParse(value);
  if (r.success) return null;
  const out = {};
  for (const i of r.error.issues) (out[i.path.join(".")] ??= []).push(i.message);
  return out;
}

const staff = (over = {}) => ({ employeeNo: "DEMO-0007", fullName: "Asha Rao", designationId: ID, joinedOn: "2026-01-05", ...over });

describe("statuses", () => {
  it("match the database enum; EXITED is not set by an edit", () => {
    expect(STAFF_STATUSES).toEqual(["ACTIVE", "NOTICE", "SUSPENDED", "EXITED"]);
    expect(STAFF_EDIT_STATUSES).toEqual(["ACTIVE", "NOTICE", "SUSPENDED"]);
    expect(Object.isFrozen(STAFF_STATUSES) && Object.isFrozen(STAFF_EDIT_STATUSES)).toBe(true);
  });
});

describe("employeeNumber", () => {
  const MESSAGE = "An employee number has 2 to 32 letters, digits or hyphens, and starts with a letter or digit";

  it("is trimmed and upper-cased to ^[A-Z0-9][A-Z0-9-]{1,31}$", () => {
    expect(employeeNumber.parse(" demo-0007 ")).toBe("DEMO-0007");
    expect(employeeNumber.parse("e1")).toBe("E1");
    expect(employeeNumber.parse("7-")).toBe("7-");
    expect(employeeNumber.parse(`A${"9".repeat(31)}`)).toHaveLength(32);
  });

  it.each([
    ["one character", "E"],
    ["33 characters", `A${"9".repeat(32)}`],
    ["a leading hyphen", "-E100"],
    ["an inner space", "E 100"],
    ["a slash or underscore", "E/100"],
    ["an underscore", "E_100"],
    ["empty", ""],
    ["spaces only", "   "],
    ["the long s, which upper-cases to S", "\u017F100"],
    ["the dotless i, which upper-cases to I", "\u0131100"],
    ["full-width digits", "\uFF11\uFF10\uFF10"],
    ["Devanagari digits", "\u0967\u0966\u0966"],
    ["a zero-width space", `E${ZWSP}100`],
    ["a text-direction override", `E100${RLO}`],
    ["a NUL", `E100${NUL}`],
    ["SQL", "E1'; DROP TABLE staff;--"],
  ])("refuses %s, without echoing it", (_label, value) => {
    const errors = errorsOf(employeeNumber, value);
    expect(errors).toEqual({ "": [MESSAGE] });
  });

  it.each([null, undefined, 100, true, ["E100"], { no: "E100" }])("refuses %j (not a string)", (value) => {
    expect(errorsOf(employeeNumber, value)).toEqual({ "": [MESSAGE] });
  });
});

describe("staffFullName", () => {
  it("collapses spaces and line breaks, and keeps any script", () => {
    expect(staffFullName.parse("  Asha   Rao ")).toBe("Asha Rao");
    expect(staffFullName.parse("Asha\nRao")).toBe("Asha Rao");
    expect(staffFullName.parse("\u0905\u0936\u093E \u0930\u093E\u0935")).toBe("\u0905\u0936\u093E \u0930\u093E\u0935");
    expect(staffFullName.parse("O'Brien-Nair")).toBe("O'Brien-Nair");
    expect(staffFullName.parse("Al")).toBe("Al");
    expect(staffFullName.parse(`A${"b".repeat(199)}`)).toHaveLength(200);
  });

  it.each([
    ["missing", undefined, "Enter the full name"],
    ["empty", "", "Enter the full name"],
    ["only spaces", "    ", "Enter the full name"],
    ["one letter", "A", "Use at least 2 characters"],
    ["201 characters", `A${"b".repeat(200)}`, "Use at most 200 characters"],
    ["a zero-width space", `Asha${ZWSP}Rao`, "Remove hidden characters (control or text-direction marks)"],
    ["a text-direction override", `Asha ${RLO}oaR`, "Remove hidden characters (control or text-direction marks)"],
    ["a NUL", `Asha${NUL}Rao`, "Remove hidden characters (control or text-direction marks)"],
    ["a byte-order mark inside a word", "As\uFEFFha", null],
    ["a formula", "=HYPERLINK(\"x\")", "Start the name with a letter"],
    ["a plus", "+91 Asha", "Start the name with a letter"],
    ["an at sign", "@Asha", "Start the name with a letter"],
    ["a digit first", "1 Asha", "Start the name with a letter"],
    ["a combining mark first", "\u0301Asha", "Start the name with a letter"],
    ["a number", 42, "Enter the full name"],
    ["null", null, "Enter the full name"],
  ])("refuses %s", (_label, value, message) => {
    const errors = errorsOf(staffFullName, value);
    if (message === null) {
      // The BOM is whitespace to JavaScript: collapsed to a space, never stored.
      expect(staffFullName.parse(value)).toBe("As ha");
      return;
    }
    expect(errors).toEqual({ "": [message] });
  });
});

describe("createStaffRequest", () => {
  it("accepts a new staff member, ids kept lower-case, department optional", () => {
    expect(createStaffRequest.parse(staff({ designationId: ID.toUpperCase() }))).toEqual({
      employeeNo: "DEMO-0007",
      fullName: "Asha Rao",
      designationId: ID,
      departmentId: null,
      joinedOn: "2026-01-05",
    });
    expect(createStaffRequest.parse(staff({ departmentId: ID })).departmentId).toBe(ID);
    expect(createStaffRequest.parse(staff({ departmentId: "  " })).departmentId).toBeNull();
  });

  it("refuses a missing or malformed field, each on its own path", () => {
    expect(errorsOf(createStaffRequest, {})).toEqual({
      employeeNo: ["An employee number has 2 to 32 letters, digits or hyphens, and starts with a letter or digit"],
      fullName: ["Enter the full name"],
      designationId: ["Choose the designation"],
      joinedOn: ["Enter a real date as YYYY-MM-DD"],
    });
    expect(errorsOf(createStaffRequest, staff({ designationId: "IT_ADMIN" }))).toEqual({ designationId: ["Choose the designation"] });
    expect(errorsOf(createStaffRequest, staff({ departmentId: "HR" }))).toEqual({ departmentId: ["Choose the department"] });
    for (const joinedOn of ["2026-02-30", "05/01/2026", "2026-1-5", "2026-01-05T00:00:00Z", 20260105, ""]) {
      expect(errorsOf(createStaffRequest, staff({ joinedOn })), String(joinedOn)).toEqual({ joinedOn: ["Enter a real date as YYYY-MM-DD"] });
    }
  });

  it("refuses unknown keys, the status, a login and prototype keys", () => {
    for (const extra of [{ status: "ACTIVE" }, { userId: ID }, { username: "asha" }, { version: 0 }]) {
      expect(errorsOf(createStaffRequest, staff(extra)), JSON.stringify(extra)).not.toBeNull();
    }
    const hostile = JSON.parse(`{"__proto__": {"admin": true}, "constructor": {"prototype": {}}, ${JSON.stringify(staff()).slice(1)}`);
    expect(createStaffRequest.safeParse(hostile).success).toBe(false);
    expect({}.admin).toBeUndefined();
  });
});

describe("updateStaffRequest", () => {
  it("carries the version and only the fields that change", () => {
    expect(updateStaffRequest.parse({ version: 3, fullName: " Asha  Rao " })).toEqual({ version: 3, fullName: "Asha Rao" });
    expect(updateStaffRequest.parse({ version: 0, departmentId: null })).toEqual({ version: 0, departmentId: null });
    expect(updateStaffRequest.parse({ version: 1, status: "NOTICE" })).toEqual({ version: 1, status: "NOTICE" });
    expect(updateStaffRequest.parse({ version: 1, designationId: ID.toUpperCase() }).designationId).toBe(ID);
  });

  it("needs a change, but never hides a real error behind that message", () => {
    expect(errorsOf(updateStaffRequest, { version: 1 })).toEqual({ "": ["Change at least one field"] });
    expect(errorsOf(updateStaffRequest, { version: 1, fullName: "A" })).toEqual({ fullName: ["Use at least 2 characters"] });
  });

  it.each([
    ["EXITED (the staff exit sets it)", { status: "EXITED" }, "status"],
    ["an unknown status", { status: "FIRED" }, "status"],
    ["a lower-case status", { status: "active" }, "status"],
    ["a new employee number", { employeeNo: "X-1" }, ""],
    ["a new joining date", { joinedOn: "2026-01-01" }, ""],
    ["a login change", { username: "x" }, ""],
  ])("refuses %s", (_label, extra, path) => {
    const errors = errorsOf(updateStaffRequest, { version: 1, fullName: "Asha Rao", ...extra });
    expect(errors).not.toBeNull();
    expect(Object.keys(errors)).toContain(path);
  });

  it.each([undefined, null, -1, 1.5, "1", 2 ** 31, Number.NaN, Infinity])("refuses version %s", (version) => {
    expect(errorsOf(updateStaffRequest, { version, fullName: "Asha Rao" })).toEqual({ version: ["Reload the record: its version is missing"] });
  });
});

describe("staffListQuery and staffIdParams", () => {
  it("a blank search means none; the status and cursor are bounded", () => {
    expect(staffListQuery.parse({})).toEqual({});
    expect(staffListQuery.parse({ q: "  " })).toEqual({ q: null });
    expect(staffListQuery.parse({ q: " demo-00 ", status: "NOTICE", cursor: "abc" })).toEqual({ q: "demo-00", status: "NOTICE", cursor: "abc" });
    expect(errorsOf(staffListQuery, { q: "a" })).toEqual({ q: ["Type at least 2 characters"] });
    expect(errorsOf(staffListQuery, { q: "a".repeat(61) })).toEqual({ q: ["Use at most 60 characters"] });
    expect(errorsOf(staffListQuery, { q: `as${RLO}ha` })).toEqual({ q: ["Remove hidden characters (control or text-direction marks)"] });
    expect(errorsOf(staffListQuery, { q: ["as", "ha"] })).toEqual({ q: ["Type a name or a number"] });
    expect(errorsOf(staffListQuery, { status: "active" })).toEqual({ status: ["Choose a staff status"] });
    expect(errorsOf(staffListQuery, { cursor: "c".repeat(101) })).toEqual({ cursor: ["Not a valid page"] });
    expect(errorsOf(staffListQuery, { login: "none" })).not.toBeNull();
  });

  it("an id is a UUID, kept lower-case", () => {
    expect(staffIdParams.parse({ id: ID.toUpperCase() })).toEqual({ id: ID });
    for (const id of ["new", "1", `${ID} `, `${ID}x`, ""]) expect(errorsOf(staffIdParams, { id }), id).toEqual({ id: ["Not a valid staff id"] });
  });
});

// ---- Departments (docs/specs/phase-0-departments.md, removed after the build and kept in git history)
describe("departmentCode", () => {
  it("upper-cases a code typed in ASCII, after trimming", () => {
    expect(departmentCode.parse("  ortho ")).toBe("ORTHO");
    expect(departmentCode.parse("front_office")).toBe("FRONT_OFFICE");
    expect(departmentCode.parse("ENT-2")).toBe("ENT-2");
    expect(departmentCode.parse("9")).toBe("9");
  });

  it.each([
    ["empty", ""],
    ["a hyphen first", "-ORTHO"],
    ["an underscore first", "_ORTHO"],
    ["a space inside", "GEN MED"],
    ["a slash", "GEN/MED"],
    ["33 characters", "A".repeat(33)],
    ["a dotless i (upper-cases to I)", "\u0131CU"],
    ["a Cyrillic look-alike", "\u0410NAESTH"],
    ["a formula", "=1+1"],
    ["a hidden character", `OR${ZWSP}THO`],
  ])("refuses %s", (_, value) => {
    expect(departmentCode.safeParse(value).success).toBe(false);
  });

  it("refuses what is not a string", () => {
    for (const v of [null, undefined, 7, ["ORTHO"], { code: "ORTHO" }, true]) expect(departmentCode.safeParse(v).success).toBe(false);
  });

  it("is the rule billing's catalogue uses", async () => {
    const billing = await import("./billing.js");
    expect(billing.departmentCode).toBe(departmentCode);
  });
});

describe("departmentName", () => {
  it("collapses spaces and keeps the case typed", () => {
    expect(departmentName.parse("  Obstetrics   and Gynaecology ")).toBe("Obstetrics and Gynaecology");
    expect(departmentName.parse("ENT")).toBe("ENT");
    expect(departmentName.parse("24x7 Pharmacy")).toBe("24x7 Pharmacy");
  });

  it.each([
    ["empty", "", "Enter the department's name"],
    ["only spaces", "   ", "Enter the department's name"],
    ["one character", "A", "Use at least 2 characters"],
    ["101 characters", "A".repeat(101), "Use at most 100 characters"],
    ["a formula", "=HYPERLINK(1)", "Start the name with a letter or digit"],
    ["a plus first", "+Cardiology", "Start the name with a letter or digit"],
    ["a text-direction mark", `Card${RLO}iology`, "Remove hidden characters (control or text-direction marks)"],
    ["a NUL", `Card${NUL}iology`, "Remove hidden characters (control or text-direction marks)"],
    ["a line break", "Cardio\nlogy", "Remove hidden characters (control or text-direction marks)"],
  ])("refuses %s, saying why", (_, value, message) => {
    expect(errorsOf(departmentName, value)?.[""]).toEqual([message]);
  });
});

describe("departmentChangeRequest", () => {
  const create = { op: "DEPARTMENT_CREATE", code: "ortho", name: "Orthopaedics" };

  it("takes the three kinds of line, and a note", () => {
    const parsed = departmentChangeRequest.parse({
      note: "Opening the orthopaedics OPD",
      lines: [create, { op: "DEPARTMENT_RENAME", code: "MEDICINE", name: "General Medicine" }, { op: "DEPARTMENT_DEACTIVATE", code: "OLD" }],
    });
    expect(parsed.note).toBe("Opening the orthopaedics OPD");
    expect(parsed.lines).toEqual([
      { op: "DEPARTMENT_CREATE", code: "ORTHO", name: "Orthopaedics" },
      { op: "DEPARTMENT_RENAME", code: "MEDICINE", name: "General Medicine" },
      { op: "DEPARTMENT_DEACTIVATE", code: "OLD" },
    ]);
    expect(DEPARTMENT_CHANGE_OPS).toEqual(["DEPARTMENT_CREATE", "DEPARTMENT_RENAME", "DEPARTMENT_DEACTIVATE"]);
  });

  it("makes the note optional, and a blank note null", () => {
    expect(departmentChangeRequest.parse({ lines: [create] }).note).toBeNull();
    expect(departmentChangeRequest.parse({ note: "  ", lines: [create] }).note).toBeNull();
  });

  it(`needs 1 to ${MAX_DEPARTMENT_LINES} lines`, () => {
    expect(errorsOf(departmentChangeRequest, { lines: [] })?.lines).toEqual(["Add at least one line"]);
    expect(errorsOf(departmentChangeRequest, {})?.lines).toBeTruthy();
    const many = Array.from({ length: MAX_DEPARTMENT_LINES + 1 }, (_, i) => ({ op: "DEPARTMENT_DEACTIVATE", code: `D${i}` }));
    expect(errorsOf(departmentChangeRequest, { lines: many })?.lines).toEqual([`At most ${MAX_DEPARTMENT_LINES} lines in one change`]);
    expect(departmentChangeRequest.safeParse({ lines: many.slice(0, MAX_DEPARTMENT_LINES) }).success).toBe(true);
  });

  it.each([
    ["an unknown op", { op: "DEPARTMENT_REACTIVATE", code: "OLD" }],
    ["no op", { code: "OLD" }],
    ["a create without a name", { op: "DEPARTMENT_CREATE", code: "ORTHO" }],
    ["a rename without a name", { op: "DEPARTMENT_RENAME", code: "ORTHO" }],
    ["a deactivation with a name", { op: "DEPARTMENT_DEACTIVATE", code: "ORTHO", name: "Orthopaedics" }],
    ["an id instead of a code", { op: "DEPARTMENT_DEACTIVATE", code: "ORTHO", id: ID }],
    ["an active flag", { op: "DEPARTMENT_CREATE", code: "ORTHO", name: "Orthopaedics", active: false }],
    ["a prototype key", JSON.parse('{"op":"DEPARTMENT_CREATE","code":"ORTHO","name":"Orthopaedics","__proto__":{"x":1}}')],
  ])("refuses a line with %s", (_, line) => {
    expect(departmentChangeRequest.safeParse({ lines: [line] }).success).toBe(false);
  });

  it("refuses unknown keys on the request", () => {
    expect(departmentChangeRequest.safeParse({ lines: [create], approvedBy: ID }).success).toBe(false);
    expect(departmentChangeRequest.safeParse({ lines: [create], note: "x".repeat(501) }).success).toBe(false);
  });

  it("names every line code once, in snake_case", () => {
    const codes = Object.values(DEPARTMENT_LINE_CODE);
    for (const c of codes) expect(c).toMatch(/^[a-z]+(_[a-z]+)*$/);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toContain("department_in_use");
  });

  it("takes a department change id in params", () => {
    expect(departmentChangeIdParams.parse({ id: ID.toUpperCase() })).toEqual({ id: ID });
    expect(departmentChangeIdParams.safeParse({ id: "1" }).success).toBe(false);
    expect(departmentChangeIdParams.safeParse({ id: ID, x: 1 }).success).toBe(false);
  });
});
