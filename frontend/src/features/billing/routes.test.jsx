// @vitest-environment jsdom
// Who reaches which billing and approvals screen, and which links the navbar
// shows: each needs a hospital-wide grant of its permission (a grant for some
// units only is not enough, as the server checks), and each user's home page
// offers the tasks of their work.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { CASHIER, CATALOGUE_APPROVE, CATALOGUE_PROPOSE, EXECUTIVE, HEAD, meWith, READ, TARIFF_APPROVE, TARIFF_PROPOSE, uuid } from "./test-fixtures.js";
import { me, mockApi, renderApp } from "../../test/render.jsx";

const NO_ACCESS = "You do not have access to this screen. Ask IT if you need it.";
const all = (codes) => codes.map((c) => [c, "all"]);
const QUIET = {
  "GET /billing/price-lists": { body: { data: [] } },
  "GET /billing/services": { body: { data: [], nextCursor: null } },
  "GET /billing/departments": { body: { data: [] } },
  "GET /approvals/inbox": { body: { data: [], total: 2 } },
  "GET /approvals/mine?status=PENDING": { body: { data: [], nextCursor: null } },
};

async function landOn(path, meReply, routes = {}) {
  const api = mockApi({ ...QUIET, "GET /auth/me": meReply, ...routes });
  const app = renderApp({ path });
  await waitFor(() => expect(api.to("GET", "/auth/me").length).toBeGreaterThan(0));
  await screen.findByRole("button", { name: "Test Clerk" }); // the signed-in frame
  return { api, ...app };
}

/** A link in the navbar, or null. */
const link = (name) => within(screen.getByRole("navigation", { name: "Main" })).queryByRole("link", { name });
/** The home page's task tiles (their names), once they show. */
async function tiles() {
  const list = await screen.findByRole("list", { name: "Your tasks" });
  return within(list)
    .getAllByRole("link")
    .map((a) => document.getElementById(a.getAttribute("aria-labelledby")).textContent);
}

describe("billing routes and links", () => {
  it("a cashier (read only) sees the catalogue and its navbar link, but no way to propose or approve", async () => {
    const { router } = await landOn("/", me(CASHIER));
    expect(router.state.location.pathname).toBe("/"); // the cashier's home page stays
    expect(await tiles()).toEqual(["Find a patient", "Catalogue and prices"]);
    expect(link("Catalogue and prices")).toBeTruthy();
    expect(link(/^Inbox/)).toBeNull();
    expect(link("My requests")).toBeNull();
    expect(link(/^Propose/)).toBeNull();
    await router.navigate("/billing");
    expect(await screen.findByLabelText("Search services")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Propose price changes" })).toBeNull();
    expect(screen.queryByRole("link", { name: "New service" })).toBeNull();
    expect(screen.queryByRole("link", { name: "New panel" })).toBeNull();
    await router.navigate("/billing/changes/new");
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
  });

  it("read for some units only: no catalogue link and no catalogue", async () => {
    await landOn("/billing", meWith([[READ, [uuid(51)]]]));
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
    expect(link("Catalogue and prices")).toBeNull();
    expect(screen.queryByLabelText("Search services")).toBeNull();
  });

  it("a billing executive starts with the two propose tasks and My requests; the catalogue offers the propose actions; no Inbox link", async () => {
    const { router, api } = await landOn("/", me(EXECUTIVE));
    expect(await tiles()).toEqual(["Propose a price change", "Propose a catalogue change", "My requests"]);
    expect(router.state.location.pathname).toBe("/");
    expect(link("My requests")).toBeTruthy();
    expect(link("Propose a price change").getAttribute("href")).toBe("/billing/changes/new");
    expect(link("Propose a catalogue change").getAttribute("href")).toBe("/billing/catalogue/changes/new");
    expect(link(/^Inbox/)).toBeNull();
    expect(api.to("GET", "/approvals/inbox")).toHaveLength(0);
    await router.navigate("/billing");
    expect(await screen.findByRole("link", { name: "Propose price changes" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "New service" }).getAttribute("href")).toBe("/billing/catalogue/changes/new?op=SERVICE_CREATE");
    expect(screen.getByRole("link", { name: "New panel" }).getAttribute("href")).toBe("/billing/catalogue/changes/new?op=PRICE_LIST_CREATE");
  });

  it("a billing head starts with the approvals waiting (the inbox total) and the catalogue; the navbar's Inbox shows the same count", async () => {
    const { router } = await landOn("/", me(HEAD));
    expect(await tiles()).toEqual(["Approvals waiting", "Catalogue and prices"]);
    expect(router.state.location.pathname).toBe("/");
    expect(await within(screen.getByRole("navigation", { name: "Main" })).findByRole("link", { name: "Inbox, 2 waiting" })).toBeTruthy();
    expect(link("My requests")).toBeNull();
  });

  it.each([
    ["tariff", TARIFF_APPROVE],
    ["catalogue", CATALOGUE_APPROVE],
  ])("approving %s changes alone is enough for the Inbox link", async (_, code) => {
    await landOn("/", meWith(all([READ, code])));
    expect(await within(screen.getByRole("navigation", { name: "Main" })).findByRole("link", { name: /^Inbox/ })).toBeTruthy();
  });

  it("approve or propose for some units only shows neither link", async () => {
    const { api } = await landOn("/", meWith([[READ, "all"], [TARIFF_APPROVE, [uuid(51)]], [CATALOGUE_PROPOSE, [uuid(51)]]]));
    expect(link(/^Inbox/)).toBeNull();
    expect(link("My requests")).toBeNull();
    expect(link(/^Propose/)).toBeNull();
    expect(api.to("GET", "/approvals/inbox")).toHaveLength(0); // nothing is asked for a link not shown
  });

  it("the price form needs tariff propose and read, hospital-wide", async () => {
    await landOn("/billing/changes/new", meWith(all([TARIFF_PROPOSE])));
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
  });

  it("the catalogue form needs catalogue propose; tariff propose is not enough", async () => {
    await landOn("/billing/catalogue/changes/new", meWith(all([READ, TARIFF_PROPOSE])));
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
  });

  it("catalogue propose for some units only is not enough", async () => {
    await landOn("/billing/catalogue/changes/new", meWith([[READ, "all"], [CATALOGUE_PROPOSE, [uuid(51)]]]));
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
  });

  it("with catalogue propose and read, the catalogue form opens", async () => {
    await landOn("/billing/catalogue/changes/new", meWith(all([READ, CATALOGUE_PROPOSE])));
    expect(await screen.findByRole("heading", { name: "Propose a catalogue change" })).toBeTruthy();
  });

  it("a user who may approve nothing is sent from the inbox to their own requests", async () => {
    const { router } = await landOn("/approvals", me(EXECUTIVE));
    await waitFor(() => expect(router.state.location.pathname).toBe("/approvals/mine"));
    expect(await screen.findByRole("heading", { name: "My requests" })).toBeTruthy();
  });
});
