// The approvals engine's pure rules: kind definitions, the registry, summaries
// and who may see or decide.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { requestApproval } from "./approvals.engine.js";
import { actorFromAuth, canDecide, checkKindDef, DEFAULT_TX_TIMEOUT_MS, mayView, summaryProblem, summaryText } from "./approvals.policy.js";
import { createApprovals } from "./index.js";

const ch = (...codes) => String.fromCharCode(...codes);
const fn = async () => ({});
const kind = (over = {}) => ({
  kind: "test.widget_change",
  title: "Widget change",
  approvePermission: "platform.users.manage",
  readPermission: "platform.users.read",
  lockName: "test.widgets",
  payload: fn,
  describe: fn,
  apply: fn,
  ...over,
});
const omit = (key) => {
  const k = kind();
  delete k[key];
  return k;
};

describe("checkKindDef", () => {
  it("returns a frozen copy with the defaults", () => {
    const def = kind();
    const checked = checkKindDef(def);
    expect(checked).not.toBe(def);
    expect(Object.isFrozen(checked)).toBe(true);
    expect(checked.txTimeoutMs).toBe(DEFAULT_TX_TIMEOUT_MS);
    expect(checked.annotate).toBeNull();
    expect(checked.onDecided).toBeNull();
    expect(checkKindDef(kind({ onDecided: fn })).onDecided).toBe(fn);
    expect(checkKindDef(kind({ txTimeoutMs: 15_000, annotate: fn })).txTimeoutMs).toBe(15_000);
  });

  it.each([
    ["an unregistered approve permission", kind({ approvePermission: "billing.widget.approve" })],
    ["an unregistered read permission", kind({ readPermission: "platform.users.see" })],
    ["a kind that is not dotted lower-case words", kind({ kind: "Test.Widget" })],
    ["a kind with one word", kind({ kind: "widget" })],
    ["a kind over 64 characters", kind({ kind: `test.${"w".repeat(60)}` })],
    ["a lock name lockByName refuses", kind({ lockName: "Test.Widgets" })],
    ["a missing lock name", omit("lockName")],
    ["a missing apply", omit("apply")],
    ["a missing payload", omit("payload")],
    ["a missing describe", omit("describe")],
    ["an annotate that is not a function", kind({ annotate: "yes" })],
    ["an onDecided that is not a function", kind({ onDecided: "yes" })],
    ["an empty title", kind({ title: "" })],
    ["a title with outer spaces", kind({ title: " Widget " })],
    ["a timeout under a second", kind({ txTimeoutMs: 999 })],
    ["a timeout over a minute", kind({ txTimeoutMs: 60_001 })],
    ["a fractional timeout", kind({ txTimeoutMs: 1500.5 })],
    ["an unknown key (a typo)", kind({ lockname: "test.widgets" })],
    ["not an object", null],
  ])("refuses %s", (_label, def) => {
    expect(() => checkKindDef(def)).toThrow(TypeError);
  });
});

describe("the registry", () => {
  it("refuses a second registration of a kind", () => {
    const approvals = createApprovals();
    approvals.registerKind(kind());
    expect(() => approvals.registerKind(kind({ title: "Again" }))).toThrow(/already registered/);
  });

  it("refuses a registration after module(), which freezes it", () => {
    const approvals = createApprovals();
    approvals.registerKind(kind());
    const mod = approvals.module();
    expect(mod.path).toBe("/approvals");
    expect(typeof mod.router).toBe("function");
    expect(() => approvals.registerKind(kind({ kind: "test.other_change" }))).toThrow(/frozen/);
  });

  it("keeps its own frozen copy: changing the definition afterwards changes nothing", () => {
    const approvals = createApprovals();
    const def = kind();
    approvals.registerKind(def);
    def.approvePermission = "patients.patient.read";
    const [registered] = approvals.kinds();
    expect(registered.approvePermission).toBe("platform.users.manage");
    expect(Object.isFrozen(approvals.kinds())).toBe(true);
    expect(Object.isFrozen(registered)).toBe(true);
  });

  it("a fresh instance has no kinds", () => {
    expect(createApprovals().kinds()).toEqual([]);
  });
});

describe("requestApproval refuses bad calls before touching the database", () => {
  const approvals = createApprovals();
  approvals.registerKind(kind());
  const registry = { get: (k) => approvals.kinds().find((d) => d.kind === k) ?? null };
  const tx = new Proxy({}, { get: () => () => Promise.reject(new Error("must not be called")) });

  it("an unregistered kind", async () => {
    await expect(requestApproval(registry, tx, { kind: "test.unknown_change", subjectId: randomUUID(), summary: "x" })).rejects.toThrow(/not registered/);
  });

  it.each([[undefined], ["not-a-uuid"], [42]])("a subject id of %j", async (subjectId) => {
    await expect(requestApproval(registry, tx, { kind: "test.widget_change", subjectId, summary: "Widgets" })).rejects.toThrow(TypeError);
  });

  it.each([["x".repeat(201)], ["Widgets\u0007"], ["Call 9876543210"], [""], [" Widgets"]])("the summary %j", async (summary) => {
    await expect(requestApproval(registry, tx, { kind: "test.widget_change", subjectId: randomUUID(), summary })).rejects.toThrow(TypeError);
  });
});

