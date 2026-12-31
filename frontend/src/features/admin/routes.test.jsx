// @vitest-environment jsdom
// Who reaches which administration screen: each needs a hospital-wide grant
// of its permission (a grant for some units only is not enough, as the
// server checks). Separation of duties (D1): IT reads staff records but
// cannot open the staff forms; HR without login access cannot open logins.
import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { adminReads, HR_EXECUTIVE, IT_ADMIN, meHrManager, meItAdmin, staff } from "./test-fixtures.js";

const NO_ACCESS = "You do not have access to this screen. Ask IT if you need it.";
const STAFF_ID = staff().id;

async function landOn(path, meReply) {
  const api = mockApi({ ...adminReads(), "GET /auth/me": meReply });
  const app = renderApp({ path });
  await waitFor(() => expect(api.to("GET", "/auth/me").length).toBeGreaterThan(0));
  await screen.findByRole("button", { name: "Test Clerk" });
  return { api, ...app };
}

describe("administration routes", () => {
  it.each([
    ["IT: the new staff form", "/admin/staff/new", meItAdmin()],
    ["IT: the staff edit form", `/admin/staff/${STAFF_ID}/edit`, meItAdmin()],
    ["HR: departments", "/admin/departments", meHrManager()],
    ["an HR executive: logins", "/admin/logins", me(HR_EXECUTIVE)],
    ["front office: staff", "/admin/staff", me(["patients.patient.read"])],
    ["front office: logins", "/admin/logins", me(["patients.patient.read"])],
    ["front office: departments", "/admin/departments", me(["patients.patient.read"])],
  ])("refuses %s", async (_, path, meReply) => {
    const { api } = await landOn(path, meReply);
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
    expect(api.to("GET", "/hr/staff")).toHaveLength(0);
    expect(api.to("GET", "/hr/departments")).toHaveLength(0);
    expect(api.to("GET", "/admin/users")).toHaveLength(0);
  });

  it("grants for some units only count for nothing", async () => {
    const reply = me([]);
    reply.body.permissions = [...IT_ADMIN, "hr.staff.manage"].map((code) => ({ code, units: ["00000000-0000-4000-8000-000000000051"] }));
    for (const path of ["/admin/staff", "/admin/logins", "/admin/staff/new", "/admin/departments"]) {
      const { unmount } = await landOn(path, reply);
      expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
      unmount();
    }
  });

  it.each([
    ["HR opens the new staff form", "/admin/staff/new", meHrManager(), "New staff"],
    ["HR opens the edit form", `/admin/staff/${STAFF_ID}/edit`, meHrManager(), "Edit staff record"],
    ["an HR manager reads logins", "/admin/logins", meHrManager(), "Logins"],
    ["IT reads staff records", "/admin/staff", meItAdmin(), "Staff"],
    ["IT opens departments", "/admin/departments", meItAdmin(), "Departments"],
  ])("%s", async (_, path, meReply, heading) => {
    await landOn(path, meReply);
    expect(await screen.findByRole("heading", { level: 2, name: heading })).toBeTruthy();
  });
});
