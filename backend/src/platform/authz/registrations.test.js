// The registration rules on their own (R5, R10). test/registration-db.test.js
// checks the SQL copy of "current" against isCurrentRegistration on the same rows.
import { describe, expect, it } from "vitest";
import { currentProfessions, grantsInEffect, isCurrentRegistration, isPastLastValidDay, needsRegistrations, notInEffect } from "./registrations.js";

const TODAY = "2026-12-15";
const VERIFIED = new Date("2026-12-01T05:00:00Z");
const NAME = "Asha Rao";
const reg = (over = {}) => ({ profession: "MEDICAL", verifiedAt: VERIFIED, revokedAt: null, validUntil: null, registeredName: NAME, staffName: NAME, ...over });
const grant = (code, requiredProfession = null) => ({ unitId: null, role: { code, requiredProfession, permissions: [] } });

describe("isCurrentRegistration", () => {
  it("is current when verified, not revoked, and with no last valid day", () => {
    expect(isCurrentRegistration(reg(), TODAY)).toBe(true);
  });

  it("is current on its last valid day and not the day after", () => {
    expect(isCurrentRegistration(reg({ validUntil: "2026-12-15" }), TODAY)).toBe(true);
    expect(isCurrentRegistration(reg({ validUntil: "2026-12-16" }), TODAY)).toBe(true);
    expect(isCurrentRegistration(reg({ validUntil: "2026-12-14" }), TODAY)).toBe(false);
    expect(isCurrentRegistration(reg({ validUntil: "2026-12-15" }), "2026-12-16")).toBe(false);
  });

  it("is not current before it is verified", () => {
    expect(isCurrentRegistration(reg({ verifiedAt: null }), TODAY)).toBe(false);
    expect(isCurrentRegistration(reg({ verifiedAt: undefined }), TODAY)).toBe(false);
  });

  it("is not current once revoked, whatever its dates", () => {
    expect(isCurrentRegistration(reg({ revokedAt: new Date("2026-12-10T00:00:00Z") }), TODAY)).toBe(false);
    expect(isCurrentRegistration(reg({ revokedAt: new Date(), validUntil: "2030-01-01" }), TODAY)).toBe(false);
  });

  it("is not current once the staff member's name differs from the name it was entered under (any difference)", () => {
    expect(isCurrentRegistration(reg({ staffName: "Asha R. Kumar" }), TODAY)).toBe(false);
    expect(isCurrentRegistration(reg({ staffName: "asha rao" }), TODAY)).toBe(false);
    expect(isCurrentRegistration(reg({ staffName: "Asha  Rao" }), TODAY)).toBe(false);
    expect(isCurrentRegistration(reg({ registeredName: "Asha Kumar", staffName: "Asha Kumar" }), TODAY)).toBe(true);
    // The name never rescues a registration that is otherwise not current.
    expect(isCurrentRegistration(reg({ revokedAt: VERIFIED }), TODAY)).toBe(false);
  });

  it("needs both names: one missing is a bug, never a silent match", () => {
    expect(() => isCurrentRegistration(reg({ registeredName: undefined }), TODAY)).toThrow(TypeError);
    expect(() => isCurrentRegistration(reg({ staffName: undefined }), TODAY)).toThrow(TypeError);
    expect(() => isCurrentRegistration(reg({ registeredName: undefined, staffName: undefined }), TODAY)).toThrow(TypeError);
    expect(() => isCurrentRegistration(reg({ registeredName: null, staffName: null }), TODAY)).toThrow(TypeError);
  });

  it("refuses a today or a last valid day that is not a date", () => {
    expect(() => isCurrentRegistration(reg(), "15/12/2026")).toThrow(TypeError);
    expect(() => isCurrentRegistration(reg(), new Date())).toThrow(TypeError);
    expect(() => isCurrentRegistration(reg({ validUntil: new Date() }), TODAY)).toThrow(TypeError);
    expect(() => isCurrentRegistration(reg({ validUntil: "2026-02-30" }), TODAY)).toThrow(TypeError);
    expect(() => isCurrentRegistration(null, TODAY)).toThrow(TypeError);
  });
});

