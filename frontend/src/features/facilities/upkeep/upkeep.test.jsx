// @vitest-environment jsdom
// Upkeep screens (slice 32, upkeep builder): PM and calibration due, Contracts ending, Breakdowns, one breakdown, the Downtime report and the asset page's
// upkeep cards. The fake API answers ONLY the contract header's exact paths (the test fails on any other call), and every answer is parsed with the shared
// answer schemas, so a fixture that drifts from the contract fails.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import {
  breakdownAnswer,
  breakdownDetailAnswer,
  breakdownsAnswer,
  calibrationAnswer,
  contractRow,
  contractsEndingAnswer,
  downtimeReportAnswer,
  lookupsAnswer,
  pmAnswer,
  staffPickerAnswer,
  updateBreakdownRequest,
  upkeepDueAnswer,
  breakdownUpdateAnswer,
} from "@his/shared/contracts/facilities";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { AssetUpkeepCards } from "../assets/AssetUpkeepCards.jsx";
import { assetDetail, assetRef, assetSummary, breakdown, UNIT, uuid } from "./upkeep.fixtures.js";

const READ = ["facilities.asset.read"];
const LOOKUPS = "GET /facilities/lookups";
const ok = (schema, body, status = 200) => ({ status, body: schema.parse(body) });
const lookups = ok(lookupsAnswer, { units: [{ id: UNIT.id, code: "ICU", name: UNIT.name, kind: "WARD" }], technicians: [] });
/** Every call must be one of the contract header's paths (":id" stands for a uuid): anything else fails the test. */
const onlyContract = (api, allowed) => {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || /^\/facilities\/(upkeep|requests)\/counts$/.test(c.path)) continue; // the menu counts
    expect(allowed.some((a) => a === `${c.method} ${c.path.split("?")[0]}` || (a.includes(":id") && new RegExp(`^${a.replace(":id", "[0-9a-f-]{36}")}$`).test(`${c.method} ${c.path.split("?")[0]}`))), `unexpected call ${c.method} ${c.path}`).toBe(true);
  }
};

