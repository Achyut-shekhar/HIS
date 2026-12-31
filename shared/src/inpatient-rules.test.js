import { describe, expect, it } from "vitest";
import {
  BED_STATES,
  BED_TRANSITIONS,
  BLOCKABLE_BED_STATES,
  admissionBalancePaise,
  canAllotBed,
  canAskForWaiver,
  canRefundDeposit,
  canTakeDeposit,
  canTransition,
  dayOfStay,
  depositAllowsAllotment,
  depositStatus,
  estimateLineTotalPaise,
  estimateTotalPaise,
  isBedAvailable,
  isLowBalance,
  nextBedStates,
  reservationExpiresAt,
  reservationState,
} from "./inpatient-rules.js";

const ALLOWED = [
  ["VACANT_CLEAN", "RESERVED"],
  ["VACANT_CLEAN", "OCCUPIED"],
  ["VACANT_CLEAN", "BLOCKED"],
  ["RESERVED", "VACANT_CLEAN"],
  ["RESERVED", "OCCUPIED"],
  ["OCCUPIED", "VACANT_DIRTY"],
  ["OCCUPIED", "VACANT_CLEAN"],
  ["VACANT_DIRTY", "CLEANING"],
  ["VACANT_DIRTY", "BLOCKED"],
  ["CLEANING", "VACANT_CLEAN"],
  ["CLEANING", "BLOCKED"],
  ["BLOCKED", "VACANT_DIRTY"],
];

describe("bed state machine (AD11)", () => {
  it("allows exactly the twelve listed steps and refuses every other pair", () => {
    for (const from of BED_STATES) for (const to of BED_STATES) {
      const allowed = ALLOWED.some(([a, b]) => a === from && b === to);
      expect(canTransition(from, to), `${from} -> ${to}`).toBe(allowed);
    }
    expect(ALLOWED).toHaveLength(12);
  });
  it("refuses unknown states, prototype names and a step to itself", () => {
    for (const x of ["", "vacant_clean", "__proto__", "constructor", null, undefined, 1]) {
      expect(canTransition(x, "RESERVED")).toBe(false);
      expect(canTransition("VACANT_CLEAN", x)).toBe(false);
    }
    expect(nextBedStates("__proto__")).toEqual([]);
    for (const s of BED_STATES) expect(canTransition(s, s)).toBe(false);
  });
  it("checks the reason of a step", () => {
    expect(canTransition("RESERVED", "VACANT_CLEAN", "EXPIRE")).toBe(true);
    expect(canTransition("RESERVED", "VACANT_CLEAN", "RELEASE")).toBe(true);
    expect(canTransition("RESERVED", "VACANT_CLEAN", "ALLOT")).toBe(false);
    expect(canTransition("OCCUPIED", "VACANT_CLEAN", "STAY_VOIDED")).toBe(true);
    expect(canTransition("OCCUPIED", "VACANT_DIRTY", "STAY_VOIDED")).toBe(false);
    expect(canTransition("BLOCKED", "VACANT_CLEAN", "UNBLOCK")).toBe(false); // unblock goes to To clean
    expect(canTransition("BLOCKED", "VACANT_DIRTY", "UNBLOCK")).toBe(true);
  });
  it("never leaves a bed OCCUPIED directly to cleaning, and the table is frozen", () => {
    expect(canTransition("OCCUPIED", "CLEANING")).toBe(false);
    expect(canTransition("OCCUPIED", "BLOCKED")).toBe(false);
    expect(Object.isFrozen(BED_TRANSITIONS)).toBe(true);
    expect(Object.isFrozen(BED_TRANSITIONS.VACANT_CLEAN)).toBe(true);
    expect(() => {
      "use strict";
      BED_TRANSITIONS.OCCUPIED.CLEANING = ["X"];
    }).toThrow();
  });
  it("lets a nurse block only a vacant, dirty or cleaning bed", () => {
    for (const s of BED_STATES) expect(BLOCKABLE_BED_STATES.includes(s) === canTransition(s, "BLOCKED")).toBe(true);
  });
});

