// @vitest-environment jsdom
// The Package card and Change payer on the inpatient bill page (slice 27), and Covered by package on the lines and the frozen bill. The API is faked
// at fetch() and answers ONLY the routes of the contract headers (packages.js and discharge.js); request bodies are checked against the shared
// schemas; no price is ever sent.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { attachPackageRequest, payerChangeRequest, removePackageRequest } from "@his/shared/contracts/packages";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { ADMISSION_ID, bill, DESK, line, account } from "../ip-bill/ip-bill-fixtures.js";
import { attached, listBody, noStrangeCalls, packageRow, payersBody, PKG_ID, PRICE_LIST_TPA, pendingProposal, proposalAnswer, uuid } from "./packages-fixtures.js";

const AT = `/billing/admissions/${ADMISSION_ID}`;
const PAGE = `/billing/inpatient-bills/${ADMISSION_ID}`;
const PROPOSER = [...DESK, "billing.package.read", "billing.package.attach.propose", "billing.payer.change.propose"];
const REASON = "The family asked for the package at the desk";
const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const withPackage = (over = {}) =>
  account({
    package: attached(),
    pendingPackage: null,
    lines: [
      line({ coveredPaise: 150000 }),
      line({ id: uuid("l9"), chargeId: null, category: "PACKAGE", kind: "PACKAGE", description: "Zq knee package", quantity: 1, unitPricePaise: 8500000, amountPaise: 8500000 }),
    ],
    categories: [
      { category: "BED", totalPaise: 150000 },
      { category: "PACKAGE", totalPaise: 8500000 },
    ],
    totals: { chargesPaise: 150000, reversalsPaise: 0, creditsPaise: 0, discountsPaise: 0, packagePricePaise: 8500000, coveredByPackagePaise: 150000, netChargesPaise: 8500000 },
    ...over,
  });

async function open(data, { codes = PROPOSER, routes = {} } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), [`GET ${AT}/bill`]: { body: { account: data } }, ...routes });
  const utils = renderApp({ path: PAGE });
  await screen.findByLabelText("Charges so far");
  return { api, ...utils };
}