describe("isPastLastValidDay", () => {
  it("is true only the day after the last valid day; never without one", () => {
    expect(isPastLastValidDay(reg({ validUntil: "2026-12-15" }), TODAY)).toBe(false);
    expect(isPastLastValidDay(reg({ validUntil: "2026-12-14" }), TODAY)).toBe(true);
    expect(isPastLastValidDay(reg({ validUntil: null }), TODAY)).toBe(false);
    expect(() => isPastLastValidDay(reg(), "15/12/2026")).toThrow(TypeError);
  });
});

describe("currentProfessions", () => {
  it("collects the professions held now, ignoring lapsed, revoked and unverified rows", () => {
    const held = currentProfessions(
      [
        reg(),
        reg({ profession: "PHARMACY", validUntil: "2026-12-14" }),
        reg({ profession: "NURSING", revokedAt: new Date() }),
        reg({ profession: "NURSING", verifiedAt: null }),
      ],
      TODAY,
    );
    expect([...held]).toEqual(["MEDICAL"]);
  });

  it("counts a profession when any one of its registrations is current", () => {
    const held = currentProfessions([reg({ validUntil: "2026-01-01" }), reg({ validUntil: "2027-01-01" })], TODAY);
    expect(held.has("MEDICAL")).toBe(true);
  });
});

describe("needsRegistrations", () => {
  it("is true only when some grant is of a role with a required profession", () => {
    expect(needsRegistrations([])).toBe(false);
    expect(needsRegistrations([grant("billing_clerk"), grant("it_admin")])).toBe(false);
    expect(needsRegistrations([grant("billing_clerk"), grant("doctor", "MEDICAL")])).toBe(true);
  });
});

describe("grantsInEffect", () => {
  const grants = [grant("billing_clerk"), grant("doctor", "MEDICAL"), grant("pharmacist", "PHARMACY")];

  it("keeps every non-clinical grant and drops clinical ones without a current registration", () => {
    expect(grantsInEffect(grants, [], TODAY).map((g) => g.role.code)).toEqual(["billing_clerk"]);
  });

  it("keeps a clinical grant while its profession's registration is current", () => {
    const kept = grantsInEffect(grants, [reg()], TODAY).map((g) => g.role.code);
    expect(kept).toEqual(["billing_clerk", "doctor"]);
  });

  it("drops it the day after the last valid day", () => {
    const regs = [reg({ validUntil: TODAY }), reg({ profession: "PHARMACY", validUntil: TODAY })];
    expect(grantsInEffect(grants, regs, TODAY).map((g) => g.role.code)).toEqual(["billing_clerk", "doctor", "pharmacist"]);
    expect(grantsInEffect(grants, regs, "2026-12-16").map((g) => g.role.code)).toEqual(["billing_clerk"]);
  });

  it("does not let one profession's registration back another's role", () => {
    expect(grantsInEffect(grants, [reg({ profession: "NURSING" })], TODAY).map((g) => g.role.code)).toEqual(["billing_clerk"]);
  });

  it("drops a clinical grant whose registration was revoked", () => {
    expect(grantsInEffect(grants, [reg({ revokedAt: new Date() })], TODAY).map((g) => g.role.code)).toEqual(["billing_clerk"]);
  });

  it("drops a clinical grant once the staff member's name differs from the registration's", () => {
    expect(grantsInEffect(grants, [reg({ staffName: "Asha Kumar" })], TODAY).map((g) => g.role.code)).toEqual(["billing_clerk"]);
  });
});

describe("notInEffect", () => {
  it("names the missing registration, or null", () => {
    expect(notInEffect(null, new Set())).toBe(null);
    expect(notInEffect("MEDICAL", new Set(["MEDICAL"]))).toBe(null);
    expect(notInEffect("MEDICAL", new Set(["PHARMACY"]))).toBe("registration");
    expect(notInEffect("PHARMACY", new Set())).toBe("registration");
  });
});
