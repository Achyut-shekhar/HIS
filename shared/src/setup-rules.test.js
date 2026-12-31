import { describe, expect, it } from "vitest";
import {
  BED_SETUP_STATES,
  DEPOSIT_RULE_MAX_PAISE,
  bedSetupRefusal,
  canChangeBedClass,
  canDeactivateBed,
  canDeactivateWard,
  canReactivateBed,
  depositRuleProblem,
} from "./setup-rules.js";
import { BED_STATES } from "./inpatient-rules.js";

describe("bed setup state rules", () => {
  it("allows a class change or deactivation only for a vacant clean or blocked bed", () => {
    for (const s of BED_STATES) {
      const allowed = s === "VACANT_CLEAN" || s === "BLOCKED";
      expect(canChangeBedClass(s), s).toBe(allowed);
      expect(canDeactivateBed(s), s).toBe(allowed);
      expect(bedSetupRefusal("BED_CLASS_CHANGE", { state: s, active: true }), s).toBe(allowed ? null : "BED_NOT_VACANT_FOR_SETUP");
      expect(bedSetupRefusal("BED_DEACTIVATE", { state: s, active: true }), s).toBe(allowed ? null : "BED_NOT_VACANT_FOR_SETUP");
    }
    expect(BED_SETUP_STATES).toEqual(["VACANT_CLEAN", "BLOCKED"]);
  });
  it("refuses deactivating or reclassing a bed that is already inactive, and reactivating an active one", () => {
    expect(bedSetupRefusal("BED_DEACTIVATE", { state: "VACANT_CLEAN", active: false })).toBe("BED_NOT_VACANT_FOR_SETUP");
    expect(bedSetupRefusal("BED_CLASS_CHANGE", { state: "VACANT_CLEAN", active: false })).toBe("BED_NOT_VACANT_FOR_SETUP");
    expect(canReactivateBed({ state: "VACANT_CLEAN", active: true })).toBe(false);
    expect(canReactivateBed({ state: "VACANT_CLEAN", active: false })).toBe(true);
    expect(canReactivateBed({ state: "OCCUPIED", active: false })).toBe(false);
    expect(bedSetupRefusal("BED_REACTIVATE", { state: "BLOCKED", active: false })).toBeNull();
    expect(() => bedSetupRefusal("nope", { state: "BLOCKED", active: true })).toThrow(TypeError);
  });
  it("a ward is deactivated only when every bed is inactive (an empty ward may be)", () => {
    expect(canDeactivateWard([])).toBe(true);
    expect(canDeactivateWard([{ active: false }, { active: false }])).toBe(true);
    expect(canDeactivateWard([{ active: false }, { active: true }])).toBe(false);
  });
});

describe("depositRuleProblem", () => {
  it("accepts a low-balance line below the minimum", () => {
    expect(depositRuleProblem({ minimumPaise: 2_000_000, lowBalancePaise: 500_000 })).toBeNull();
    expect(depositRuleProblem({ minimumPaise: 1, lowBalancePaise: 0 })).toBeNull();
    expect(depositRuleProblem({ minimumPaise: DEPOSIT_RULE_MAX_PAISE, lowBalancePaise: DEPOSIT_RULE_MAX_PAISE - 1 })).toBeNull();
  });
  it("refuses a line equal to or above the minimum, and a zero minimum", () => {
    expect(depositRuleProblem({ minimumPaise: 100, lowBalancePaise: 100 })).toBe("LOW_NOT_BELOW_MINIMUM");
    expect(depositRuleProblem({ minimumPaise: 100, lowBalancePaise: 101 })).toBe("LOW_NOT_BELOW_MINIMUM");
    expect(depositRuleProblem({ minimumPaise: 0, lowBalancePaise: 0 })).toBe("LOW_NOT_BELOW_MINIMUM");
  });
  it("refuses negative, fractional, huge, unsafe, text and missing values", () => {
    for (const bad of [-1, 1.5, DEPOSIT_RULE_MAX_PAISE + 1, Number.MAX_SAFE_INTEGER + 2, NaN, Infinity, "100", null, undefined]) {
      expect(depositRuleProblem({ minimumPaise: bad, lowBalancePaise: 0 }), String(bad)).toBe("NOT_PAISE");
      expect(depositRuleProblem({ minimumPaise: 100, lowBalancePaise: bad }), String(bad)).toBe("NOT_PAISE");
    }
  });
});