describe("summaryText", () => {
  it("hides a run of 10 or more digits in master text, so a summary built from it is accepted", () => {
    expect(summaryText("Acme Pharma 9876543210")).toBe("Acme Pharma …");
    expect(summaryText("A 123456789012 B 1234567890")).toBe("A … B …");
    expect(summaryText("Acme 123456789 Ltd")).toBe("Acme 123456789 Ltd"); // 9 digits stay
    expect(summaryProblem(`Purchase order PO-1: ${summaryText("Vendor 98765432109876")}, 1 line, ₹10.00`)).toBeNull();
  });
});

describe("summaryProblem", () => {
  it("accepts summaries built from codes, counts and dates", () => {
    // The last: a Hindi conjunct written with a zero-width joiner, which the database also accepts.
    for (const ok of ["From 2027-04-01: 24 lines (20 set, 4 end) on CASH, DEMO-TPA (+1 more); form", "x", "x".repeat(200), "123456789 lines", ch(0x915, 0x94d, 0x200d, 0x937)]) {
      expect(summaryProblem(ok), ok).toBeNull();
    }
  });

  it.each([
    ["201 characters", "x".repeat(201)],
    ["an empty summary", ""],
    ["leading spaces", " Widgets"],
    ["trailing spaces", "Widgets "],
    ["a control character", "Widgets\u0007"],
    ["a line break", "Widgets\nmore"],
    ["a tab", "Widgets\tmore"],
    ["a right-to-left override", `Widgets ${ch(0x202e)}more`],
    ["a line separator", `Widgets${ch(0x2028)}more`],
    ["a zero-width space", `Widgets${ch(0x200b)}more`],
    ["a soft hyphen", `Widgets${ch(0xad)}more`],
    ["an unpaired surrogate", `Widgets ${ch(0xd800)}`],
    ["a run of 10 digits", "Patient 9876543210"],
    ["an 11-digit UHID", "UHID 12345678901"],
    ["not text", 42],
  ])("refuses %s, without repeating it", (_label, summary) => {
    const problem = summaryProblem(summary);
    expect(problem).toEqual(expect.any(String));
    if (typeof summary === "string" && summary.length > 3) expect(problem).not.toContain(summary);
  });
});

describe("who may see and decide", () => {
  const def = checkKindDef(kind());
  const unit = randomUUID();
  const auth = (perms) => ({
    userId: randomUUID(),
    sessionId: randomUUID(),
    permissions: new Map(Object.entries(perms).map(([code, all]) => [code, { all, units: all ? new Set() : new Set([unit]) }])),
  });

  it("only a hospital-wide grant of the approve permission may approve", () => {
    expect(actorFromAuth(auth({ "platform.users.manage": true })).mayApprove(def)).toBe(true);
    const unitOnly = actorFromAuth(auth({ "platform.users.manage": false }));
    expect(unitOnly.mayApprove(def)).toBe(false);
    expect(unitOnly.unitsOnly("platform.users.manage")).toBe(true);
    const reader = actorFromAuth(auth({ "platform.users.read": true }));
    expect(reader.mayApprove(def)).toBe(false);
    expect(reader.unitsOnly("platform.users.manage")).toBe(false);
    expect(actorFromAuth(auth({})).mayApprove(def)).toBe(false);
  });

  it("the read or the approve permission, hospital-wide, may read", () => {
    expect(actorFromAuth(auth({ "platform.users.read": true })).mayRead(def)).toBe(true);
    expect(actorFromAuth(auth({ "platform.users.manage": true })).mayRead(def)).toBe(true);
    expect(actorFromAuth(auth({ "platform.users.read": false })).mayRead(def)).toBe(false);
    expect(actorFromAuth(auth({ "hr.staff.read": true })).mayRead(def)).toBe(false);
  });

  it("the requester may view their own request; a stranger may not", () => {
    const requester = actorFromAuth(auth({}));
    const request = { createdById: requester.userId, status: "PENDING" };
    expect(mayView(requester, def, request)).toBe(true);
    expect(mayView(actorFromAuth(auth({})), def, request)).toBe(false);
    expect(mayView(actorFromAuth(auth({ "platform.users.read": true })), def, request)).toBe(true);
  });

  it("canDecide: a pending request, someone else's, and the approve permission hospital-wide", () => {
    const approver = actorFromAuth(auth({ "platform.users.manage": true }));
    const other = { createdById: randomUUID(), status: "PENDING" };
    expect(canDecide(approver, def, other)).toBe(true);
    expect(canDecide(approver, def, { ...other, status: "APPROVED" })).toBe(false);
    expect(canDecide(approver, def, { ...other, createdById: approver.userId })).toBe(false);
    expect(canDecide(actorFromAuth(auth({ "platform.users.manage": false })), def, other)).toBe(false);
  });
});
