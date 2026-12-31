// @vitest-environment jsdom
// Where My shifts and leave and Leave appear (slice 30, leave builder): My shifts and leave in the user menu of a login linked to a staff record only;
// Leave in the Staff group for a holder of any one of the leave permissions.
import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { APPROVAL_KINDS } from "../../../app/approval-kinds.js";
import { NAV_GROUPS, PLACES, STAFF_MENU_PLACES, USER_MENU_PLACES, visibleNav } from "../../../app/navigation.js";

const can = (...codes) => (code) => codes.includes(code);
const unitOnly = (...codes) => (code, { hospitalWide = false } = {}) => !hospitalWide && codes.includes(code);

describe("navigation of the leave builder", () => {
  it("offers Leave to a holder of any one leave permission, and to no one else", () => {
    const ids = (c) => visibleNav(c, APPROVAL_KINDS).flatMap((g) => g.items.map((p) => p.id));
    expect(ids(can("hr.leave.record", "hr.leave.approve"))).toContain("leave");
    expect(ids(can("hr.leave.approve"))).toContain("leave");
    expect(ids(can("hr.roster.write"))).toContain("leave");
    expect(ids(can("hr.roster.read"))).not.toContain("leave");
    expect(ids(can())).not.toContain("leave");
    expect(ids(unitOnly("hr.roster.write"))).toContain("leave"); // WF-A6: a keeper of one unit may cancel leave on that roster, as the route guard allows
    const group = NAV_GROUPS.find((g) => g.id === "workforce");
    expect(group.places).toContain("leave");
    expect(visibleNav(can("hr.leave.approve"), APPROVAL_KINDS).find((g) => g.id === "workforce").label).toBe("Staff");
  });
  it("keeps My shifts and leave out of the navbar and out of the shared user-menu list", () => {
    expect(STAFF_MENU_PLACES).toEqual(expect.arrayContaining(["myShifts", "myTraining", "myMaintenanceRequests"]));
    expect(USER_MENU_PLACES).not.toContain("myShifts");
    expect(PLACES.myShifts.to).toBe("/workforce/me");
    expect(NAV_GROUPS.some((g) => g.places.includes("myShifts"))).toBe(false);
  });
  it("shows My shifts and leave in the user menu of a login with a staff record, and not of one without", async () => {
    mockApi({ "GET /auth/me": me([], { staffId: "00000000-0000-4000-8000-0000000000aa" }) });
    const first = renderApp({ path: "/" });
    await first.user.click(await screen.findByRole("button", { name: /Test Clerk/ }));
    expect(await screen.findByRole("menuitem", { name: "My shifts and leave" })).toBeTruthy();
    first.unmount();
    mockApi({ "GET /auth/me": me([], { staffId: null }) });
    const second = renderApp({ path: "/" });
    await second.user.click(await screen.findByRole("button", { name: /Test Clerk/ }));
    expect(await screen.findByRole("menuitem", { name: "Security" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "My shifts and leave" })).toBeNull();
  });
});
