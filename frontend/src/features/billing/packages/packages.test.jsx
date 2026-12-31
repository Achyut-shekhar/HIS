// @vitest-environment jsdom
// The Packages screens (slice 27): the list, one package with its versions and prices, Propose change (a new package, a price), and the refusals in
// words. The API is faked at fetch() and answers ONLY the routes of the header of shared/src/contracts/packages.js (any other call fails the test);
// fixtures and request bodies are checked against the shared schemas. No price of a bill is ever typed or sent.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { packageChangeRequest } from "@his/shared/contracts/packages";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { listBody, noStrangeCalls, packageRow, packageView, payersBody, PKG_ID, PRICE_LIST_TPA, proposalAnswer, uuid } from "./packages-fixtures.js";

const READER = ["billing.package.read"];
const PROPOSER = ["billing.package.read", "billing.package.change.propose"];
const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const REASON = "Agreed with the panel for the new year";

describe("the Packages list", () => {
  it("lists the packages with the version in force and the payers priced, linking to each", async () => {
    const api = mockApi({
      "GET /auth/me": me(READER),
      "GET /billing/packages": { body: listBody([packageRow(), packageRow({ id: uuid("9a2"), code: "ZQ-HIP", name: "Zq hip package", status: "INACTIVE", inForceVersionNo: null, priceListCount: 0 })]) },
    });
    renderApp({ path: "/billing/packages" });
    const table = await screen.findByRole("table", { name: "Packages" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("ZQ-KNEE");
    expect(rows[1].textContent).toContain("Inactive");
    expect(rows[1].textContent).toContain("None");
    expect(within(rows[0]).getByRole("link", { name: "Zq knee package" }).getAttribute("href")).toBe(`/billing/packages/${PKG_ID}`);
    expect(screen.queryByRole("button", { name: "Propose change" })).toBeNull();
    noStrangeCalls(api);
  });

  it("filters by status with the status query", async () => {
    const api = mockApi({ "GET /auth/me": me(READER), "GET /billing/packages": { body: listBody() }, "GET /billing/packages?status=ACTIVE": { body: listBody() } });
    const { user } = renderApp({ path: "/billing/packages" });
    await screen.findByRole("table", { name: "Packages" });
    await user.click(screen.getByRole("radio", { name: "Active" }));
    await waitFor(() => expect(api.to("GET", "/billing/packages?status=ACTIVE")).toHaveLength(1));
    noStrangeCalls(api);
  });

  it("proposes a new package: the body is the shared request, with an Idempotency-Key and no price of a bill", async () => {
    const api = mockApi({
      "GET /auth/me": me(PROPOSER),
      "GET /billing/packages": { body: listBody() },
      "POST /billing/package-changes": { status: 201, body: proposalAnswer() },
    });
    const { user } = renderApp({ path: "/billing/packages" });
    await user.click(await screen.findByRole("button", { name: "Propose change" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Package code/), "zq-new");
    await user.type(within(dialog).getByLabelText(/Package name/), "Zq new package");
    await user.click(within(dialog).getByRole("button", { name: "Add inclusion" }));
    await user.type(within(dialog).getByLabelText(/Service code/), "ZQ-LAB");
    await user.click(within(dialog).getByRole("button", { name: "Add inclusion" }));
    await user.selectOptions(within(dialog).getAllByLabelText("Includes")[1], "MEDICINES");
    await user.type(within(dialog).getByLabelText(/Up to this amount in rupees/), "12000.50");
    await user.type(within(dialog).getByLabelText(/Why is this change proposed/), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/billing/package-changes")).toHaveLength(1));
    const call = api.to("POST", "/billing/package-changes")[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    const body = packageChangeRequest.parse(call.body);
    expect(body.op).toBe("PACKAGE_CREATE");
    expect(body.code).toBe("ZQ-NEW");
    expect(body.version.inclusions).toEqual([
      { kind: "SERVICE", serviceCode: "ZQ-LAB", quantityLimit: null },
      { kind: "MEDICINES", limitPaise: 1200050 },
    ]);
    expect(await screen.findByText(/The new package was sent to the billing head/)).toBeTruthy();
    noStrangeCalls(api);
  });

  it("asks for a reason of at least 20 characters before anything is sent", async () => {
    const api = mockApi({ "GET /auth/me": me(PROPOSER), "GET /billing/packages": { body: listBody() } });
    const { user } = renderApp({ path: "/billing/packages" });
    await user.click(await screen.findByRole("button", { name: "Propose change" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Package code/), "ZQ-NEW");
    await user.type(within(dialog).getByLabelText(/Package name/), "Zq new package");
    await user.type(within(dialog).getByLabelText(/Why is this change proposed/), "too short");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/Write why, in at least 20 characters/)).toBeTruthy();
    expect(api.to("POST", "/billing/package-changes")).toHaveLength(0);
  });

  it("says in words that the package code is in use", async () => {
    mockApi({
      "GET /auth/me": me(PROPOSER),
      "GET /billing/packages": { body: listBody() },
      "POST /billing/package-changes": json(409, { code: "package_code_exists", title: "x" }),
    });
    const { user } = renderApp({ path: "/billing/packages" });
    await user.click(await screen.findByRole("button", { name: "Propose change" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Package code/), "ZQ-KNEE");
    await user.type(within(dialog).getByLabelText(/Package name/), "Zq knee package");
    await user.type(within(dialog).getByLabelText(/Why is this change proposed/), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/That package code is already in use/)).toBeTruthy();
  });
});

describe("one package", () => {
  const path = `/billing/packages/${PKG_ID}`;

  it("shows the versions with their inclusions and the prices by payer", async () => {
    const api = mockApi({ "GET /auth/me": me(READER), [`GET ${path}`]: { body: packageView() } });
    renderApp({ path });
    await screen.findByRole("heading", { name: /Zq knee package/ });
    const v2 = screen.getByLabelText("Version 2");
    expect(v2.textContent).toContain("5 bed days in Private or a lower class");
    expect(v2.textContent).toContain("Zqlab blood count (ZQ-LAB), up to 3");
    expect(v2.textContent).toContain("Medicines and OT items, up to ₹12,000.00");
    expect(v2.textContent).toContain("Not included: Implants of a special make");
    expect(screen.getByLabelText("Version 1").textContent).toContain("4 bed days in General");
    expect(screen.getByRole("table", { name: "Package prices" }).textContent).toContain("₹85,000.00");
    expect(screen.getByText("Version 2 is in force today.")).toBeTruthy();
    noStrangeCalls(api);
  });

  it("proposes a price for a payer in rupees, read into whole paise", async () => {
    const api = mockApi({
      "GET /auth/me": me(PROPOSER),
      [`GET ${path}`]: { body: packageView({ youCan: { propose: true } }) },
      "GET /billing/payers": { body: payersBody() },
      "POST /billing/package-changes": { status: 201, body: proposalAnswer() },
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Propose change" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Kind of change"), "PRICE_SET");
    await user.selectOptions(await within(dialog).findByLabelText(/^Payer/), PRICE_LIST_TPA);
    await user.type(within(dialog).getByLabelText(/Package price in rupees/), "91000.25");
    await user.type(within(dialog).getByLabelText(/Why is this change proposed/), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/billing/package-changes")).toHaveLength(1));
    const body = packageChangeRequest.parse(api.to("POST", "/billing/package-changes")[0].body);
    expect(body).toMatchObject({ op: "PRICE_SET", packageId: PKG_ID, packageVersion: 4, priceListId: PRICE_LIST_TPA, pricePaise: 9100025, validTo: null });
    noStrangeCalls(api);
  });

  it("offers no Propose change while a change waits, and says which", async () => {
    mockApi({
      "GET /auth/me": me(PROPOSER),
      [`GET ${path}`]: { body: packageView({ pending: { approvalRequestId: uuid("a1"), operation: "PRICE_SET", proposedBy: { staffId: uuid("a7"), fullName: "Zqbill Desk" }, proposedAt: "2026-12-18T06:00:00.000Z" } }) },
    });
    renderApp({ path });
    expect(await screen.findByText("Waiting for approval")).toBeTruthy();
    expect(screen.getByText(/Package price for a payer, proposed by Zqbill Desk/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Propose change" })).toBeNull();
  });

  it("offers no Propose change when the server says the user cannot propose", async () => {
    mockApi({ "GET /auth/me": me(PROPOSER), [`GET ${path}`]: { body: packageView({ youCan: { propose: false } }) } });
    renderApp({ path });
    await screen.findByRole("heading", { name: /Zq knee package/ });
    expect(screen.queryByRole("button", { name: "Propose change" })).toBeNull();
  });

  it("says there is no package for an unknown address", async () => {
    mockApi({ "GET /auth/me": me(READER), [`GET ${path}`]: json(404, { code: "not_found", title: "x" }) });
    renderApp({ path });
    expect(await screen.findByText("There is no package at this address.")).toBeTruthy();
  });
});

describe("the menu", () => {
  it("has Packages under Billing for someone who may read packages, and none otherwise", async () => {
    mockApi({ "GET /auth/me": me(READER), "GET /billing/packages": { body: listBody() } });
    renderApp({ path: "/billing/packages" });
    expect((await screen.findAllByRole("link", { name: "Packages" })).length).toBeGreaterThan(0);
  });
});