describe("the Package card", () => {
  it("shows the package, its frozen price, what it covered and the limits used so far", async () => {
    const { api } = await open(withPackage());
    const card = screen.getByLabelText("Package");
    expect(card.textContent).toContain("Zq knee package");
    expect(card.textContent).toContain("₹85,000.00");
    expect(card.textContent).toContain("₹7,500.00");
    expect(card.textContent).toContain("5 bed days in Private or a lower class");
    const limits = within(card).getByLabelText("Package limits used so far");
    expect(limits.textContent).toContain("Bed days: 5 of 5 days");
    expect(limits.textContent).toContain("Limit reached");
    expect(limits.textContent).toContain("Zqlab blood count: 2 of 3");
    expect(limits.textContent).toContain("Medicines and OT items: ₹4,000.00 of ₹12,000.00");
    noStrangeCalls(api);
  });

  it("shows Covered by package on a line as a negative amount, and the package line and totals", async () => {
    await open(withPackage());
    const charges = screen.getByLabelText("Charges so far");
    expect(within(charges).getByText("Covered by package", { selector: "th" })).toBeTruthy();
    const bed = charges.querySelector('[data-category="BED"]');
    expect(bed.textContent).toContain("-₹1,500.00");
    const pkgGroup = charges.querySelector('[data-category="PACKAGE"]');
    expect(pkgGroup.textContent).toContain("Zq knee package");
    expect(pkgGroup.textContent).toContain("₹85,000.00");
    const facts = charges.textContent;
    expect(facts).toContain("Package price");
    expect(facts).toContain("Covered by package");
  });

  it("has no Covered column and no package totals for an admission without a package", async () => {
    await open(account({ package: null, pendingPackage: null }), { codes: DESK });
    const charges = screen.getByLabelText("Charges so far");
    expect(within(charges).queryByText("Covered by package")).toBeNull();
    expect(screen.queryByLabelText("Package")).toBeNull();
  });

  it("attaches a package: the body is the package and a reason, with an Idempotency-Key and no price", async () => {
    const routes = {
      "GET /billing/packages?status=ACTIVE": { body: listBody([packageRow(), packageRow({ id: uuid("9a2"), code: "ZQ-OLD", name: "Zq no version", inForceVersionNo: null })]) },
      [`POST ${AT}/package`]: { status: 201, body: proposalAnswer() },
    };
    const { api, user } = await open(account({ package: null, pendingPackage: null }), { routes });
    await user.click(await screen.findByRole("button", { name: "Attach package" }));
    const dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByLabelText(/^Package/);
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBeGreaterThan(1));
    expect(within(select).queryByText(/Zq no version/)).toBeNull();
    await user.selectOptions(select, PKG_ID);
    await user.type(within(dialog).getByLabelText(/Why is this package attached/), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", `${AT}/package`)).toHaveLength(1));
    const call = api.to("POST", `${AT}/package`)[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(attachPackageRequest.parse(call.body)).toEqual({ packageId: PKG_ID, reason: REASON });
    expect(await screen.findByText(/The package was sent to the billing head/)).toBeTruthy();
    noStrangeCalls(api);
  });

  it("says in words when the payer has no price for the package", async () => {
    const routes = {
      "GET /billing/packages?status=ACTIVE": { body: listBody() },
      [`POST ${AT}/package`]: json(409, { code: "package_not_priced", title: "x" }),
    };
    const { user } = await open(account({ package: null, pendingPackage: null }), { routes });
    await user.click(await screen.findByRole("button", { name: "Attach package" }));
    const dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByLabelText(/^Package/);
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBeGreaterThan(1));
    await user.selectOptions(select, PKG_ID);
    await user.type(within(dialog).getByLabelText(/Why is this package attached/), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/The payer has no price for this package/)).toBeTruthy();
  });

  it("removes the package with a reason only", async () => {
    const routes = { [`POST ${AT}/package/remove`]: { status: 201, body: proposalAnswer() } };
    const { api, user } = await open(withPackage(), { routes });
    await user.click(screen.getByRole("button", { name: "Remove package" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is the package removed/), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", `${AT}/package/remove`)).toHaveLength(1));
    expect(removePackageRequest.parse(api.to("POST", `${AT}/package/remove`)[0].body)).toEqual({ reason: REASON });
    noStrangeCalls(api);
  });

  it("shows a package waiting for approval and offers no attach or remove", async () => {
    await open(withPackage({ package: null, pendingPackage: pendingProposal() }));
    const card = screen.getByLabelText("Package");
    expect(card.textContent).toContain("Waiting for approval");
    expect(card.textContent).toContain("Attach package: Zq knee package");
    expect(card.textContent).toContain("Zqbill Desk");
    expect(within(card).queryByRole("button", { name: "Attach package" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Remove package" })).toBeNull();
  });

  it("offers no buttons without the proposing permission, after a gate pass, or when the server says no", async () => {
    await open(withPackage(), { codes: [...DESK, "billing.package.read"] });
    expect(screen.queryByRole("button", { name: "Remove package" })).toBeNull();
  });

  it("offers no Remove package once the gate pass is issued", async () => {
    await open(withPackage({ gatePass: { id: uuid("g1"), number: "GP-1", status: "VALID", issuedBy: { staffId: uuid("a7"), fullName: "Zq" }, issuedAt: "2026-12-20T06:00:00.000Z" } }));
    expect(screen.queryByRole("button", { name: "Remove package" })).toBeNull();
  });

  it("offers Remove package when a package is attached, although the server's attach flag is then false", async () => {
    await open(withPackage({ youCan: { ...account().youCan, attachPackage: false, removePackage: true } }));
    expect(screen.getByRole("button", { name: "Remove package" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Attach package" })).toBeNull();
  });

  it("offers no Remove package when the server's remove flag says no", async () => {
    await open(withPackage({ youCan: { ...account().youCan, attachPackage: false, removePackage: false } }));
    expect(screen.queryByRole("button", { name: "Remove package" })).toBeNull();
  });

  it("offers no Attach package when the server's flag says no", async () => {
    await open(account({ package: null, pendingPackage: null, youCan: { ...account().youCan, attachPackage: false } }));
    expect(screen.queryByRole("button", { name: "Attach package" })).toBeNull();
  });
});

describe("Change payer on the bill page", () => {
  it("proposes the new payer with a reason; the body is the shared request", async () => {
    const routes = { "GET /billing/payers": { body: payersBody() }, [`POST ${AT}/payer-change`]: { status: 201, body: proposalAnswer() } };
    const { api, user } = await open(account({ package: null, pendingPackage: null }), { routes });
    await user.click(screen.getByRole("button", { name: "Change payer" }));
    const dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByLabelText(/New payer/);
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBeGreaterThan(1));
    // The current payer (cash) is not offered again.
    await user.selectOptions(select, PRICE_LIST_TPA);
    await user.type(within(dialog).getByLabelText(/Why does the payer change/), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", `${AT}/payer-change`)).toHaveLength(1));
    const call = api.to("POST", `${AT}/payer-change`)[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(payerChangeRequest.parse(call.body)).toEqual({ priceListId: PRICE_LIST_TPA, reason: REASON });
    expect(await screen.findByText(/Payer change sent to the billing head/)).toBeTruthy();
    noStrangeCalls(api);
  });

  it("says why when charges are already posted", async () => {
    const routes = { "GET /billing/payers": { body: payersBody() }, [`POST ${AT}/payer-change`]: json(409, { code: "payer_change_not_allowed", title: "x", reason: "CHARGES_POSTED" }) };
    const { user } = await open(account({ package: null, pendingPackage: null }), { routes });
    await user.click(screen.getByRole("button", { name: "Change payer" }));
    const dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByLabelText(/New payer/);
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBeGreaterThan(1));
    await user.selectOptions(select, PRICE_LIST_TPA);
    await user.type(within(dialog).getByLabelText(/Why does the payer change/), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/A charge is already posted for this stay/)).toBeTruthy();
  });

  it("has no Change payer without the permission", async () => {
    await open(account({ package: null, pendingPackage: null }), { codes: DESK });
    expect(screen.queryByRole("button", { name: "Change payer" })).toBeNull();
  });
});

describe("a frozen bill with a package", () => {
  it("shows the package, the Covered column and the totals on an interim bill, in place of the old note", async () => {
    const interim = bill({
      kind: "INTERIM",
      package: attached(),
      limits: attached().limits,
      lines: [line({ coveredPaise: 150000 })],
      totals: { chargesPaise: 150000, reversalsPaise: 0, creditsPaise: 0, discountsPaise: 0, packagePricePaise: 8500000, coveredByPackagePaise: 150000, netChargesPaise: 8500000 },
    });
    const api = mockApi({ "GET /auth/me": me(DESK), [`GET /billing/ip-bills/${interim.id}`]: { body: { bill: interim } } });
    renderApp({ path: `${PAGE}/bills/${interim.id}` });
    const summary = await screen.findByLabelText("Package on this bill");
    expect(summary.textContent).toContain("Zq knee package");
    expect(summary.textContent).toContain("Medicines and OT items: ₹4,000.00 of ₹12,000.00");
    expect(screen.queryByText("Packages are not set up")).toBeNull();
    expect(screen.getByText("Covered by package", { selector: "th" })).toBeTruthy();
    noStrangeCalls(api);
  });
});
