import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "@his/shared/permissions";
import { FACILITIES_GROUP_PERMISSIONS, NAV_GROUPS, PLACES, STAFF_MENU_PLACES, USER_MENU_PLACES, visibleNav } from "./navigation.js";

describe("the Facilities navigation group (slice 32 skeleton)", () => {
  it("exists, sits before Administration, and every place id it lists is a real place", () => {
    const ids = NAV_GROUPS.map((g) => g.id);
    expect(ids).toContain("facilities");
    expect(ids.indexOf("facilities")).toBeLessThan(ids.indexOf("administration"));
    for (const id of NAV_GROUPS.find((g) => g.id === "facilities").places) expect(PLACES[id], id).toBeTruthy();
    for (const id of [...STAFF_MENU_PLACES, ...USER_MENU_PLACES]) expect(PLACES[id], id).toBeTruthy();
  });
  it("every permission it will open a place for is in the registry", () => {
    for (const code of FACILITIES_GROUP_PERMISSIONS) expect(PERMISSIONS[code], code).toBeTruthy();
  });
  it("is left out of the navbar while it has no visible place", () => {
    expect(visibleNav(() => true, []).some((g) => g.id === "facilities" && g.items.length === 0)).toBe(false);
  });
});
