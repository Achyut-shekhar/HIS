// @vitest-environment jsdom
// The catalogue: search as you type, the category filter, the cash price
// today, the next page, and the price lists with a panel's "Deactivate".
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { RUPEE } from "../../../shared/rupees.js";
import { CASHIER, CONS, EXECUTIVE, LAB, PRICE_LISTS, servicesPage, TPA, XRAY } from "../test-fixtures.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";

const ROUTES = {
  "GET /billing/price-lists": { body: { data: PRICE_LISTS } },
  "GET /billing/services": servicesPage([CONS, LAB], { nextCursor: "c2", cash: { "ZQ-LAB": 125050 } }),
  "GET /billing/services?cursor=c2": servicesPage([XRAY]),
  "GET /billing/services?q=zqlab": servicesPage([LAB], { cash: { "ZQ-LAB": 125050 } }),
  "GET /billing/services?category=CONSULTATION": servicesPage([CONS]),
};

async function open(codes = CASHIER, routes = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), ...ROUTES, ...routes });
  const app = renderApp({ path: "/billing" });
  await screen.findByRole("table", { name: "Services" });
  return { api, ...app };
}

const services = () => screen.getByRole("table", { name: "Services" });

describe("CataloguePage", () => {
  it("lists services by code with the cash price today, each linked to its page; Show more reads the next page", async () => {
    const { user } = await open();
    const lab = within(services()).getByRole("row", { name: /ZQ-LAB/ });
    expect(within(lab).getByText(`${RUPEE}1,250.50`)).toBeTruthy();
    expect(within(lab).getByRole("link", { name: "ZQ-LAB" }).getAttribute("href")).toBe(`/billing/services/${LAB.id}`);
    expect(within(within(services()).getByRole("row", { name: /ZQ-CONS/ })).getByText("No cash price")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(await within(services()).findByRole("row", { name: /ZQ-XRAY/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("searches as you type, after a pause, and only the typed text goes to the server", async () => {
    const { api, user, router } = await open();
    await user.type(screen.getByLabelText("Search services"), "zqlab");
    await waitFor(() => expect(within(services()).queryByRole("row", { name: /ZQ-CONS/ })).toBeNull());
    expect(within(services()).getByRole("row", { name: /ZQ-LAB/ })).toBeTruthy();
    const searches = api.calls.filter((c) => c.path.startsWith("/billing/services?q="));
    expect(searches.map((c) => c.path)).toEqual(["/billing/services?q=zqlab"]); // one search for the whole word
    expect(router.state.location.search).toBe(""); // the search text stays out of the URL
  });

  it("refuses a one-character search instead of sending it", async () => {
    const { api, user } = await open();
    await user.type(screen.getByLabelText("Search services"), "z");
    expect(await screen.findByText(/at least 2/i)).toBeTruthy();
    expect(api.calls.some((c) => c.path.startsWith("/billing/services?q="))).toBe(false);
  });

  it("filters by category", async () => {
    const { user } = await open();
    await user.selectOptions(screen.getByLabelText("Category"), "CONSULTATION");
    await waitFor(() => expect(within(services()).queryByRole("row", { name: /ZQ-LAB/ })).toBeNull());
    expect(within(services()).getByRole("row", { name: /ZQ-CONS/ })).toBeTruthy();
  });

  it("shows the price lists; a catalogue proposer may deactivate an active panel, never Cash", async () => {
    await open(EXECUTIVE);
    const lists = await screen.findByRole("table", { name: "Price lists" });
    const tpa = within(lists).getByRole("row", { name: /ZQ-TPA/ });
    expect(within(tpa).getByText("Cash price")).toBeTruthy(); // falls back to cash
    expect(within(tpa).getByRole("link", { name: "Deactivate ZQ-TPA" }).getAttribute("href")).toBe(`/billing/catalogue/changes/new?priceListId=${TPA.id}&op=PRICE_LIST_DEACTIVATE`);
    expect(within(within(lists).getByRole("row", { name: /^CASH/ })).queryByRole("link")).toBeNull();
  });

  it("a cashier sees the lists without Deactivate", async () => {
    await open();
    const lists = await screen.findByRole("table", { name: "Price lists" });
    expect(within(lists).queryByRole("link", { name: /Deactivate/ })).toBeNull();
  });
});
