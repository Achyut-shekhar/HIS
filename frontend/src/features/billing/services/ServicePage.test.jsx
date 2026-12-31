// @vitest-environment jsdom
// One service's prices: current, scheduled and history per list, what a list
// with no price today means, the changes waiting for approval with links to
// them (a passed date marked), the Doctor column only where doctors are
// priced, and the proposers' actions.
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { RUPEE } from "../../../shared/rupees.js";
import { CASH, CASHIER, CONS, CORP, EXECUTIVE, TPA, uuid } from "../test-fixtures.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";

const doctor = { id: uuid("s1"), employeeNo: "E-0077", fullName: "Zqdoc Sharma" };
const TARIFFS = {
  today: "2026-12-14",
  service: { id: CONS.id, code: CONS.code, name: CONS.name, doctorPricing: true },
  lists: [
    {
      priceList: CASH,
      current: [
        { id: uuid("t1"), doctor: null, amountPaise: 50000, validFrom: "2026-01-01", validTo: null, state: "CURRENT", approvalRequestId: uuid("a2") },
        { id: uuid("t2"), doctor, amountPaise: 80000, validFrom: "2026-01-01", validTo: "2027-01-01", state: "CURRENT", approvalRequestId: uuid("a2") },
      ],
      future: [{ id: uuid("t3"), doctor: null, amountPaise: 55000, validFrom: "2027-01-01", validTo: null, state: "FUTURE", approvalRequestId: uuid("a3") }],
      past: [
        { id: uuid("t4"), doctor: null, amountPaise: 45000, validFrom: "2025-01-01", validTo: "2026-01-01", state: "ENDED", approvalRequestId: null },
        { id: uuid("t5"), doctor: null, amountPaise: 47000, validFrom: "2025-06-01", validTo: "2025-06-01", state: "CANCELLED", approvalRequestId: uuid("a1") },
      ],
    },
    // Only history on the corporate panel: its price ended.
    { priceList: CORP, current: [], future: [], past: [{ id: uuid("t6"), doctor: null, amountPaise: 40000, validFrom: "2025-01-01", validTo: "2026-06-01", state: "ENDED", approvalRequestId: uuid("a4") }] },
    { priceList: TPA, current: [], future: [], past: [] },
  ],
  pending: [
    { approvalRequestId: uuid("a9"), line: 2, priceListId: CORP.id, doctor: null, action: "SET", amountPaise: 60000, effectiveFrom: "2027-04-01", blockedBy: null },
    { approvalRequestId: uuid("a8"), line: 1, priceListId: TPA.id, doctor: null, action: "END", amountPaise: null, effectiveFrom: "2026-12-10", blockedBy: "effective_date_passed" },
  ],
};
/** A service with one price for every doctor, priced on CASH only, nothing waiting. */
const LAB_TARIFFS = {
  today: "2026-12-14",
  service: { id: CONS.id, code: CONS.code, name: CONS.name, doctorPricing: false },
  lists: [
    {
      priceList: CASH,
      current: [{ id: uuid("t7"), doctor: null, amountPaise: 30000, validFrom: "2026-01-01", validTo: null, state: "CURRENT", approvalRequestId: uuid("a5") }],
      future: [],
      past: [],
    },
    { priceList: CORP, current: [], future: [], past: [] },
  ],
  pending: [],
};

async function open(codes = CASHIER, routes = {}, table = "CASH: current") {
  mockApi({
    "GET /auth/me": me(codes),
    [`GET /billing/services/${CONS.id}`]: { body: { service: CONS } },
    [`GET /billing/services/${CONS.id}/tariffs`]: { body: TARIFFS },
    ...routes,
  });
  const app = renderApp({ path: `/billing/services/${CONS.id}` });
  await screen.findByRole("table", { name: table });
  return app;
}

