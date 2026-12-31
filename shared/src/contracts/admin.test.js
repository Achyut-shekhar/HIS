// Login, session and grant contracts: every rule is tried with the values a
// careless or hostile client could send (wrong types, look-alike letters,
// reserved names, passwords where none belong, unknown and prototype keys).
import { describe, expect, it } from "vitest";
import {
  createLoginRequest,
  DISABLE_REASONS,
  disableLoginRequest,
  enableLoginRequest,
  endSessionRequest,
  endSessionsRequest,
  grantRoleRequest,
  loginGrantParams,
  loginIdParams,
  loginListQuery,
  loginSessionParams,
  newUsername,
  RESERVED_USERNAMES,
  resetMfaRequest,
  resetPasswordRequest,
  revokeGrantRequest,
  unlockLoginRequest,
  USER_STATUSES,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
} from "./admin.js";

const ID = "8f3b1c2a-1d2e-4f5a-9b6c-7d8e9f0a1b2c";
const OTHER = "0b7e4c1d-2a3f-4e5d-8c6b-9a0f1e2d3c4b";
const RLO = String.fromCharCode(0x202e);
const USERNAME_MESSAGE = "A username has 3 to 32 letters, digits, dots, hyphens or underscores, and starts with a letter";

function errorsOf(schema, value) {
  const r = schema.safeParse(value);
  if (r.success) return null;
  const out = {};
  for (const i of r.error.issues) (out[i.path.join(".")] ??= []).push(i.message);
  return out;
}

describe("constants", () => {
  it("statuses match the database enum; reserved names and disable reasons are fixed", () => {
    expect(USER_STATUSES).toEqual(["ACTIVE", "LOCKED", "DISABLED"]);
    expect(RESERVED_USERNAMES).toEqual(["admin", "root", "system", "support", "test"]);
    expect(DISABLE_REASONS).toEqual(["LEFT_HOSPITAL", "LONG_LEAVE", "SECURITY_CONCERN", "OTHER"]);
    expect([USERNAME_MIN_LENGTH, USERNAME_MAX_LENGTH]).toEqual([3, 32]);
    for (const list of [USER_STATUSES, RESERVED_USERNAMES, DISABLE_REASONS]) expect(Object.isFrozen(list)).toBe(true);
  });
});

describe("newUsername", () => {
  it("is trimmed and lower-cased to ^[a-z][a-z0-9._-]*$, 3 to 32 characters", () => {
    expect(newUsername.parse(" Asha.Rao ")).toBe("asha.rao");
    expect(newUsername.parse("a_b")).toBe("a_b");
    expect(newUsername.parse("r-2")).toBe("r-2");
    expect(newUsername.parse(`a${"b".repeat(31)}`)).toHaveLength(32);
    // Only the exact reserved names are refused.
    expect(newUsername.parse("admin2")).toBe("admin2");
    expect(newUsername.parse("tester")).toBe("tester");
  });

  it.each(RESERVED_USERNAMES.flatMap((n) => [n, n.toUpperCase(), ` ${n} `]))("refuses the reserved name %j in any case", (value) => {
    expect(errorsOf(newUsername, value)).toEqual({ "": ["This username is reserved; choose another"] });
  });

  it.each([
    ["two characters", "ab"],
    ["33 characters", `a${"b".repeat(32)}`],
    ["a leading digit", "1asha"],
    ["a leading dot", ".asha"],
    ["a leading underscore", "_asha"],
    ["an inner space", "asha rao"],
    ["an at sign", "asha@rao"],
    ["a plus", "asha+1"],
    ["empty", ""],
    ["the Kelvin sign, which lower-cases to k", "\u212Aaran"],
    ["the dotted capital I, which lower-cases to i and a combining dot", "\u0130ndira"],
    ["Cyrillic a, which looks like a Latin a", "\u0430sha"],
    ["a full-width letter", "\uFF41sha"],
    ["a zero-width space", "as\u200Bha"],
    ["a text-direction override", `asha${RLO}`],
    ["SQL", "a'; DROP TABLE app_user;--"],
    ["a path", "../etc/passwd"],
  ])("refuses %s, without echoing it", (_label, value) => {
    expect(errorsOf(newUsername, value)).toEqual({ "": [USERNAME_MESSAGE] });
  });

  it.each([null, undefined, 123, true, ["asha"], { name: "asha" }])("refuses %j (not a string)", (value) => {
    expect(errorsOf(newUsername, value)).toEqual({ "": [USERNAME_MESSAGE] });
  });
});

