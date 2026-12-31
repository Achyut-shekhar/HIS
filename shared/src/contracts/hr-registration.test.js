// Professional registration contracts: every rule is tried with the values a
// careless or hostile client could send (wrong types, look-alike letters,
// hidden characters, formulas, oversized input, unknown and prototype keys).
import { describe, expect, it } from "vitest";
import {
  createRegistrationRequest,
  PROFESSION_WORDS,
  PROFESSIONS,
  REGISTRATION_REVOKE_REASONS,
  REGISTRATION_STATUSES,
  registrationCouncil,
  registrationNumber,
  revokeRegistrationRequest,
  staffRegistrationParams,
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

const reg = (over = {}) => ({ profession: "MEDICAL", council: "Uttarakhand Medical Council", registrationNo: "UK-12345", ...over });

describe("lists", () => {
  it("are frozen; every profession has words; statuses and reasons are as the spec says", () => {
    expect(PROFESSIONS).toEqual(["MEDICAL", "NURSING", "PHARMACY"]);
    expect(Object.keys(PROFESSION_WORDS).sort()).toEqual([...PROFESSIONS].sort());
    expect(REGISTRATION_STATUSES).toEqual(["PENDING", "VERIFIED", "EXPIRED", "NAME_CHANGED", "REVOKED", "REJECTED", "WITHDRAWN"]);
    expect(REGISTRATION_REVOKE_REASONS).toContain("OTHER");
    for (const l of [PROFESSIONS, PROFESSION_WORDS, REGISTRATION_STATUSES, REGISTRATION_REVOKE_REASONS]) expect(Object.isFrozen(l)).toBe(true);
  });
});

describe("registrationNumber", () => {
  it("removes spaces and upper-cases, so two spellings of one number match", () => {
    expect(registrationNumber.parse(" uk 12345 ")).toBe("UK12345");
    expect(registrationNumber.parse("mci/2019/0042")).toBe("MCI/2019/0042");
    expect(registrationNumber.parse("7")).toBe("7");
    expect(registrationNumber.parse("A".repeat(40))).toHaveLength(40);
  });

  it("refuses formulas, non-ASCII look-alikes, hidden characters, empty, oversized and non-strings", () => {
    for (const bad of ["", "   ", "=1+1", "+91", "-5", "@x", "/12", ".12", "A".repeat(41), "UKİ", "K123", `UK${ZWSP}1`, `UK${RLO}1`, `UK${NUL}1`, "UK_1", "UK#1", 12345, null, undefined, {}, []]) {
      expect(registrationNumber.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("never repeats the value in its message", () => {
    const msg = errorsOf(registrationNumber, "=HYPERLINK(1)")[""].join(" ");
    expect(msg).not.toContain("HYPERLINK");
  });
});

describe("registrationCouncil", () => {
  it("collapses spaces and keeps letters of any script", () => {
    expect(registrationCouncil.parse("  Delhi   Medical  Council ")).toBe("Delhi Medical Council");
    expect(registrationCouncil.parse("उत्तराखंड मेडिकल काउंसिल")).toBe("उत्तराखंड मेडिकल काउंसिल");
  });

  it("refuses short, long, formula-like, hidden characters and non-strings", () => {
    for (const bad of ["", "  ", "UK", "=cmd", "1 Council", "A".repeat(201), `Delhi${RLO}Council`, `Delhi${NUL}`, 5, null]) {
      expect(registrationCouncil.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("createRegistrationRequest", () => {
  it("accepts the minimum, with both dates null", () => {
    expect(createRegistrationRequest.parse(reg())).toEqual({ ...reg(), registrationNo: "UK-12345", registeredOn: null, validUntil: null });
  });

  it("takes blank dates as null and real dates as they are", () => {
    const out = createRegistrationRequest.parse(reg({ registeredOn: "2019-04-01", validUntil: " " }));
    expect(out).toMatchObject({ registeredOn: "2019-04-01", validUntil: null });
    expect(createRegistrationRequest.parse(reg({ registeredOn: "", validUntil: "2031-03-31" })).validUntil).toBe("2031-03-31");
  });

  it("refuses an unknown profession, an impossible date, and a last valid day not after the registration date", () => {
    expect(errorsOf(createRegistrationRequest, reg({ profession: "DENTAL" }))).toHaveProperty("profession");
    expect(errorsOf(createRegistrationRequest, reg({ profession: "medical" }))).toHaveProperty("profession");
    expect(errorsOf(createRegistrationRequest, reg({ registeredOn: "2026-02-30" }))).toHaveProperty("registeredOn");
    expect(errorsOf(createRegistrationRequest, reg({ validUntil: "31/03/2031" }))).toHaveProperty("validUntil");
    expect(errorsOf(createRegistrationRequest, reg({ registeredOn: "2026-01-01", validUntil: "2026-01-01" }))).toHaveProperty("validUntil");
    expect(errorsOf(createRegistrationRequest, reg({ registeredOn: "2026-01-02", validUntil: "2026-01-01" }))).toHaveProperty("validUntil");
  });

  it("reports the date-order rule only when everything else is valid", () => {
    const e = errorsOf(createRegistrationRequest, reg({ council: "", registeredOn: "2026-01-02", validUntil: "2026-01-01" }));
    expect(e).toHaveProperty("council");
    expect(e).not.toHaveProperty("validUntil");
  });

  it("refuses unknown and prototype keys, and fields the server sets", () => {
    for (const extra of [{ staffId: ID }, { status: "VERIFIED" }, { verifiedById: ID }, JSON.parse('{"__proto__": {"x": 1}}'), { constructor: "x" }]) {
      expect(createRegistrationRequest.safeParse({ ...reg(), ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it("refuses a missing body or a non-object", () => {
    for (const bad of [null, undefined, "x", [], 1]) expect(createRegistrationRequest.safeParse(bad).success).toBe(false);
  });
});

describe("revokeRegistrationRequest", () => {
  it("needs a reason; OTHER needs a note of 3 or more characters", () => {
    expect(revokeRegistrationRequest.parse({ reason: "ENTERED_IN_ERROR" })).toEqual({ reason: "ENTERED_IN_ERROR", note: null });
    expect(errorsOf(revokeRegistrationRequest, {})).toHaveProperty("reason");
    expect(errorsOf(revokeRegistrationRequest, { reason: "OTHER" })).toHaveProperty("note");
    expect(errorsOf(revokeRegistrationRequest, { reason: "OTHER", note: "ab" })).toHaveProperty("note");
    expect(revokeRegistrationRequest.parse({ reason: "OTHER", note: "  Council  letter 12  " })).toEqual({ reason: "OTHER", note: "Council letter 12" });
  });

  it("refuses an unknown reason, hidden characters in the note, and unknown keys", () => {
    expect(revokeRegistrationRequest.safeParse({ reason: "BECAUSE" }).success).toBe(false);
    expect(revokeRegistrationRequest.safeParse({ reason: "OTHER", note: `abc${RLO}d` }).success).toBe(false);
    expect(revokeRegistrationRequest.safeParse({ reason: "OTHER", note: "x".repeat(501) }).success).toBe(false);
    expect(revokeRegistrationRequest.safeParse({ reason: "ENTERED_IN_ERROR", version: 1 }).success).toBe(false);
  });
});

describe("staffRegistrationParams", () => {
  it("lower-cases both ids and refuses anything else", () => {
    expect(staffRegistrationParams.parse({ id: ID.toUpperCase(), registrationId: ID })).toEqual({ id: ID, registrationId: ID });
    expect(staffRegistrationParams.safeParse({ id: ID, registrationId: "1" }).success).toBe(false);
    expect(staffRegistrationParams.safeParse({ id: ID }).success).toBe(false);
    expect(staffRegistrationParams.safeParse({ id: ID, registrationId: ID, x: 1 }).success).toBe(false);
  });
});
