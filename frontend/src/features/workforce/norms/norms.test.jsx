// @vitest-environment jsdom
// Staffing norms (slice 30, Hospital HR 3): the norms in force with the staff each gives today, the history, and Set a norm (the shared body, one key,
// the refusals in words). The API is faked at fetch() and answers ONLY the routes of the header of shared/src/contracts/workforce.js.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { setStaffingNormRequest } from "@his/shared/contracts/workforce";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { noStrangeCalls, normsBody, normsPath, scopes, WARD } from "../rosters/roster-fixtures.js";

const SETTER = ["hr.roster.read", "hr.staffing_norm.set"];
const key = (call) => call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"];

async function open({ codes = SETTER, norms = normsBody(), routes = {} } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), "GET /hr/roster-scopes": { body: scopes() }, [`GET ${normsPath()}`]: { body: norms }, ...routes });
  const utils = renderApp({ path: "/workforce/staffing-norms" });
  await screen.findByRole("heading", { name: "Staffing norms" });
  await screen.findByLabelText("Norms in force");
  return { api, ...utils };
}

describe("Staffing norms", () => {
  it("shows each shift's ratio, the least staff and the staff needed today, and reads the norms for the chosen unit", async () => {
    const { api } = await open();
    const row = screen.getByRole("table", { name: "Norms" }).querySelector('[data-shift="MORNING"]');
    expect(row.textContent).toContain("1 per 6 beds");
    expect(row.textContent).toContain("2");
    expect(screen.getByText("Active beds: 12")).toBeTruthy();
    expect(api.to("GET", normsPath())).toHaveLength(1);
    expect(screen.getByRole("table", { name: "Norm history" })).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("says so when no norm is set", async () => {
    await open({ norms: normsBody({ norms: [], history: [] }) });
    expect(screen.getByText(/No norm is set/)).toBeTruthy();
  });

  it("offers Set a norm only by the server's flag", async () => {
    await open({ codes: ["hr.roster.read", "hr.attendance.read"], norms: normsBody({ youCan: { set: false } }) });
    expect(screen.queryByRole("button", { name: "Set a norm" })).toBeNull();
  });

  it("is open to a norm setter without the roster permission, and closed to others", async () => {
    await open({ codes: ["hr.staffing_norm.set"] });
    expect(screen.getByLabelText("Norms in force")).toBeTruthy();
  });

  it("is closed to a nurse who only reads her roster (WF-A8)", async () => {
    mockApi({ "GET /auth/me": me(["hr.roster.read"]) });
    renderApp({ path: "/workforce/staffing-norms" });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
  });

  it("is closed to a user holding neither permission", async () => {
    mockApi({ "GET /auth/me": me(["hr.staff.read"]) });
    renderApp({ path: "/workforce/staffing-norms" });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
  });

  it("sets a norm: whole numbers are checked, the body is the shared one, one key", async () => {
    const saved = { status: 201, body: { norm: normsBody().norms[0] } };
    const { api, user } = await open({ routes: { "POST /hr/staffing-norms": saved } });
    await user.click(screen.getByRole("button", { name: "Set a norm" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Patients per staff/), "x");
    await user.click(within(dialog).getByRole("button", { name: "Save the norm" }));
    expect(await within(dialog).findByText(/Enter whole patients per staff/)).toBeTruthy();
    expect(api.to("POST", "/hr/staffing-norms")).toHaveLength(0);
    await user.clear(within(dialog).getByLabelText(/^Patients per staff/));
    await user.type(within(dialog).getByLabelText(/^Patients per staff/), "8");
    await user.selectOptions(within(dialog).getByLabelText(/^Shift/), "NIGHT");
    await user.clear(within(dialog).getByLabelText(/^Least staff/));
    await user.type(within(dialog).getByLabelText(/^Least staff/), "2");
    await user.click(within(dialog).getByRole("button", { name: "Save the norm" }));
    await waitFor(() => expect(api.to("POST", "/hr/staffing-norms")).toHaveLength(1));
    const [call] = api.to("POST", "/hr/staffing-norms");
    expect(setStaffingNormRequest.parse(call.body)).toMatchObject({ unitId: WARD.id, shift: "NIGHT", patientsPerStaff: 8, minimumStaff: 2 });
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/The norm was saved/)).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("refuses a norm with neither a ratio nor a least staff, without calling the server", async () => {
    const { api, user } = await open();
    await user.click(screen.getByRole("button", { name: "Set a norm" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save the norm" }));
    expect(await within(dialog).findByText("Enter patients per staff or the least staff")).toBeTruthy();
    expect(api.to("POST", "/hr/staffing-norms")).toHaveLength(0);
  });
});
