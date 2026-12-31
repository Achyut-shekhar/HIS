// @vitest-environment jsdom
// Follow-ups of the slice 32 review (frontend): Log breakdown on a request, menu counts, the kinds a login may register, the words for an assign refusal, the
// requests card on the asset page, hospital-wide menu gating and the staff picker's key.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { staffPickerAnswer } from "@his/shared/contracts/facilities";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { NAV_GROUPS, visibleNav } from "../../app/navigation.js";
import { APPROVAL_KINDS } from "../../app/approval-kinds.js";
import { AssetUpkeepCards } from "./assets/AssetUpkeepCards.jsx";
import { answers as assetAnswers, detailOf, requestOf, strictApi as assetApi } from "./assets/assets.fixtures.js";
import { BME, COUNTS, VENT, WARD, answers, detail, strictApi, uuid } from "./requests/requests.fixtures.js";
import { assetDetail } from "./upkeep/upkeep.fixtures.js";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T06:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

const STAFF = { staffId: uuid("5a0") };
const role = (code) => ({ code, name: code, unit: null });

describe("FC-A1 Log breakdown on a BIOMEDICAL request", () => {
  it("offers it from youCan.logBreakdown, sends the request id, and links the open breakdown", async () => {
    const r = detail({ category: "BIOMEDICAL", asset: VENT, openBreakdownId: null }, { logBreakdown: true });
    const api = mockApi({
      "GET /auth/me": me(["facilities.request.read", "facilities.maintenance.record"], STAFF),
      "GET /facilities/lookups": answers.lookups([WARD]),
      "GET /facilities/requests/counts": answers.counts(),
      [`GET /facilities/requests/${r.id}`]: answers.request(r),
      [`POST /facilities/assets/${VENT.id}/breakdowns`]: { status: 201, body: {} },
    });
    const { user } = renderApp({ path: `/facilities/requests/${r.id}` });
    await user.click(await screen.findByRole("button", { name: "Log breakdown" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/What is wrong/), "Zq the alarm will not silence");
    await user.click(within(dialog).getByRole("button", { name: "Log breakdown" }));
    await waitFor(() => expect(api.to("POST", `/facilities/assets/${VENT.id}/breakdowns`)).toHaveLength(1));
    expect(api.to("POST", `/facilities/assets/${VENT.id}/breakdowns`)[0].body.requestId).toBe(r.id);
  });

  it("shows no button without the flag, and an Open the breakdown link when one is open", async () => {
    const open = uuid("d77");
    const r = detail({ category: "BIOMEDICAL", asset: VENT, openBreakdownId: open }, {});
    strictApi({ "GET /auth/me": me(["facilities.request.read"], STAFF), "GET /facilities/lookups": answers.lookups([WARD]), [`GET /facilities/requests/${r.id}`]: answers.request(r) });
    renderApp({ path: `/facilities/requests/${r.id}` });
    const link = await screen.findByRole("link", { name: "Open the breakdown" });
    expect(link.getAttribute("href")).toBe(`/facilities/breakdowns/${open}`);
    expect(screen.queryByRole("button", { name: "Log breakdown" })).toBeNull();
  });
});

describe("FC-A2 counts on the menu", () => {
  it("shows the escalation and queue counts on the Facilities entries", async () => {
    const api = mockApi({
      "GET /auth/me": me(["facilities.request.read", "facilities.request.work", "facilities.asset.read"], STAFF),
      "GET /facilities/requests/counts": answers.counts({ escalated: 5, criticalEscalated: 1, myWork: 2, toSignOff: 0 }),
      "GET /facilities/upkeep/counts": { status: 200, body: { pmDue: 2, calibrationDue: 1, contractsEnding: 4, openBreakdowns: 3 } },
    });
    renderApp({ path: "/" });
    expect(await screen.findByRole("link", { name: "Critical maintenance, 1 escalated" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Maintenance requests, 5 waiting" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "My work, 2 waiting" })).toBeTruthy();
    expect(await screen.findByRole("link", { name: "PM and calibration due, 3 waiting" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Breakdowns, 3 waiting" })).toBeTruthy();
    expect(api.calls.filter((c) => c.path.endsWith("/counts")).every((c) => c.headers["X-HIS-Passive"] === "1")).toBe(true);
    expect(COUNTS).toBeTruthy();
  });

  it("reads no facilities count for a login with no facilities place", async () => {
    const api = mockApi({ "GET /auth/me": me([], STAFF) });
    renderApp({ path: "/" });
    await screen.findByRole("heading", { level: 2 });
    expect(api.calls.filter((c) => c.path.startsWith("/facilities"))).toHaveLength(0);
  });
});

describe("FC-A3 Register asset kind", () => {
  it("offers a facilities manager only Facility assets", async () => {
    assetApi({ "GET /auth/me": me(["facilities.asset.read", "facilities.asset.manage"], { roles: [role("facilities_manager")] }), "GET /facilities/lookups": assetAnswers.lookups() });
    renderApp({ path: "/facilities/assets/new" });
    const select = await screen.findByLabelText("Kind");
    expect(select.value).toBe("FACILITY");
    expect([...select.options].map((o) => o.value)).toEqual(["FACILITY"]);
  });

  it("offers a biomedical engineer only Biomedical equipment", async () => {
    assetApi({ "GET /auth/me": me(["facilities.asset.read", "facilities.asset.manage"], { roles: [role("biomedical_engineer")] }), "GET /facilities/lookups": assetAnswers.lookups() });
    renderApp({ path: "/facilities/assets/new" });
    const select = await screen.findByLabelText("Kind");
    expect([...select.options].map((o) => o.value)).toEqual(["BIOMEDICAL"]);
  });
});

describe("FC-A4 assign refusal words", () => {
  it("says the person is not on active duty", async () => {
    const r = detail({}, { assign: true });
    const technicians = [{ ...BME, designation: "Technician", biomedical: true }];
    strictApi({
      "GET /auth/me": me(["facilities.request.manage"], STAFF),
      "GET /facilities/lookups": answers.lookups([WARD], technicians),
      [`GET /facilities/requests/${r.id}`]: answers.request(r),
      [`POST /facilities/requests/${r.id}/assign`]: { status: 422, body: { type: "about:blank", title: "Not allowed", status: 422, code: "assignee_not_allowed", reason: "NOT_ACTIVE" } },
    });
    const { user } = renderApp({ path: `/facilities/requests/${r.id}` });
    await user.click(await screen.findByRole("button", { name: "Assign" }));
    const dialog = await screen.findByRole("dialog", { name: "Assign the request" });
    await user.selectOptions(within(dialog).getByLabelText(/^Technician/), BME.id);
    await user.click(within(dialog).getByRole("button", { name: "Assign" }));
    await within(dialog).findByText("This person is not on active duty.");
  });
});

describe("FC-A5 requests on the asset page", () => {
  const open = (codes) => {
    const asset = detailOf({ requests: [requestOf()], requestsLast30Days: 1 });
    assetApi({ "GET /auth/me": me(codes), [`GET /facilities/assets/${asset.id}`]: assetAnswers.asset(asset) });
    renderApp({ path: `/facilities/assets/${asset.id}` });
  };
  it("hides the card from someone who may not read requests", async () => {
    open(["facilities.asset.read"]);
    await screen.findByRole("heading", { name: /Details/ });
    expect(screen.queryByText("Maintenance requests")).toBeNull();
    expect(screen.queryByRole("table", { name: "Maintenance requests of this asset" })).toBeNull();
  });
  it("shows it to someone who may", async () => {
    open(["facilities.asset.read", "facilities.request.read"]);
    expect(await screen.findByRole("table", { name: "Maintenance requests of this asset" })).toBeTruthy();
  });
});

describe("FC-A6 hospital-wide menu gating", () => {
  const places = (can) => visibleNav(can, APPROVAL_KINDS).flatMap((g) => g.items.map((p) => p.id));
  const canFrom = (scope) => (code, { hospitalWide = false } = {}) => code === "facilities.request.read" && (!hospitalWide || scope === "all");
  it("shows the queue places only for a hospital-wide grant", () => {
    expect(NAV_GROUPS.length).toBeGreaterThan(0);
    expect(places(canFrom("all"))).toEqual(expect.arrayContaining(["maintenanceRequests", "criticalMaintenance"]));
    const unit = places(canFrom("unit"));
    expect(unit).not.toContain("maintenanceRequests");
    expect(unit).not.toContain("criticalMaintenance");
  });
  it("refuses the queue route to a unit-scoped grant", async () => {
    mockApi({ "GET /auth/me": { status: 200, body: { ...me([]).body, permissions: [{ code: "facilities.request.read", units: [uuid("a1")] }] } } });
    renderApp({ path: "/facilities/requests" });
    expect((await screen.findByRole("status")).textContent).toMatch(/do not have access/);
  });
});

describe("FC-P4 staff picker key", () => {
  it("never puts the typed name in a query key", async () => {
    const asset = assetDetail();
    const api = mockApi({
      "GET /auth/me": me([]),
      "POST /facilities/lookups/staff": { status: 200, body: staffPickerAnswer.parse({ staff: [{ id: uuid("5a"), fullName: "Kamla Negi", employeeNo: "EMP-9" }] }) },
    });
    vi.useRealTimers();
    const { user, queryClient } = renderApp({ routes: [{ path: "/", element: <AssetUpkeepCards asset={asset} /> }], path: "/" });
    await user.click(await screen.findByRole("button", { name: "Record PM" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Find the person"), "Kamla");
    await waitFor(() => expect(api.to("POST", "/facilities/lookups/staff").length).toBeGreaterThan(0));
    const keys = queryClient.getQueryCache().getAll().map((q) => JSON.stringify(q.queryKey));
    expect(keys.filter((k) => /Kam/i.test(k))).toEqual([]);
  });
});