describe("ServicePage", () => {
  it("shows current, scheduled and history on each list, with the last day each price applies", async () => {
    await open();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("ZQ-CONS - Zqcons consultation");
    const current = screen.getByRole("table", { name: "CASH: current" });
    const generic = within(current).getByRole("row", { name: /Standard \(any doctor\)/ });
    expect(generic.textContent).toContain(`${RUPEE}500.00`);
    expect(generic.textContent).toContain("No end date");
    const own = within(current).getByRole("row", { name: /Zqdoc Sharma/ });
    expect(own.textContent).toContain("31 Dec 2026"); // ends 2027-01-01: the last day is the day before
    expect(within(screen.getByRole("table", { name: "CASH: scheduled" })).getByText("1 Jan 2027")).toBeTruthy();
    const history = screen.getByRole("table", { name: "CASH: history" });
    expect(within(history).getByText("Ended")).toBeTruthy();
    expect(within(history).getByText("Cancelled before it started")).toBeTruthy();
    expect(within(current).getByRole("columnheader", { name: "Doctor" })).toBeTruthy(); // doctor-specific prices are allowed
  });

  it("says what a list with no price today means, shows its history anyway, and marks whether a panel falls back to cash", async () => {
    await open();
    // The corporate panel: no fallback, and no price today though it has history.
    const corp = screen.getByRole("heading", { name: /ZQ-CORP/ }).closest(".mantine-Card-root");
    expect(within(corp).getByText("No price today: this panel does not fall back to cash, so billing will record a missing price.")).toBeTruthy();
    expect(within(corp).getByText("No cash fallback")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "ZQ-CORP: history" })).getByText("Ended")).toBeTruthy();
    // The TPA panel falls back.
    const tpa = screen.getByRole("heading", { name: /ZQ-TPA/ }).closest(".mantine-Card-root");
    expect(within(tpa).getByText("No price today: patients on this panel pay the cash price.")).toBeTruthy();
    expect(within(tpa).getByText("Falls back to cash")).toBeTruthy();
    // CASH has a price today, and no fallback badge.
    const cash = screen.getByRole("heading", { name: /^CASH/ }).closest(".mantine-Card-root");
    expect(within(cash).queryByText(/No price today|No cash price today/)).toBeNull();
    expect(within(cash).queryByText(/fall/i)).toBeNull();
  });

  it("CASH with no price today says so; the Doctor column is left out where no doctor is priced", async () => {
    const empty = { ...LAB_TARIFFS, lists: [{ priceList: CASH, current: [], future: [], past: LAB_TARIFFS.lists[0].current.map((r) => ({ ...r, validTo: "2026-12-01", state: "ENDED" })) }] };
    await open(CASHIER, { [`GET /billing/services/${CONS.id}/tariffs`]: { body: empty } }, "CASH: history");
    expect(screen.getByText("No cash price today.")).toBeTruthy();
    const history = screen.getByRole("table", { name: "CASH: history" });
    expect(within(history).queryByRole("columnheader", { name: "Doctor" })).toBeNull();
    expect(within(history).queryByText("Standard (any doctor)")).toBeNull();
  });

  it("a service without doctor pricing shows the Doctor column only when a row names a doctor", async () => {
    await open(CASHIER, { [`GET /billing/services/${CONS.id}/tariffs`]: { body: LAB_TARIFFS } });
    expect(within(screen.getByRole("table", { name: "CASH: current" })).queryByRole("columnheader", { name: "Doctor" })).toBeNull();
  });

  it("each approval link says which price it is for", async () => {
    await open();
    const current = screen.getByRole("table", { name: "CASH: current" });
    const links = within(current).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["View approval", "View approval"]);
    expect(links.map((a) => a.getAttribute("aria-label"))).toEqual([
      `View approval: CASH ${RUPEE}500.00 from 1 Jan 2026`,
      `View approval: CASH ${RUPEE}800.00 from 1 Jan 2026, Zqdoc Sharma (E-0077)`,
    ]);
    expect(within(current).getByRole("link", { name: `View approval: CASH ${RUPEE}500.00 from 1 Jan 2026` }).getAttribute("href")).toBe(`/approvals/${uuid("a2")}`);
    // A row with no request (an opening price before approvals) shows a dash.
    expect(within(screen.getByRole("table", { name: "CASH: history" })).getAllByRole("link")).toHaveLength(1);
  });

  it("lists the changes waiting for approval, each linked to its request", async () => {
    await open();
    const waiting = screen.getByRole("table", { name: "Waiting for approval" });
    const row = within(waiting).getByRole("row", { name: /ZQ-CORP/ });
    expect(row.textContent).toContain(`Set a price: ${RUPEE}600.00`);
    expect(row.textContent).toContain("1 Apr 2027");
    const link = within(row).getByRole("link", { name: `Open the request: ZQ-CORP Set a price ${RUPEE}600.00 from 1 Apr 2027` });
    expect(link.textContent).toBe("Open the request");
    expect(link.getAttribute("href")).toBe(`/approvals/${uuid("a9")}`);
    expect(within(row).queryByText("Cannot be approved: date passed")).toBeNull();
  });

  it("a waiting change whose date has passed stays listed, marked as the inbox marks it", async () => {
    await open();
    const row = within(screen.getByRole("table", { name: "Waiting for approval" })).getByRole("row", { name: /ZQ-TPA/ });
    expect(row.textContent).toContain("End the price");
    expect(row.textContent).toContain("10 Dec 2026");
    expect(within(row).getByText("Cannot be approved: date passed")).toBeTruthy();
    expect(within(row).getByRole("link", { name: "Open the request: ZQ-TPA End the price from 10 Dec 2026" }).getAttribute("href")).toBe(`/approvals/${uuid("a8")}`);
  });

  it("a cashier gets no actions", async () => {
    await open();
    expect(screen.queryByRole("link", { name: "Propose a change" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit service" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Propose a change on/ })).toBeNull();
  });

  it("a billing executive may propose a change (for the service, or on one list), edit or deactivate it", async () => {
    await open(EXECUTIVE);
    expect(screen.getByRole("link", { name: "Propose a change" }).getAttribute("href")).toBe(`/billing/changes/new?serviceId=${CONS.id}`);
    expect(screen.getByRole("link", { name: "Propose a change on ZQ-CORP" }).getAttribute("href")).toBe(`/billing/changes/new?serviceId=${CONS.id}&priceListId=${CORP.id}`);
    expect(screen.getByRole("link", { name: "Edit service" }).getAttribute("href")).toBe(`/billing/catalogue/changes/new?serviceId=${CONS.id}&op=SERVICE_UPDATE`);
    expect(screen.getByRole("link", { name: "Deactivate" }).getAttribute("href")).toBe(`/billing/catalogue/changes/new?serviceId=${CONS.id}&op=SERVICE_DEACTIVATE`);
  });

  it("a deactivated service offers no changes", async () => {
    await open(EXECUTIVE, { [`GET /billing/services/${CONS.id}`]: { body: { service: { ...CONS, active: false } } } });
    expect(screen.getByText("Deactivated")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Propose a change" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit service" })).toBeNull();
  });

  it("an address that is not a service says so", async () => {
    mockApi({ "GET /auth/me": me(CASHIER) });
    renderApp({ path: "/billing/services/not-an-id" });
    expect(await screen.findByText("There is no service at this address.")).toBeTruthy();
  });
});
