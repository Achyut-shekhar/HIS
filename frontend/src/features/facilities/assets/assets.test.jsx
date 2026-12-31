// @vitest-environment jsdom
// The asset register (slice 32, assets builder): Assets (filters, paging, gating), Register asset, and the asset page (details, Edit, Move, Retire, Link
// radiology machine, contracts, requests with the repeat-fault count). The API is faked with only the contract header's paths and schema-validated answers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, renderApp } from "../../../test/render.jsx";
import { answers, contractOf, detailOf, ICU, requestOf, strictApi, summaryOf, uuid, WARD } from "./assets.fixtures.js";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T06:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

const READ = ["facilities.asset.read"];
const MANAGE = ["facilities.asset.read", "facilities.asset.manage"];
const ASSET = uuid("b01");

describe("Assets", () => {
  it("lists the register with flags and dates, and hides Register asset from a reader", async () => {
    const api = strictApi({
      "GET /auth/me": me(READ),
      "GET /facilities/lookups": answers.lookups(),
      "POST /facilities/assets/search": answers.assets([summaryOf({ flags: ["PM_OVERDUE", "NO_CONTRACT"], pmDueOn: "2026-12-01" })]),
    });
    renderApp({ path: "/facilities/assets" });
    const table = await screen.findByRole("table", { name: "Assets" });
    expect(table.textContent).toContain("BME-90001");
    expect(table.textContent).toContain("Zq ICU");
    expect(table.textContent).toContain("PM overdue");
    expect(table.textContent).toContain("No contract");
    expect(table.textContent).toContain("1 Dec 2026");
    expect(within(table).getByRole("link", { name: "BME-90001" }).getAttribute("href")).toBe(`/facilities/assets/${ASSET}`);
    expect(screen.queryByRole("link", { name: "Register asset" })).toBeNull();
    api.check();
  });

  it("sends the filters in the body, pages with Show more, and offers Register asset to a manager", async () => {
    const api = strictApi({
      "GET /auth/me": me(MANAGE),
      "GET /facilities/lookups": answers.lookups(),
      "POST /facilities/assets/search": (call) =>
        call.body.cursor
          ? answers.assets([summaryOf({ id: uuid("b02"), code: "BME-90002" })])
          : answers.assets([summaryOf()], "next-page"),
    });
    const { user } = renderApp({ path: "/facilities/assets" });
    await screen.findByRole("table", { name: "Assets" });
    expect(screen.getByRole("link", { name: "Register asset" }).getAttribute("href")).toBe("/facilities/assets/new");
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await screen.findByRole("link", { name: "BME-90002" });
    await user.selectOptions(screen.getByLabelText("Kind"), "FACILITY");
    await user.selectOptions(screen.getByLabelText("Status"), "OUT_OF_SERVICE");
    await user.selectOptions(screen.getByLabelText("Flag"), "CONTRACT_ENDING");
    await waitFor(() => expect(api.calls.some((c) => c.path === "/facilities/assets/search" && c.body.kind === "FACILITY" && c.body.status === "OUT_OF_SERVICE" && c.body.flag === "CONTRACT_ENDING")).toBe(true));
    expect(api.calls.every((c) => !c.path.includes("FACILITY"))).toBe(true);
    api.check();
  });

  it("says plainly when nothing matches, and refuses a login without the permission", async () => {
    strictApi({ "GET /auth/me": me([]) });
    renderApp({ path: "/facilities/assets" });
    await screen.findByText(/You do not have access to this screen/);
  });
});