describe("reservations (AD4 item 5)", () => {
  const at = "2026-12-18T05:00:00.000Z";
  it("expires exactly four hours later", () => {
    expect(reservationExpiresAt(at)).toBe("2026-12-18T09:00:00.000Z");
    expect(reservationExpiresAt(new Date(at))).toBe("2026-12-18T09:00:00.000Z");
  });
  it("is live up to the last millisecond and expired at exactly four hours", () => {
    const r = { expiresAt: "2026-12-18T09:00:00.000Z", releasedAt: null };
    expect(reservationState(r, "2026-12-18T08:59:59.999Z")).toBe("LIVE");
    expect(reservationState(r, "2026-12-18T09:00:00.000Z")).toBe("EXPIRED");
    expect(reservationState(r, "2026-12-18T09:00:00.001Z")).toBe("EXPIRED");
    expect(reservationState({ ...r, releasedAt: "2026-12-18T06:00:00Z" }, "2026-12-18T06:30:00Z")).toBe("RELEASED");
  });
  it("keeps a transfer hold (no expiry) live until released", () => {
    expect(reservationState({ expiresAt: null, releasedAt: null }, "2030-01-01T00:00:00Z")).toBe("LIVE");
    expect(reservationState({ releasedAt: null }, "2030-01-01T00:00:00Z")).toBe("LIVE");
  });
  it("refuses a bad instant", () => {
    expect(() => reservationExpiresAt("not a time")).toThrow(TypeError);
    expect(() => reservationState({ expiresAt: "x", releasedAt: null }, "2026-12-18T09:00:00Z")).toThrow(TypeError);
  });
  it("treats an expired reservation as available, a live one not", () => {
    const now = "2026-12-18T09:00:00.000Z";
    const reserved = (expiresAt) => ({ state: "RESERVED", reservation: { expiresAt, releasedAt: null, admissionId: "a1" } });
    expect(isBedAvailable({ state: "VACANT_CLEAN", reservation: null }, now)).toBe(true);
    expect(isBedAvailable(reserved("2026-12-18T09:00:00.000Z"), now)).toBe(true);
    expect(isBedAvailable(reserved("2026-12-18T09:00:00.001Z"), now)).toBe(false);
    for (const state of ["OCCUPIED", "VACANT_DIRTY", "CLEANING", "BLOCKED"]) expect(isBedAvailable({ state, reservation: null }, now)).toBe(false);
  });
  it("lets the holder allot a live reservation, and nobody else", () => {
    const now = "2026-12-18T08:00:00Z";
    const bed = { state: "RESERVED", reservation: { expiresAt: "2026-12-18T09:00:00Z", releasedAt: null, admissionId: "a1" } };
    expect(canAllotBed(bed, "a1", now)).toBe(true);
    expect(canAllotBed(bed, "a2", now)).toBe(false);
    expect(canAllotBed(bed, "a2", "2026-12-18T09:00:00Z")).toBe(true); // expired: anyone
    expect(canAllotBed({ state: "OCCUPIED", reservation: null }, "a1", now)).toBe(false);
    expect(canAllotBed({ state: "RESERVED", reservation: { expiresAt: null, releasedAt: null, admissionId: null, transferId: "t1" } }, "a1", now)).toBe(false);
  });
});

describe("deposit status (AD4 item 3, AD17)", () => {
  const cash = { payerKind: "CASH", isEmergency: false, minimumPaise: 500_000 };
  it("is MET at exactly the minimum and SHORT one paisa below, with the shortfall", () => {
    expect(depositStatus({ ...cash, depositedPaise: 500_000 })).toEqual({ status: "MET", shortByPaise: 0 });
    expect(depositStatus({ ...cash, depositedPaise: 499_999 })).toEqual({ status: "SHORT", shortByPaise: 1 });
    expect(depositStatus({ ...cash, depositedPaise: 0 })).toEqual({ status: "SHORT", shortByPaise: 500_000 });
    expect(depositStatus({ ...cash, depositedPaise: 900_000 }).status).toBe("MET");
  });
  it("exempts emergency first, then panel", () => {
    expect(depositStatus({ ...cash, isEmergency: true, depositedPaise: 0 }).status).toBe("NOT_NEEDED_EMERGENCY");
    expect(depositStatus({ ...cash, payerKind: "PANEL", depositedPaise: 0 }).status).toBe("NOT_NEEDED_PANEL");
    expect(depositStatus({ ...cash, payerKind: "PANEL", isEmergency: true, depositedPaise: 0 }).status).toBe("NOT_NEEDED_EMERGENCY");
  });
  it("follows the waiver, and MET wins once the deposits reach the minimum", () => {
    expect(depositStatus({ ...cash, depositedPaise: 100, waiver: "PENDING" })).toEqual({ status: "WAIVER_PENDING", shortByPaise: 499_900 });
    expect(depositStatus({ ...cash, depositedPaise: 100, waiver: "APPROVED" })).toEqual({ status: "WAIVED", shortByPaise: 499_900 });
    expect(depositStatus({ ...cash, depositedPaise: 500_000, waiver: "APPROVED" }).status).toBe("MET");
    expect(depositStatus({ ...cash, depositedPaise: 100, waiver: "REJECTED" }).status).toBe("SHORT");
  });
  it("allows a bed only for MET, the exemptions and WAIVED", () => {
    for (const s of ["MET", "NOT_NEEDED_EMERGENCY", "NOT_NEEDED_PANEL", "WAIVED"]) expect(depositAllowsAllotment(s)).toBe(true);
    for (const s of ["SHORT", "WAIVER_PENDING", "", undefined]) expect(depositAllowsAllotment(s)).toBe(false);
    expect(canAskForWaiver("SHORT")).toBe(true);
    expect(canAskForWaiver("WAIVER_PENDING")).toBe(false);
  });
  it("takes deposits while live and refunds only when cancelled", () => {
    for (const s of ["STARTED", "ALLOTTED", "IN_WARD"]) expect(canTakeDeposit(s)).toBe(true);
    expect(canTakeDeposit("CANCELLED")).toBe(false);
    expect(canRefundDeposit("CANCELLED")).toBe(true);
    expect(canRefundDeposit("STARTED")).toBe(false);
  });
});

