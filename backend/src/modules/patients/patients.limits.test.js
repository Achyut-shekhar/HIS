// The lookup limits and their check (run when the module is built).
import { describe, expect, it } from "vitest";
import { createModules, modules } from "../index.js";
import { createPatientsModule, LOOKUP_LIMITS, PATIENT_MERGE_RULES } from "./index.js";
import { assertLookupLimits } from "./patients.limits.js";

describe("lookup limits", () => {
  it("ship as 120 per 15 minutes, 2000 a day, and 2 extra for a number miss, frozen", () => {
    expect(LOOKUP_LIMITS).toEqual({ window: { points: 120, durationSec: 900 }, day: { points: 2000, durationSec: 86_400 }, numberMissExtra: 2 });
    expect(Object.isFrozen(LOOKUP_LIMITS) && Object.isFrozen(LOOKUP_LIMITS.window) && Object.isFrozen(LOOKUP_LIMITS.day)).toBe(true);
    expect(() => assertLookupLimits(LOOKUP_LIMITS)).not.toThrow();
  });

  it.each([
    ["nothing", undefined],
    ["no day", { window: { points: 1, durationSec: 1 }, numberMissExtra: 0 }],
    ["zero points", { ...LOOKUP_LIMITS, window: { points: 0, durationSec: 60 } }],
    ["a fractional window", { ...LOOKUP_LIMITS, day: { points: 5, durationSec: 0.5 } }],
    ["a negative miss cost", { ...LOOKUP_LIMITS, numberMissExtra: -1 }],
    ["a string", { ...LOOKUP_LIMITS, numberMissExtra: "2" }],
  ])("refuses %s, when the module is built", (_, limits) => {
    expect(() => assertLookupLimits(limits)).toThrow(TypeError);
    expect(() => createPatientsModule({ limits: limits ?? null })).toThrow(TypeError);
  });

  it("the module mounts at /patients, and the server's module list (also the tests' default) holds it", () => {
    const mod = createPatientsModule();
    expect(mod.path).toBe("/patients");
    expect(typeof mod.router).toBe("function");
    // The approvals engine is mounted last (createModules freezes its registry there).
    expect(modules.map((m) => m.path)).toEqual(["/patients", "/billing", "/hr", "/opd", "/pharmacy", "/lab", "/radiology", "/inpatient", "/ot", "/ed", "/quality", "/records", "/facilities", "/admin", "/alerts", "/mis", "/platform", "/approvals"]);
    expect(createModules().map((m) => m.path)).toEqual(["/patients", "/billing", "/hr", "/opd", "/pharmacy", "/lab", "/radiology", "/inpatient", "/ot", "/ed", "/quality", "/records", "/facilities", "/admin", "/alerts", "/mis", "/platform", "/approvals"]);
    expect(createModules()[0]).not.toBe(modules[0]); // fresh on every call
    expect(Object.keys(PATIENT_MERGE_RULES)).toContain("patient_identifier.patient_id"); // exported through the index
  });
});
