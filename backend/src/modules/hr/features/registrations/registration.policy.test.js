// The registration rules that need no database: status (R5), expiring soon,
// the entry's dates (R4), why a waiting request is blocked, and the summary.
// A registration counts only under the name it was entered with (review fix 1).
import { describe, expect, it } from "vitest";
import { HttpProblem } from "#platform/http/problem.js";
import { checkNewRegistration, isExpiringSoon, registrationBlockedBy, registrationStatus, registrationSummary } from "./registration.policy.js";

const TODAY = "2026-12-15";
const AT = new Date("2026-12-01T05:00:00Z");
const NAME = "Asha Rao";
const row = (over = {}) => ({ verifiedAt: null, revokedAt: null, validUntil: null, registeredName: NAME, staffName: NAME, approvalStatus: "PENDING", ...over });

describe("registrationStatus", () => {
  it("follows the request until it is verified", () => {
    for (const s of ["PENDING", "REJECTED", "WITHDRAWN"]) expect(registrationStatus(row({ approvalStatus: s }), TODAY)).toBe(s);
  });

  it("is VERIFIED through its last valid day, EXPIRED after, REVOKED once revoked whatever the dates", () => {
    const v = (over) => row({ verifiedAt: AT, approvalStatus: "APPROVED", ...over });
    expect(registrationStatus(v({}), TODAY)).toBe("VERIFIED");
    expect(registrationStatus(v({ validUntil: TODAY }), TODAY)).toBe("VERIFIED");
    expect(registrationStatus(v({ validUntil: "2026-12-14" }), TODAY)).toBe("EXPIRED");
    expect(registrationStatus(v({ revokedAt: AT, validUntil: "2030-01-01" }), TODAY)).toBe("REVOKED");
    expect(registrationStatus(v({ revokedAt: AT, validUntil: "2020-01-01" }), TODAY)).toBe("REVOKED");
  });

  it("is NAME_CHANGED once the staff member's name differs from the one it was entered under; EXPIRED and REVOKED come first", () => {
    const v = (over) => row({ verifiedAt: AT, approvalStatus: "APPROVED", staffName: "Asha Kumar", ...over });
    expect(registrationStatus(v({}), TODAY)).toBe("NAME_CHANGED");
    expect(registrationStatus(v({ validUntil: TODAY }), TODAY)).toBe("NAME_CHANGED");
    expect(registrationStatus(v({ validUntil: "2026-12-14" }), TODAY)).toBe("EXPIRED");
    expect(registrationStatus(v({ revokedAt: AT }), TODAY)).toBe("REVOKED");
    // Renamed back: it counts again (it is the name the verifier checked).
    expect(registrationStatus(v({ staffName: NAME }), TODAY)).toBe("VERIFIED");
    // A waiting one follows its request whatever the names (approving it is refused instead: staff_renamed).
    expect(registrationStatus(row({ staffName: "Asha Kumar" }), TODAY)).toBe("PENDING");
  });

  it("an unverified registration whose request was approved, or that has none, is a broken guarantee: it throws", () => {
    expect(() => registrationStatus(row({ approvalStatus: "APPROVED" }), TODAY)).toThrow(/broken|waiting/);
    expect(() => registrationStatus(row({ approvalStatus: null }), TODAY)).toThrow();
    expect(() => registrationStatus(row(), "15-12-2026")).toThrow(TypeError);
  });
});

