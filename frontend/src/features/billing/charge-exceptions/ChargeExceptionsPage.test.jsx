// @vitest-environment jsdom
// Charge exceptions: the consultations that could not be priced, read only,
// for the billing roles (billing.charge.read).
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { formatUhid } from "@his/shared/uhid";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { BILLING_EXECUTIVE, CASHIER, DR_ONE, FRONT_OFFICE, UHID, uuid } from "../../opd/test-fixtures.js";

const ROWS = [
  {
    id: uuid("ce1"),
    createdAt: "2026-12-16T05:00:00.000Z",
    serviceDate: "2026-12-16",
    reason: "NOT_IN_LIST",
    patient: { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj" },
    visit: { id: uuid("f1"), visitNo: "1234567897" },
    service: { id: uuid("b3"), code: "ZQ-OPD-SPL", name: "Zq special consultation" },
    doctor: DR_ONE,
    priceList: { id: uuid("c1"), name: "Cash" },
  },
  {
    id: uuid("ce2"),
    createdAt: "2026-12-15T05:00:00.000Z",
    serviceDate: "2026-12-15",
    reason: "NOT_IN_LIST_OR_CASH",
    patient: { id: uuid(62), uhid: UHID, fullName: "Zxcvbn Mnbvc" },
    visit: { id: uuid("f2"), visitNo: "1234567898" },
    service: { id: uuid("b3"), code: "ZQ-OPD-SPL", name: "Zq special consultation" },
    doctor: null,
    priceList: { id: uuid("c3"), name: "Zqtpa panel" },
  },
];

describe("ChargeExceptionsPage", () => {
  it("lists each exception with why it could not be priced", async () => {
    mockApi({ "GET /auth/me": me(BILLING_EXECUTIVE), "GET /billing/charge-exceptions": { body: { exceptions: ROWS } } });
    renderApp({ path: "/billing/charge-exceptions" });
    const table = await screen.findByRole("table", { name: "Charge exceptions" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0].textContent).toContain("16 Dec 2026");
    expect(rows[0].textContent).toContain(formatUhid(UHID));
    expect(rows[0].textContent).toContain("ZQ-OPD-SPL");
    expect(rows[0].textContent).toContain(DR_ONE.fullName);
    expect(rows[0].textContent).toContain("No price on the visit's price list");
    expect(rows[1].textContent).toContain("Zqtpa panel");
    expect(rows[1].textContent).toContain("No price on the panel's list, nor on the cash list it falls back to");
    expect(rows[1].textContent).toContain("-"); // no doctor-specific key
    expect(within(table).queryByRole("link")).toBeNull(); // billing executives do not open visits
  });

  it("nothing to show", async () => {
    mockApi({ "GET /auth/me": me(BILLING_EXECUTIVE), "GET /billing/charge-exceptions": { body: { exceptions: [] } } });
    renderApp({ path: "/billing/charge-exceptions" });
    expect(await screen.findByText("No charge exception waiting: every consultation so far had a price, or has been priced.")).toBeTruthy();
  });

  it("a billing executive has the link; front office and cashiers neither the link nor the screen", async () => {
    mockApi({ "GET /auth/me": me(BILLING_EXECUTIVE), "GET /billing/charge-exceptions": { body: { exceptions: [] } } });
    const { unmount } = renderApp({ path: "/" });
    const nav = within(await screen.findByRole("navigation", { name: "Main" }));
    expect(nav.getByRole("link", { name: "Charge exceptions" }).getAttribute("href")).toBe("/billing/charge-exceptions");
    unmount();

    for (const codes of [FRONT_OFFICE, CASHIER]) {
      const api = mockApi({ "GET /auth/me": me(codes) });
      const app = renderApp({ path: "/billing/charge-exceptions" });
      expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
      expect(within(screen.getByRole("navigation", { name: "Main" })).queryByRole("link", { name: "Charge exceptions" })).toBeNull();
      expect(api.to("GET", "/billing/charge-exceptions")).toHaveLength(0);
      app.unmount();
    }
  });
});

describe("ChargeExceptionsPage bed-days (M2)", () => {
  it("shows a bed-day as a bed-day with no visit link and no doctor", async () => {
    const bedDay = { ...ROWS[0], id: uuid("ce9"), kind: "BED_DAY", doctor: null, visit: { id: uuid("f9"), visitNo: "1234567899", admissionNo: "IP-2627-000001" }, reason: "NOT_IN_LIST" };
    mockApi({ "GET /auth/me": me([...BILLING_EXECUTIVE, "opd.visit.read"]), "GET /billing/charge-exceptions": { body: { exceptions: [bedDay] } } });
    renderApp({ path: "/billing/charge-exceptions" });
    const table = await screen.findByRole("table", { name: "Charge exceptions" });
    expect(table.textContent).toContain("Bed-day, admission IP-2627-000001");
    expect(within(table).queryByRole("link")).toBeNull();
  });

  it("a superseded bed-day is explained", async () => {
    const { priceExceptionRefusalText } = await import("../words.js");
    const { ApiError } = await import("../../../shared/api.js");
    expect(priceExceptionRefusalText(new ApiError({ code: "invalid_state", title: "t", status: "SUPERSEDED" }, 409))).toMatch(/A later census replaced this bed-day; nothing is charged for it/);
  });
});