describe("createLoginRequest", () => {
  it("takes the staff member and the username, nothing else", () => {
    expect(createLoginRequest.parse({ staffId: ID.toUpperCase(), username: "Asha.Rao" })).toEqual({ staffId: ID, username: "asha.rao" });
    expect(errorsOf(createLoginRequest, {})).toEqual({ staffId: ["Choose the staff member"], username: [USERNAME_MESSAGE] });
    expect(errorsOf(createLoginRequest, { staffId: "DEMO-0007", username: "asha" })).toEqual({ staffId: ["Choose the staff member"] });
  });

  it.each([
    ["a password (the server makes a one-time password)", { password: "chosen by the admin" }],
    ["a password hash", { passwordHash: "$argon2id$v=19$..." }],
    ["a kind (only HUMAN logins are made here)", { kind: "SERVICE" }],
    ["a status", { status: "ACTIVE" }],
    ["roles", { roles: ["it_admin"] }],
    ["mustChangePassword", { mustChangePassword: false }],
  ])("refuses %s", (_label, extra) => {
    expect(createLoginRequest.safeParse({ staffId: ID, username: "asha", ...extra }).success).toBe(false);
  });

  it("refuses prototype keys", () => {
    const hostile = JSON.parse(`{"__proto__": {"isAdmin": true}, "staffId": "${ID}", "username": "asha"}`);
    expect(createLoginRequest.safeParse(hostile).success).toBe(false);
    expect({}.isAdmin).toBeUndefined();
  });
});

describe("disableLoginRequest", () => {
  it("takes a reason code, never free text", () => {
    for (const reason of DISABLE_REASONS) expect(disableLoginRequest.parse({ reason })).toEqual({ reason });
    for (const reason of [undefined, null, "", "left_hospital", "Left the hospital on 3 March", "OTHER ", 1]) {
      expect(errorsOf(disableLoginRequest, { reason }), String(reason)).toEqual({ reason: ["Choose why this login is disabled"] });
    }
    expect(errorsOf(disableLoginRequest, { reason: "OTHER", note: "Asha Rao, 9876543210" })).not.toBeNull();
  });
});

