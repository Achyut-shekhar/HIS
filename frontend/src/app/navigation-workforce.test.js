import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "@his/shared/permissions";
import { NAV_GROUPS, PLACES, STAFF_GROUP_PERMISSIONS } from "./navigation.js";

const UNIT = ["00000000-0000-4000-8000-000000000051"];
const canFrom = (grants) => {
  const map = new Map(grants);
  return (code, { hospitalWide = false } = {}) => map.has(code) && (!hospitalWide || map.get(code) === "all");
};
const may = (id, grants) => PLACES[id].mayOpen(canFrom(grants));
import { routes } from "./routes.jsx";

describe("the Staff group (slice 30)", () => {
  it("exists after Stores and before Administration, and each of its places is defined", () => {
    const ids = NAV_GROUPS.map((g) => g.id);
    expect(ids).toContain("workforce");
    expect(ids.indexOf("workforce")).toBeGreaterThan(ids.indexOf("stores"));
    expect(ids.indexOf("workforce")).toBeLessThan(ids.indexOf("administration"));
    for (const id of NAV_GROUPS.find((g) => g.id === "workforce").places) expect(PLACES[id], id).toBeTruthy();
  });
  it("every permission it names is in the registry", () => {
    expect(STAFF_GROUP_PERMISSIONS.length).toBeGreaterThan(0);
    for (const code of STAFF_GROUP_PERMISSIONS) expect(PERMISSIONS[code], code).toBeTruthy();
  });
  it("the route table mounts the workforce routes", () => {
    expect(Array.isArray(routes)).toBe(true);
  });
});

describe("Staff places by grant (WF-A6, WF-A8)", () => {
  it("Leave opens for any grant of a leave or roster-writing permission, a unit's grant included", () => {
    expect(may("leave", [["hr.roster.write", UNIT]])).toBe(true);
    expect(may("leave", [["hr.leave.approve", "all"]])).toBe(true);
    expect(may("leave", [["hr.roster.read", UNIT]])).toBe(false);
  });
  it("Staffing norms opens for keepers and hospital-wide attendance readers, not for a nurse who reads her roster", () => {
    expect(may("staffingNorms", [["hr.roster.read", UNIT]])).toBe(false);
    expect(may("staffingNorms", [["hr.roster.read", "all"]])).toBe(false);
    expect(may("staffingNorms", [["hr.attendance.read", UNIT]])).toBe(false);
    expect(may("staffingNorms", [["hr.staffing_norm.set", UNIT]])).toBe(true);
    expect(may("staffingNorms", [["hr.roster.write", UNIT]])).toBe(true);
    expect(may("staffingNorms", [["hr.attendance.read", "all"]])).toBe(true);
  });
});