describe("isExpiringSoon", () => {
  const v = (validUntil) => row({ verifiedAt: AT, validUntil });
  it("is true for a current registration whose last valid day is at most 30 days away", () => {
    expect(isExpiringSoon(v(TODAY), TODAY)).toBe(true);
    expect(isExpiringSoon(v("2027-01-14"), TODAY)).toBe(true); // 30 days
    expect(isExpiringSoon(v("2027-01-15"), TODAY)).toBe(false); // 31 days
    expect(isExpiringSoon(v(null), TODAY)).toBe(false);
    expect(isExpiringSoon(v("2026-12-14"), TODAY)).toBe(false); // expired, not expiring
    expect(isExpiringSoon(row({ validUntil: TODAY }), TODAY)).toBe(false); // not verified
    expect(isExpiringSoon(row({ verifiedAt: AT, revokedAt: AT, validUntil: TODAY }), TODAY)).toBe(false);
    expect(isExpiringSoon(row({ verifiedAt: AT, validUntil: TODAY, staffName: "Asha Kumar" }), TODAY)).toBe(false); // name changed: not current
  });
});

describe("checkNewRegistration", () => {
  const fields = (fn) => {
    try {
      fn();
      return [];
    } catch (err) {
      expect(err).toBeInstanceOf(HttpProblem);
      expect(err.status).toBe(422);
      return err.extra.errors.map((e) => e.field);
    }
  };
  it("refuses a registration date after today and a last valid day before today, both at once", () => {
    expect(fields(() => checkNewRegistration({ registeredOn: TODAY, validUntil: TODAY }, TODAY))).toEqual([]);
    expect(fields(() => checkNewRegistration({ registeredOn: null, validUntil: null }, TODAY))).toEqual([]);
    expect(fields(() => checkNewRegistration({ registeredOn: "2026-12-16", validUntil: null }, TODAY))).toEqual(["registeredOn"]);
    expect(fields(() => checkNewRegistration({ registeredOn: null, validUntil: "2026-12-14" }, TODAY))).toEqual(["validUntil"]);
    expect(fields(() => checkNewRegistration({ registeredOn: "2026-12-16", validUntil: "2026-12-14" }, TODAY))).toEqual(["registeredOn", "validUntil"]);
  });
});

describe("registrationBlockedBy", () => {
  const names = (staffName = NAME) => ({ registeredName: NAME, staffName });
  it("staff_exited first, then staff_renamed, then registration_expired (the day after the last valid day), else null", () => {
    expect(registrationBlockedBy({ staffStatus: "ACTIVE", validUntil: TODAY, ...names() }, TODAY)).toBeNull();
    expect(registrationBlockedBy({ staffStatus: "SUSPENDED", validUntil: null, ...names() }, TODAY)).toBeNull();
    expect(registrationBlockedBy({ staffStatus: "ACTIVE", validUntil: "2026-12-14", ...names() }, TODAY)).toBe("registration_expired");
    expect(registrationBlockedBy({ staffStatus: "EXITED", validUntil: "2026-12-14", ...names() }, TODAY)).toBe("staff_exited");
    expect(registrationBlockedBy({ staffStatus: "ACTIVE", validUntil: null, ...names("Asha Kumar") }, TODAY)).toBe("staff_renamed");
    expect(registrationBlockedBy({ staffStatus: "ACTIVE", validUntil: "2026-12-14", ...names("Asha Kumar") }, TODAY)).toBe("staff_renamed");
    expect(registrationBlockedBy({ staffStatus: "EXITED", validUntil: null, ...names("Asha Kumar") }, TODAY)).toBe("staff_exited");
  });

  it("needs both names", () => {
    expect(() => registrationBlockedBy({ staffStatus: "ACTIVE", validUntil: null }, TODAY)).toThrow(TypeError);
  });
});

describe("registrationSummary", () => {
  it("names the profession in words and the employee number, never a run of 10 digits", () => {
    expect(registrationSummary({ profession: "MEDICAL", employeeNo: "DEMO-0003" })).toBe("Medical (doctor) registration for DEMO-0003");
    expect(registrationSummary({ profession: "PHARMACY", employeeNo: "E-12" })).toBe("Pharmacy registration for E-12");
    expect(registrationSummary({ profession: "NURSING", employeeNo: "E9876543210" })).toBe("Nursing registration for a staff member");
    expect(() => registrationSummary({ profession: "DENTAL", employeeNo: "E-1" })).toThrow(TypeError);
  });
});