describe("PM and calibration due", () => {
  const row = (over = {}) => ({ asset: assetSummary({ flags: ["PM_OVERDUE"] }), dueKind: "PM", dueOn: "2026-12-20", daysLeft: -3, flag: "PM_OVERDUE", lastDoneOn: "2026-06-20", everyMonths: 6, ...over });

  it("lists rows with the asset link, due text, last done and flag; the filters go in the body; no personal data in any address", async () => {
    const api = mockApi({
      "GET /auth/me": me(READ),
      [LOOKUPS]: lookups,
      "POST /facilities/upkeep/due/search": [
        ok(upkeepDueAnswer, { rows: [row(), row({ asset: assetSummary({ id: uuid("a2"), code: "BME-00002", name: "Zq Monitor", flags: ["CALIBRATION_DUE_SOON"] }), dueKind: "CALIBRATION", dueOn: "2026-12-30", daysLeft: 7, flag: "CALIBRATION_DUE_SOON", lastDoneOn: null })], nextCursor: null }),
        ok(upkeepDueAnswer, { rows: [], nextCursor: null }),
      ],
    });
    const { user } = renderApp({ path: "/facilities/upkeep/due" });
    const table = await screen.findByRole("table", { name: "PM and calibration due" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("BME-00001");
    expect(rows[0].textContent).toContain("3 days overdue");
    expect(rows[0].textContent).toContain("PM overdue");
    expect(rows[1].textContent).toContain("Calibration");
    expect(rows[1].textContent).toContain("Due in 7 days");
    expect(rows[1].textContent).toContain("Never");
    expect(within(rows[0]).getByRole("link", { name: /BME-00001/ }).getAttribute("href")).toBe(`/facilities/assets/${uuid("a1")}`);
    expect(api.to("POST", "/facilities/upkeep/due/search")[0].body).toEqual({});
    await user.selectOptions(screen.getByLabelText("Flag"), "PM_OVERDUE");
    await screen.findByText("Nothing is overdue or due soon.");
    expect(api.to("POST", "/facilities/upkeep/due/search").at(-1).body).toEqual({ flag: "PM_OVERDUE" });
    expect(api.calls.every((c) => !/Zq/.test(c.path))).toBe(true);
    onlyContract(api, ["GET /auth/me", LOOKUPS, "POST /facilities/upkeep/due/search"]);
  });

  it("is closed to a login without facilities.asset.read", async () => {
    const api = mockApi({ "GET /auth/me": me([]) });
    renderApp({ path: "/facilities/upkeep/due" });
    await waitFor(() => expect(api.calls.some((c) => c.path === "/auth/me")).toBe(true));
    expect(screen.queryByRole("heading", { name: "PM and calibration due" })).toBeNull();
    expect(api.to("POST", "/facilities/upkeep/due/search")).toHaveLength(0);
  });
});

describe("Contracts ending", () => {
  it("lists contracts with days left or days since, and sends includeEnded false when the box is cleared", async () => {
    const mk = (over, days) => contractRow.parse({ contract: { id: uuid("k1"), kind: "AMC", vendor: { id: null, name: "Zq Vendor" }, contractNumber: "AMC-9", startsOn: "2026-01-01", endsOn: "2027-01-05", notes: null, current: true, version: 1, ...over }, asset: { ...assetRef(), unit: UNIT }, daysLeft: days });
    const api = mockApi({
      "GET /auth/me": me(READ),
      [LOOKUPS]: lookups,
      "POST /facilities/contracts/ending/search": [
        ok(contractsEndingAnswer, { rows: [mk({}, 13), mk({ id: uuid("k2"), kind: "WARRANTY", contractNumber: null, endsOn: "2026-12-20" }, -3)], nextCursor: null }),
        ok(contractsEndingAnswer, { rows: [mk({}, 13)], nextCursor: null }),
      ],
    });
    const { user } = renderApp({ path: "/facilities/upkeep/contracts-ending" });
    const table = await screen.findByRole("table", { name: "Contracts ending" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0].textContent).toContain("Ends in 13 days");
    expect(rows[0].textContent).toContain("AMC-9");
    expect(rows[1].textContent).toContain("Ended 3 days ago");
    expect(api.to("POST", "/facilities/contracts/ending/search")[0].body).toEqual({ includeEnded: true });
    await user.click(screen.getByLabelText("Show contracts that already ended"));
    await waitFor(() => expect(api.to("POST", "/facilities/contracts/ending/search").at(-1).body).toEqual({ includeEnded: false }));
  });
});

describe("Breakdowns", () => {
  it("lists open and repaired breakdowns, each linking to its page, with a link to the Downtime report", async () => {
    mockApi({
      "GET /auth/me": me(READ),
      [LOOKUPS]: lookups,
      "POST /facilities/breakdowns/search": ok(breakdownsAnswer, { breakdowns: [breakdown(), breakdown({ id: uuid("b2"), status: "REPAIRED", repairedAt: "2026-12-22T10:00:00.000Z", expectedBackAt: null, downtimeMinutes: 60, youCan: { edit: false, backInService: false } })], nextCursor: null }),
    });
    renderApp({ path: "/facilities/breakdowns" });
    const table = await screen.findByRole("table", { name: "Breakdowns" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0].textContent).toContain("2 h 05 min");
    expect(rows[0].textContent).toContain("Not known");
    expect(rows[0].textContent).toContain("Open");
    expect(rows[1].textContent).toContain("Back in service");
    expect(screen.getByRole("link", { name: "Downtime report" }).getAttribute("href")).toBe("/facilities/downtime");
    expect(table.querySelector(`a[href="/facilities/breakdowns/${uuid("b1")}"]`)).toBeTruthy();
  });
});

describe("One breakdown", () => {
  const PATH = `/facilities/breakdowns/${uuid("b1")}`;
  it("lists the bookings still on the machine, and Back in service sends the action, who and the key-less body", async () => {
    const api = mockApi({
      "GET /auth/me": me(READ),
      [`GET ${PATH}`]: ok(breakdownDetailAnswer, { breakdown: breakdown(), bookings: [{ bookingId: uuid("e1"), startsAt: "2026-12-23T05:00:00.000Z", endsAt: "2026-12-23T05:20:00.000Z", studyName: "Zq CT head" }] }),
      [`POST ${PATH}/back-in-service`]: ok(breakdownAnswer, { breakdown: breakdown({ status: "REPAIRED", repairedAt: "2026-12-23T06:00:00.000Z", actionTaken: "Zq replaced the board", doneByKind: "VENDOR", doneBy: "Zq Vendor", youCan: { edit: false, backInService: false } }), asset: assetDetail() }),
    });
    const { user } = renderApp({ path: PATH });
    const table = await screen.findByRole("table", { name: "Bookings to move" });
    expect(table.textContent).toContain("Zq CT head");
    expect(screen.getByText("Bookings to move")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Back in service" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Put back in service" }));
    expect(within(dialog).getByText(/Write the action taken/)).toBeTruthy();
    expect(api.to("POST", `${PATH}/back-in-service`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText("Action taken"), "Zq replaced the board");
    await user.click(within(dialog).getByRole("radio", { name: "A vendor" }));
    await user.type(within(dialog).getByLabelText("Vendor's name"), "Zq Vendor");
    await user.click(within(dialog).getByRole("button", { name: "Put back in service" }));
    await waitFor(() => expect(api.to("POST", `${PATH}/back-in-service`)).toHaveLength(1));
    expect(api.to("POST", `${PATH}/back-in-service`)[0].body).toEqual({ actionTaken: "Zq replaced the board", doneByKind: "VENDOR", doneByStaffId: null, vendorName: "Zq Vendor" });
    expect(api.calls.every((c) => !/Zq/.test(c.path))).toBe(true);
  });

  it("shows no button the server did not allow, and no booking list for a repaired breakdown", async () => {
    mockApi({
      "GET /auth/me": me(READ),
      [`GET ${PATH}`]: ok(breakdownDetailAnswer, { breakdown: breakdown({ youCan: { edit: false, backInService: false } }), bookings: [] }),
    });
    renderApp({ path: PATH });
    await screen.findByText(/No study is booked on a machine linked to this asset/);
    expect(screen.queryByRole("button", { name: "Back in service" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Expected back" })).toBeNull();
  });

  it("Expected back sends the version and only what changed", async () => {
    const api = mockApi({
      "GET /auth/me": me(READ),
      [`GET ${PATH}`]: ok(breakdownDetailAnswer, { breakdown: breakdown(), bookings: [] }),
      [`PATCH ${PATH}`]: ok(breakdownUpdateAnswer, { breakdown: breakdown({ expectedBackAt: "2026-12-24T04:30:00.000Z", version: 2 }) }),
    });
    const { user } = renderApp({ path: PATH });
    await user.click(await screen.findByRole("button", { name: "Expected back" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Expected back", { selector: "input" }), "2026-12-24T10:00");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.to("PATCH", PATH)).toHaveLength(1));
    const body = api.to("PATCH", PATH)[0].body;
    expect(body).toEqual({ version: 1, expectedBackAt: "2026-12-24T04:30:00.000Z" });
    expect(updateBreakdownRequest.safeParse(body).success).toBe(true);
  });
});

describe("Downtime report", () => {
  it("shows the month by kind and category and by asset with uptime", async () => {
    const month = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7);
    const api = mockApi({
      "GET /auth/me": me(READ),
      [`GET /facilities/downtime/report?month=${month}`]: ok(downtimeReportAnswer, {
        month,
        from: `${month}-01T00:00:00.000Z`,
        to: `${month}-02T00:00:00.000Z`,
        assets: [{ asset: { ...assetRef(), unit: UNIT }, breakdowns: 2, downtimeMinutes: 150, uptimePercent: 93.5 }],
        groups: [{ kind: "BIOMEDICAL", category: "VENTILATOR", assetCount: 4, breakdowns: 2, downtimeMinutes: 150, uptimePercent: 99.9 }],
      }),
    });
    renderApp({ path: "/facilities/downtime" });
    const byAsset = await screen.findByRole("table", { name: "Downtime by asset" });
    expect(byAsset.textContent).toContain("2 h 30 min");
    expect(byAsset.textContent).toContain("93.5%");
    expect(screen.getByRole("table", { name: "Downtime by kind and category" }).textContent).toContain("99.9%");
    expect(api.to("GET", `/facilities/downtime/report?month=${month}`)).toHaveLength(1);
  });
});

describe("The asset page's upkeep cards", () => {
  const cards = (asset, extra = {}) => ({ "GET /auth/me": me([]), ...extra });
  const mount = (asset) => renderApp({ routes: [{ path: "/", element: <AssetUpkeepCards asset={asset} /> }], path: "/" });
  const staff = "POST /facilities/lookups/staff";

  it("shows due dates, flags and both histories, and the breakdown history", async () => {
    mockApi(cards());
    mount(assetDetail({ flags: ["PM_OVERDUE"], pmDueOn: "2026-12-20", breakdowns: [breakdown({ status: "REPAIRED", repairedAt: "2026-12-22T10:00:00.000Z" })] }));
    const pm = await screen.findByLabelText("Preventive maintenance");
    expect(pm.textContent).toContain("Every 6 months");
    expect(pm.textContent).toContain("Due 20 Dec 2026");
    expect(pm.textContent).toContain("PM overdue");
    expect(within(screen.getByRole("table", { name: "PM history" })).getByText("Zq Vendor")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Calibration history" })).getByText("ZQ-77")).toBeTruthy();
    expect(screen.getByRole("table", { name: "Breakdown history" }).textContent).toContain("Back in service");
  });

  it("offers no button the server did not allow", async () => {
    mockApi(cards());
    mount(assetDetail({ youCan: { edit: false, retire: false, manageContracts: false, linkMachine: false, recordPm: false, recordCalibration: false, logBreakdown: false, backInService: false } }));
    await screen.findByLabelText("Preventive maintenance");
    for (const name of ["Record PM", "Record calibration", "Log breakdown"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("Record PM checks the form, sends one Idempotency-Key, and a NEEDS_REPAIR result offers Log breakdown", async () => {
    const asset = assetDetail();
    const api = mockApi({
      "GET /auth/me": me([]),
      [staff]: ok(staffPickerAnswer, { staff: [{ id: uuid("5a"), fullName: "Zq Engineer", employeeNo: "EMP-9" }] }),
      [`POST /facilities/assets/${asset.id}/pm`]: [
        { status: 422, body: { code: "facility_time_not_allowed", title: "x", status: 422 } },
        ok(pmAnswer, { pm: { id: uuid("c9"), doneOn: "2026-12-22", doneByKind: "INTERNAL", doneBy: "Zq Engineer", notes: "Zq noisy fan", result: "NEEDS_REPAIR", recordedAt: "2026-12-23T05:00:00.000Z" }, asset }, 201),
      ],
    });
    const { user } = mount(asset);
    await user.click(await screen.findByRole("button", { name: "Record PM" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Record PM" }));
    expect(within(dialog).getByText(/Write the checklist notes|Choose one of our staff/)).toBeTruthy();
    expect(api.to("POST", `/facilities/assets/${asset.id}/pm`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText("Find the person"), "Zq");
    await user.selectOptions(await within(dialog).findByLabelText("Person"), uuid("5a"));
    await user.type(within(dialog).getByLabelText("Checklist notes"), "Zq noisy fan");
    await user.selectOptions(within(dialog).getByLabelText("Result"), "NEEDS_REPAIR");
    await user.click(within(dialog).getByRole("button", { name: "Record PM" }));
    await within(dialog).findByText(/preventive maintenance and calibration within the last 30 days/);
    await user.click(within(dialog).getByRole("button", { name: "Record PM" }));
    await waitFor(() => expect(api.to("POST", `/facilities/assets/${asset.id}/pm`)).toHaveLength(2));
    const [first, second] = api.to("POST", `/facilities/assets/${asset.id}/pm`);
    expect(first.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(second.headers["Idempotency-Key"]).toBe(first.headers["Idempotency-Key"]);
    expect(first.body).toMatchObject({ doneByKind: "INTERNAL", doneByStaffId: uuid("5a"), vendorName: null, notes: "Zq noisy fan", result: "NEEDS_REPAIR" });
    expect(await screen.findByText(/found the asset needs repair/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Log breakdown" }).length).toBeGreaterThan(0);
    expect(api.calls.every((c) => !/Zq/.test(c.path))).toBe(true);
  });

  it("a failed calibration warns first and says the asset went out of service", async () => {
    const asset = assetDetail();
    const api = mockApi({
      "GET /auth/me": me([]),
      [`POST /facilities/assets/${asset.id}/calibrations`]: ok(calibrationAnswer, { calibration: { id: uuid("c8"), doneOn: "2026-12-22", agency: "Zq Agency", certificateNo: "ZQ-1", result: "FAIL", validUntil: null, recordedAt: "2026-12-23T05:00:00.000Z" }, breakdown: breakdown(), asset: assetDetail({ status: "OUT_OF_SERVICE" }) }, 201),
    });
    const { user } = mount(asset);
    await user.click(await screen.findByRole("button", { name: "Record calibration" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Agency"), "Zq Agency");
    await user.type(within(dialog).getByLabelText("Certificate number"), "ZQ-1");
    await user.selectOptions(within(dialog).getByLabelText("Result"), "FAIL");
    expect(within(dialog).getByText(/puts the asset out of service at once/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Record calibration" }));
    await waitFor(() => expect(api.to("POST", `/facilities/assets/${asset.id}/calibrations`)).toHaveLength(1));
    expect(api.to("POST", `/facilities/assets/${asset.id}/calibrations`)[0].body).toEqual({ doneOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), agency: "Zq Agency", certificateNo: "ZQ-1", result: "FAIL" });
    expect(await screen.findByText(/The calibration failed/)).toBeTruthy();
  });

  it("Log breakdown warns about an imaging machine, sends the body with the key, and refuses an open one in words", async () => {
    const asset = assetDetail({ radiologyMachine: { id: uuid("d1"), code: "CT-1", name: "Zq CT", modality: "CT" } });
    const api = mockApi({
      "GET /auth/me": me([]),
      [`POST /facilities/assets/${asset.id}/breakdowns`]: { status: 409, body: { code: "breakdown_open", title: "x", status: 409 } },
    });
    const { user } = mount(asset);
    await user.click(await screen.findByRole("button", { name: "Log breakdown" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/imaging machine CT-1/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText("What is wrong"), "Zq will not scan");
    await user.click(within(dialog).getByRole("button", { name: "Log breakdown" }));
    expect(await within(dialog).findByText(/already has an open breakdown/)).toBeTruthy();
    const call = api.to("POST", `/facilities/assets/${asset.id}/breakdowns`)[0];
    expect(call.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(call.body).toEqual({ description: "Zq will not scan", expectedBackAt: null, requestId: null });
  });

  it("an open breakdown shows Back in service and Expected back, and hides Log breakdown", async () => {
    mockApi(cards());
    const open = breakdown();
    mount(assetDetail({ status: "OUT_OF_SERVICE", openBreakdown: open, breakdowns: [open] }));
    const card = await screen.findByLabelText("Breakdowns");
    expect(within(card).getByRole("button", { name: "Back in service" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Expected back" })).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Log breakdown" })).toBeNull();
    expect(within(card).getByRole("link", { name: "Open the breakdown" }).getAttribute("href")).toBe(`/facilities/breakdowns/${open.id}`);
  });
});