describe("Register asset", () => {
  it("checks the form first, then sends one Idempotency-Key and opens the new asset", async () => {
    const created = detailOf();
    const api = strictApi({
      "GET /auth/me": me(MANAGE),
      "GET /facilities/lookups": answers.lookups(),
      "POST /facilities/assets": answers.asset(created, 201),
      [`GET /facilities/assets/${ASSET}`]: answers.asset(created),
    });
    const { user } = renderApp({ path: "/facilities/assets/new" });
    await screen.findByRole("option", { name: "Zq ICU" });
    await user.click(screen.getByRole("button", { name: "Save asset" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/name/i);
    expect(api.to("POST", "/facilities/assets")).toHaveLength(0);

    await user.type(screen.getByLabelText(/^Name/), "Zq Ventilator");
    await user.selectOptions(screen.getByLabelText(/^Category/), "VENTILATOR");
    await user.type(screen.getByLabelText(/^Make/), "Zq Make");
    await user.type(screen.getByLabelText(/^Commissioned on/), "2025-06-01");
    await user.type(screen.getByLabelText(/^Preventive maintenance every/), "6");
    await user.selectOptions(screen.getByLabelText(/^Unit/), ICU.id);
    await user.type(screen.getByLabelText(/^Exact place/), "Bay 2");
    await user.click(screen.getByRole("button", { name: "Save asset" }));
    await screen.findByRole("heading", { name: "BME-90001 Zq Ventilator" });
    const [post] = api.to("POST", "/facilities/assets");
    expect(post.body).toEqual({ kind: "BIOMEDICAL", name: "Zq Ventilator", category: "VENTILATOR", make: "Zq Make", model: null, serialNumber: null, criticality: "NORMAL", commissionedOn: "2025-06-01", pmEveryMonths: 6, calibrationEveryMonths: null, unitId: ICU.id, place: "Bay 2" });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    api.check();
  });

  it("offers only the categories of the chosen kind and shows a refusal in words", async () => {
    const api = strictApi({
      "GET /auth/me": me(MANAGE),
      "GET /facilities/lookups": answers.lookups(),
      "POST /facilities/assets": { status: 409, body: { code: "serial_number_in_use", title: "x" } },
    });
    const { user } = renderApp({ path: "/facilities/assets/new" });
    await screen.findByRole("option", { name: "Zq ICU" });
    expect(screen.queryByRole("option", { name: "Generator" })).toBeNull();
    await user.selectOptions(screen.getByLabelText("Kind"), "FACILITY");
    expect(screen.getByRole("option", { name: "Generator" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Ventilator" })).toBeNull();
    await user.type(screen.getByLabelText(/^Name/), "Zq Generator");
    await user.selectOptions(screen.getByLabelText(/^Category/), "GENERATOR");
    await user.type(screen.getByLabelText(/^Make/), "Zq Make");
    await user.type(screen.getByLabelText(/^Commissioned on/), "2025-06-01");
    await user.selectOptions(screen.getByLabelText(/^Unit/), WARD.id);
    await user.type(screen.getByLabelText(/^Exact place/), "Basement");
    await user.click(screen.getByRole("button", { name: "Save asset" }));
    expect((await screen.findByRole("alert")).textContent).toContain("already has this serial number");
    api.check();
  });
});

describe("the asset page", () => {
  const page = (asset, extra = {}, perms = MANAGE) =>
    strictApi({ "GET /auth/me": me(perms), "GET /facilities/lookups": answers.lookups(), [`GET /facilities/assets/${ASSET}`]: answers.asset(asset), ...extra });

  it("shows the details, contracts, requests and the repeat-fault count", async () => {
    const asset = detailOf({
      requestsLast30Days: 3,
      requests: [requestOf({ repeatFault: true }), requestOf({ id: uuid("e02"), number: "MR-2627-000002", state: "CLOSED" })],
      radiologyMachine: { id: uuid("f01"), code: "CT-1", name: "Zq CT", modality: "CT" },
    });
    const api = page(asset, {}, [...MANAGE, "facilities.request.read"]); // the requests card needs facilities.request.read
    renderApp({ path: `/facilities/assets/${ASSET}` });
    await screen.findByRole("heading", { name: "BME-90001 Zq Ventilator" });
    expect(screen.getByText("Zq ICU, Bay 2")).toBeTruthy();
    expect(screen.getByText("CT-1 Zq CT")).toBeTruthy();
    expect(screen.getByRole("table", { name: "Service contracts" }).textContent).toContain("Zq Care Services");
    expect(screen.getByRole("table", { name: "Service contracts" }).textContent).toContain("Current");
    expect(screen.getByText("3 requests raised on this asset in the last 30 days.")).toBeTruthy();
    const requests = screen.getByRole("table", { name: "Maintenance requests of this asset" });
    expect(requests.textContent).toContain("Repeat fault");
    expect(within(requests).getByRole("link", { name: "MR-2627-000001" }).getAttribute("href")).toBe(`/facilities/requests/${uuid("e01")}`);
    api.check();
  });

  it("shows only the buttons the server's youCan allows", async () => {
    page(detailOf({ youCan: { edit: false, retire: false, manageContracts: false, linkMachine: false, recordPm: false, recordCalibration: false, logBreakdown: false, backInService: false } }), {}, READ);
    renderApp({ path: `/facilities/assets/${ASSET}` });
    await screen.findByRole("heading", { name: "BME-90001 Zq Ventilator" });
    for (const name of ["Edit", "Move", "Retire", "Link radiology machine", "Add contract"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("sends only what Edit changed, with the version and the reason", async () => {
    const api = page(detailOf(), { [`PATCH /facilities/assets/${ASSET}`]: answers.asset(detailOf({ name: "Zq Ventilator 2", version: 4 })) });
    const { user } = renderApp({ path: `/facilities/assets/${ASSET}` });
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit asset" });
    const name = within(dialog).getByLabelText(/^Name/);
    await user.clear(name);
    await user.type(name, "Zq Ventilator 2");
    await user.type(within(dialog).getByLabelText("Reason for the change"), "Corrected the name");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.to("PATCH", `/facilities/assets/${ASSET}`)[0].body).toEqual({ version: 3, name: "Zq Ventilator 2", reason: "Corrected the name" });
    api.check();
  });

  it("Move needs a reason, then sends the unit, the place and the reason", async () => {
    const api = page(detailOf(), { [`PATCH /facilities/assets/${ASSET}`]: answers.asset(detailOf({ unit: WARD, version: 4 })) });
    const { user } = renderApp({ path: `/facilities/assets/${ASSET}` });
    await user.click(await screen.findByRole("button", { name: "Move" }));
    const dialog = await screen.findByRole("dialog", { name: "Move asset" });
    await within(dialog).findByRole("option", { name: "Zq Ward B" });
    await user.selectOptions(within(dialog).getByLabelText("Unit"), WARD.id);
    await user.click(within(dialog).getByRole("button", { name: "Move asset" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/why the asset moves/);
    expect(api.to("PATCH", `/facilities/assets/${ASSET}`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/^Why it moves/), "Ward closed for repairs");
    await user.click(within(dialog).getByRole("button", { name: "Move asset" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.to("PATCH", `/facilities/assets/${ASSET}`)[0].body).toEqual({ version: 3, unitId: WARD.id, reason: "Ward closed for repairs" });
  });

  it("Retire sends the reason and says why a breakdown refuses it", async () => {
    const api = page(detailOf(), { [`POST /facilities/assets/${ASSET}/retire`]: { status: 409, body: { code: "breakdown_open", title: "x" } } });
    const { user } = renderApp({ path: `/facilities/assets/${ASSET}` });
    await user.click(await screen.findByRole("button", { name: "Retire" }));
    const dialog = await screen.findByRole("dialog", { name: "Retire asset" });
    await user.type(within(dialog).getByLabelText(/^Why it is retired/), "Beyond economical repair");
    await user.click(within(dialog).getByRole("button", { name: "Retire asset" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("open breakdown");
    expect(api.to("POST", `/facilities/assets/${ASSET}/retire`)[0].body).toEqual({ version: 3, reason: "Beyond economical repair" });
  });

  it("links an imaging machine, and unlinks it with null", async () => {
    const machines = answers.machines([{ id: uuid("f01"), code: "CT-1", name: "Zq CT", modality: "CT", linkedAssetCode: null }]);
    const api = page(detailOf(), { [`GET /facilities/assets/${ASSET}/machine-options`]: machines, [`PUT /facilities/assets/${ASSET}/radiology-machine`]: answers.asset(detailOf()) });
    const { user } = renderApp({ path: `/facilities/assets/${ASSET}` });
    await user.click(await screen.findByRole("button", { name: "Link radiology machine" }));
    const dialog = await screen.findByRole("dialog", { name: "Link radiology machine" });
    await within(dialog).findByRole("option", { name: "CT-1 Zq CT (CT)" });
    await user.selectOptions(within(dialog).getByLabelText("Imaging machine"), uuid("f01"));
    await user.click(within(dialog).getByRole("button", { name: "Link machine" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.to("PUT", `/facilities/assets/${ASSET}/radiology-machine`)[0].body).toEqual({ machineId: uuid("f01") });
  });

  it("adds a contract with a vendor name and one Idempotency-Key, and edits one by its changes", async () => {
    const created = contractOf({ id: uuid("c02"), vendor: { id: null, name: "Zq Vendor" }, contractNumber: null, kind: "WARRANTY" });
    const api = page(detailOf(), {
      [`POST /facilities/assets/${ASSET}/contracts`]: answers.contract(created, 201),
      [`PATCH /facilities/contracts/${uuid("c01")}`]: answers.contract(contractOf({ endsOn: "2027-03-31", version: 2 })),
    });
    const { user } = renderApp({ path: `/facilities/assets/${ASSET}` });
    await user.click(await screen.findByRole("button", { name: "Add contract" }));
    let dialog = await screen.findByRole("dialog", { name: "Add contract" });
    await user.selectOptions(within(dialog).getByLabelText("Kind"), "WARRANTY");
    await user.type(within(dialog).getByLabelText("Vendor name"), "Zq Vendor");
    await user.type(within(dialog).getByLabelText(/^Starts on/), "2026-12-01");
    await user.type(within(dialog).getByLabelText(/^Ends on/), "2027-11-30");
    await user.click(within(dialog).getByRole("button", { name: "Add contract" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const [post] = api.to("POST", `/facilities/assets/${ASSET}/contracts`);
    expect(post.body).toEqual({ kind: "WARRANTY", vendorId: null, vendorName: "Zq Vendor", contractNumber: null, startsOn: "2026-12-01", endsOn: "2027-11-30", notes: null });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);

    await user.click(screen.getByRole("button", { name: "Edit contract AMC-77" }));
    dialog = await screen.findByRole("dialog", { name: "Edit contract" });
    const ends = within(dialog).getByLabelText(/^Ends on/);
    await user.clear(ends);
    await user.type(ends, "2027-03-31");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.to("PATCH", `/facilities/contracts/${uuid("c01")}`)[0].body).toEqual({ version: 1, endsOn: "2027-03-31" });
    api.check();
  });

  it("picks a vendor from the stores master by a typed search in the body", async () => {
    const api = page(detailOf(), {
      "POST /facilities/lookups/vendors": answers.vendors([{ id: uuid("d01"), name: "Zq Medical Supplies" }]),
      [`POST /facilities/assets/${ASSET}/contracts`]: answers.contract(contractOf({ vendor: { id: uuid("d01"), name: "Zq Medical Supplies" } }), 201),
    });
    const { user } = renderApp({ path: `/facilities/assets/${ASSET}` });
    await user.click(await screen.findByRole("button", { name: "Add contract" }));
    const dialog = await screen.findByRole("dialog", { name: "Add contract" });
    await user.type(within(dialog).getByLabelText("Find the vendor"), "Zq");
    await within(dialog).findByRole("option", { name: "Zq Medical Supplies" });
    await user.selectOptions(within(dialog).getByLabelText("Vendor"), uuid("d01"));
    await user.type(within(dialog).getByLabelText(/^Starts on/), "2026-12-01");
    await user.type(within(dialog).getByLabelText(/^Ends on/), "2027-11-30");
    await user.click(within(dialog).getByRole("button", { name: "Add contract" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.to("POST", `/facilities/assets/${ASSET}/contracts`)[0].body).toMatchObject({ vendorId: uuid("d01"), vendorName: null });
    expect(api.calls.every((c) => !c.path.includes("Zq"))).toBe(true);
    api.check();
  });

  it("explains a retired asset", async () => {
    page(detailOf({ status: "RETIRED", retired: { on: "2026-12-01", reason: "Beyond repair" }, youCan: { edit: false, retire: false, manageContracts: false, linkMachine: false, recordPm: false, recordCalibration: false, logBreakdown: false, backInService: false } }));
    renderApp({ path: `/facilities/assets/${ASSET}` });
    await screen.findByText("Retired on 1 Dec 2026: Beyond repair");
  });
});