describe("balance and low balance (AD5)", () => {
  it("is deposits less refunds less charges, and may be negative", () => {
    expect(admissionBalancePaise({ depositsPaise: 500_000, depositRefundsPaidPaise: 0, netChargesPaise: 120_000 })).toBe(380_000);
    expect(admissionBalancePaise({ depositsPaise: 500_000, depositRefundsPaidPaise: 500_000, netChargesPaise: 100 })).toBe(-100);
  });
  it("refuses floats, negatives and strings", () => {
    for (const bad of [-1, 1.5, "1", NaN, Infinity, null]) expect(() => admissionBalancePaise({ depositsPaise: bad, depositRefundsPaidPaise: 0, netChargesPaise: 0 })).toThrow(TypeError);
  });
  it("is Low strictly below the threshold, for cash non-emergency admissions only", () => {
    const base = { payerKind: "CASH", isEmergency: false, lowBalancePaise: 200_000 };
    expect(isLowBalance({ ...base, balancePaise: 199_999 })).toBe(true);
    expect(isLowBalance({ ...base, balancePaise: 200_000 })).toBe(false);
    expect(isLowBalance({ ...base, balancePaise: -5 })).toBe(true);
    expect(isLowBalance({ ...base, payerKind: "PANEL", balancePaise: 0 })).toBe(false);
    expect(isLowBalance({ ...base, isEmergency: true, balancePaise: 0 })).toBe(false);
  });
});

describe("day of stay (hospital midnight is 18:30 UTC)", () => {
  it("is 1 on the admission date", () => {
    expect(dayOfStay("2026-12-17T08:00:00Z", "2026-12-17T08:00:00Z")).toBe(1);
  });
  it("changes at 18:30:00 UTC, not at 18:29:59", () => {
    const start = "2026-12-17T08:00:00Z"; // 13:30 IST on the 17th
    expect(dayOfStay(start, "2026-12-17T18:29:59Z")).toBe(1);
    expect(dayOfStay(start, "2026-12-17T18:30:00Z")).toBe(2);
    expect(dayOfStay(start, "2026-12-18T18:29:59Z")).toBe(2);
    expect(dayOfStay(start, "2026-12-18T18:30:00Z")).toBe(3);
  });
  it("counts a stay that started just before midnight as day 2 a minute later", () => {
    expect(dayOfStay("2026-12-17T18:29:59Z", "2026-12-17T18:30:00Z")).toBe(2);
    expect(dayOfStay("2026-12-17T18:30:00Z", "2026-12-18T18:29:59Z")).toBe(1);
  });
  it("never goes below 1 and accepts Dates", () => {
    expect(dayOfStay(new Date("2026-12-17T08:00:00Z"), new Date("2026-12-16T08:00:00Z"))).toBe(1);
    expect(() => dayOfStay("x", "2026-12-16T08:00:00Z")).toThrow(TypeError);
  });
});

describe("estimate totals", () => {
  it("multiplies in integers, leaves an unpriced line out", () => {
    expect(estimateLineTotalPaise(3, 150_000)).toBe(450_000);
    expect(estimateLineTotalPaise(2, null)).toBeNull();
    expect(estimateTotalPaise([{ lineTotalPaise: 450_000 }, { lineTotalPaise: null }, { lineTotalPaise: 100 }])).toBe(450_100);
    expect(estimateTotalPaise([])).toBe(0);
  });
  it("refuses a hostile quantity or price", () => {
    for (const q of [0, -1, 1.5, "2", NaN]) expect(() => estimateLineTotalPaise(q, 100)).toThrow(TypeError);
    expect(() => estimateLineTotalPaise(1, -1)).toThrow(TypeError);
    expect(() => estimateLineTotalPaise(Number.MAX_SAFE_INTEGER, 2)).toThrow(TypeError);
  });
});
