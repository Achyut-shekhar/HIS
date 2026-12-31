// OPD visit rules (pure).
import { describe, expect, it } from "vitest";
import { DOCTOR_REASON } from "#modules/hr/index.js";
import { initialStatus, minutesSince, visitDoctorProblem } from "./visits.policy.js";

describe("initialStatus", () => {
  it("only a cash visit priced above zero waits for the cashier; anything else gets its token at once", () => {
    expect(initialStatus("CASH", { status: "PRICED", amountPaise: 1 })).toBe("REGISTERED");
    expect(initialStatus("CASH", { status: "PRICED", amountPaise: 0 })).toBe("WAITING");
    expect(initialStatus("CASH", { status: "NO_TARIFF", reason: "NOT_IN_LIST" })).toBe("WAITING");
    expect(initialStatus("PANEL", { status: "PRICED", amountPaise: 80_000 })).toBe("WAITING");
    expect(initialStatus("PANEL", { status: "NO_TARIFF", reason: "NOT_IN_LIST_OR_CASH" })).toBe("WAITING");
  });
});

describe("visitDoctorProblem", () => {
  const now = new Date("2026-12-16T05:00:00Z");
  const facts = (over = {}) => ({
    staffStatus: "ACTIVE",
    departmentId: "dep-1",
    login: { kind: "HUMAN", status: "ACTIVE", hasPassword: true, accessEndsAt: null },
    doctorRole: true,
    registered: true,
    ...over,
  });

  it("hr's reasons first, then the department", () => {
    expect(visitDoctorProblem(facts(), "dep-1", now)).toBeNull();
    expect(visitDoctorProblem(facts(), "dep-2", now)).toBe("NOT_IN_DEPARTMENT");
    expect(visitDoctorProblem(facts({ departmentId: null }), "dep-1", now)).toBe("NOT_IN_DEPARTMENT");
    expect(visitDoctorProblem(facts({ staffStatus: "EXITED" }), "dep-2", now)).toBe(DOCTOR_REASON.STAFF_NOT_ACTIVE);
    expect(visitDoctorProblem(facts({ doctorRole: false }), "dep-1", now)).toBe(DOCTOR_REASON.NOT_A_DOCTOR);
    expect(visitDoctorProblem(facts({ registered: false }), "dep-1", now)).toBe(DOCTOR_REASON.NO_CURRENT_REGISTRATION);
    expect(visitDoctorProblem(facts({ login: null }), "dep-1", now)).toBe(DOCTOR_REASON.NO_ACTIVE_LOGIN);
  });
});

describe("minutesSince", () => {
  it("whole minutes, never below zero", () => {
    const t = new Date("2026-12-16T05:00:00Z");
    expect(minutesSince(t, new Date("2026-12-16T05:07:59Z"))).toBe(7);
    expect(minutesSince(t, new Date("2026-12-16T04:59:00Z"))).toBe(0);
  });
});
