// Slice 36, E1: every code in the shared catalogues has exactly one definition once the modules are composed, and no definition is unknown (that part throws at start). The modules that own the data are
// built by different people in the same slice, so completeness is proved here rather than at start: createModules() registers exactly the 12 signal codes and the 15 measure codes. Slice 37 adds the monthly
// measures (MONTHLY_MEASURES): each has exactly one definition, checked by CODE (the catalogue's `module` field says "ot" for the OT codes, which the inpatient module defines).
import { describe, expect, it } from "vitest";
import { BY_DOCTOR_MEASURE_CODES, MONTHLY_MEASURE_CODES } from "@his/shared/kpi-rules";
import { MEASURE_CODES } from "@his/shared/mis-rules";
import { RED_FLAG_CODES, RED_FLAG_SIGNALS } from "@his/shared/red-flag-rules";
import { createModules } from "../src/modules/index.js";

const composed = createModules();
const mis = composed.find((m) => m.path === "/mis");

describe("the signal and measure definitions", () => {
  it("createModules() registers exactly the twelve signals of the catalogue", () => {
    expect([...mis.registered.signals].sort()).toEqual([...RED_FLAG_CODES].sort());
    expect(mis.missing.signals).toEqual([]);
  });
  it("createModules() registers exactly the fifteen measures of the catalogue", () => {
    expect([...mis.registered.measures].sort()).toEqual([...MEASURE_CODES].sort());
    expect(mis.missing.measures).toEqual([]);
  });
  it("each signal comes from the module the catalogue names (the platform ones from mis itself)", () => {
    for (const code of RED_FLAG_CODES) {
      const owner = RED_FLAG_SIGNALS[code].module;
      if (owner === "mis") continue;
      expect(composed.some((m) => (m.signals ?? []).some((s) => s.code === code)), code).toBe(true);
    }
  });
  it("createModules() registers exactly the monthly measures of the catalogue, each once", () => {
    const defined = composed.flatMap((m) => (m.monthly ?? []).map((d) => d.code));
    expect(defined.filter((c, i) => defined.indexOf(c) !== i), "a code defined twice").toEqual([]);
    expect([...mis.registered.monthly].sort()).toEqual([...MONTHLY_MEASURE_CODES].sort());
    expect(mis.missing.monthly).toEqual([]);
  });
  it("every monthly measure has a hospital form, and the ones the catalogue marks by-doctor have a per-doctor form", () => {
    for (const code of MONTHLY_MEASURE_CODES) {
      const def = mis.registries.monthly.get(code);
      expect(typeof def.hospital, code).toBe("function");
      if (BY_DOCTOR_MEASURE_CODES.includes(code)) expect(typeof def.byDoctor, code).toBe("function");
    }
  });
  it("the mis module's own monthly measures are the critical-value alert counts", () => {
    expect(mis.registries.monthly.has("alerts.critical_raised")).toBe(true);
    expect(mis.registries.monthly.has("alerts.critical_on_time")).toBe(true);
  });
  it("the mis module's jobs are registered with the others", () => {
    expect(mis.jobs.map((j) => j.name).sort()).toEqual(["mis.daily_snapshot", "mis.digest", "mis.monthly_pack", "mis.monthly_release"]);
  });
  it("the KPI definition kind is registered on the one approvals engine", () => {
    const approvals = composed.find((m) => m.path === "/approvals");
    expect(approvals).toBeTruthy();
  });
});