describe("actions without fields", () => {
  it.each([
    ["resetPasswordRequest", resetPasswordRequest],
    ["enableLoginRequest", enableLoginRequest],
    ["unlockLoginRequest", unlockLoginRequest],
    ["endSessionsRequest", endSessionsRequest],
    ["endSessionRequest", endSessionRequest],
    ["resetMfaRequest", resetMfaRequest],
    ["revokeGrantRequest", revokeGrantRequest],
  ])("%s takes {} and refuses anything sent", (_name, schema) => {
    expect(schema.parse({})).toEqual({});
    for (const body of [{ password: "x" }, { newPassword: "a chosen one" }, { userId: ID }, { reason: "OTHER" }]) {
      expect(schema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    expect(schema.safeParse(null).success).toBe(false);
    expect(schema.safeParse([]).success).toBe(false);
  });
});

describe("grantRoleRequest", () => {
  it("is hospital-wide unless a unit is given; the expiry is optional", () => {
    expect(grantRoleRequest.parse({ roleId: ID.toUpperCase() })).toEqual({ roleId: ID, unitId: null, expiresAt: null });
    expect(grantRoleRequest.parse({ roleId: ID, unitId: OTHER, expiresAt: "2027-03-31T18:30:00.000Z" })).toEqual({
      roleId: ID,
      unitId: OTHER,
      expiresAt: "2027-03-31T18:30:00.000Z",
    });
    expect(grantRoleRequest.parse({ roleId: ID, unitId: "", expiresAt: " " })).toEqual({ roleId: ID, unitId: null, expiresAt: null });
    expect(grantRoleRequest.parse({ roleId: ID, expiresAt: "2027-04-01T00:00:00+05:30" }).expiresAt).toBe("2027-04-01T00:00:00+05:30");
  });

  it.each([
    ["no role", {}, "roleId", "Choose the role"],
    ["a role code instead of an id", { roleId: "it_admin" }, "roleId", "Choose the role"],
    ["a unit code instead of an id", { roleId: ID, unitId: "OPD-1" }, "unitId", "Choose the unit"],
    ["a date without a time", { roleId: ID, expiresAt: "2027-03-31" }, "expiresAt", "Enter the end as a date and time, such as 2027-03-31T18:30:00Z"],
    ["a time without an offset", { roleId: ID, expiresAt: "2027-03-31T18:30:00" }, "expiresAt", "Enter the end as a date and time, such as 2027-03-31T18:30:00Z"],
    ["an impossible date", { roleId: ID, expiresAt: "2027-02-30T00:00:00Z" }, "expiresAt", "Enter the end as a date and time, such as 2027-03-31T18:30:00Z"],
    ["epoch milliseconds", { roleId: ID, expiresAt: 1806000000000 }, "expiresAt", "Enter the end as a date and time, such as 2027-03-31T18:30:00Z"],
  ])("refuses %s", (_label, body, path, message) => {
    expect(errorsOf(grantRoleRequest, body)).toEqual({ [path]: [message] });
  });

  it("refuses a user id in the body (it comes from the path) and any other key", () => {
    for (const extra of [{ userId: OTHER }, { revokedAt: null }, { permissions: ["platform.users.manage"] }]) {
      expect(grantRoleRequest.safeParse({ roleId: ID, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
  });
});

describe("lists and ids", () => {
  it("loginListQuery: a blank search means none; status and cursor are bounded", () => {
    expect(loginListQuery.parse({})).toEqual({});
    expect(loginListQuery.parse({ q: "", status: "LOCKED", cursor: "abc" })).toEqual({ q: null, status: "LOCKED", cursor: "abc" });
    expect(loginListQuery.parse({ q: " asha  rao " }).q).toBe("asha rao");
    expect(errorsOf(loginListQuery, { status: "locked" })).toEqual({ status: ["Choose ACTIVE, LOCKED or DISABLED"] });
    expect(errorsOf(loginListQuery, { q: `ad${RLO}min` })).toEqual({ q: ["Remove hidden characters (control or text-direction marks)"] });
    expect(errorsOf(loginListQuery, { cursor: ["a", "b"] })).toEqual({ cursor: ["Not a valid page"] });
    expect(errorsOf(loginListQuery, { kind: "SYSTEM" })).not.toBeNull();
  });

  it("ids are UUIDs, kept lower-case", () => {
    expect(loginIdParams.parse({ id: ID.toUpperCase() })).toEqual({ id: ID });
    expect(loginSessionParams.parse({ id: ID, sessionId: OTHER.toUpperCase() })).toEqual({ id: ID, sessionId: OTHER });
    expect(loginGrantParams.parse({ id: ID, grantId: OTHER })).toEqual({ id: ID, grantId: OTHER });
    expect(errorsOf(loginIdParams, { id: "me" })).toEqual({ id: ["Not a valid login id"] });
    expect(errorsOf(loginSessionParams, { id: ID, sessionId: "all" })).toEqual({ sessionId: ["Not a valid session id"] });
    expect(errorsOf(loginGrantParams, { id: ID, grantId: "1" })).toEqual({ grantId: ["Not a valid grant id"] });
  });
});
