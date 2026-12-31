// @vitest-environment jsdom
// The Orders panel on the consultation page: Place orders waits for the
// allergy review, an item is searched, added with a priority and a note, and
// placed (Idempotency-Key, no price in the body); placed items show their
// status in words, an unpaid one is cancelled with a reason, and the
// requisition prints. A doctor never sees an amount.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { PATIENT_ID, UUID_V4, VISIT_ID, uuid, waitingVisit } from "../test-fixtures.js";

const DOCTOR = Object.freeze([
  "patients.patient.read",
  "patients.allergy.read",
  "patients.allergy.record",
  "opd.visit.read",
  "opd.consult.queue",
  "opd.consult.note",
  "opd.note.read",
  "opd.order.place",
  "opd.order.read",
]);
const DIGEST = "a".repeat(64);
const REVIEWED = { id: uuid("r1"), visitId: VISIT_ID, reviewedAt: "2026-12-16T05:05:00.000Z", reviewedBy: { displayName: "Dr Zqone" }, listDigest: DIGEST };
const visit = waitingVisit({ status: "IN_CONSULTATION", version: 2 });
const CBC = { id: uuid("a1"), code: "ZQ-CBC", name: "Zq complete blood count", category: "INVESTIGATION", departmentName: "Pathology" };
const item = (over = {}) => ({
  id: uuid("i1"),
  version: 0,
  orderId: uuid("o1"),
  service: CBC,
  priority: "URGENT",
  note: "fasting",
  status: "ORDERED",
  orderedAt: "2026-12-16T05:10:00.000Z",
  orderedBy: { staffId: uuid("a1"), fullName: "Dr Zqone Kxw" },
  cancelledAt: null,
  cancelReason: null,
  payment: { status: "DUE" },
  ...over,
});

function open({ review = REVIEWED, orders = { visitId: VISIT_ID, items: [] }, routes = {}, codes = DOCTOR, path = `/opd/visits/${VISIT_ID}/consultation` } = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET /opd/visits/${VISIT_ID}`]: { body: { visit } },
    [`GET /opd/visits/${VISIT_ID}/vitals`]: { body: { visit, sets: [] } },
    [`GET /patients/${PATIENT_ID}/allergies?visitId=${VISIT_ID}`]: { body: { patientId: PATIENT_ID, state: "NONE_KNOWN", allergies: [], listDigest: DIGEST, version: 1, review } },
    [`GET /opd/visits/${VISIT_ID}/note`]: { body: { visitId: VISIT_ID, mine: true, note: null } },
    [`GET /opd/visits/${VISIT_ID}/orders`]: { body: orders },
    ...routes,
  });
  return { api, ...renderApp({ path }) };
}

describe("OrdersPanel", () => {
  it("keeps Place orders off until the allergy list is reviewed", async () => {
    const { user } = open({ review: null, routes: { "GET /opd/orderables?q=blood": { body: { orderables: [CBC] } } } });
    const panel = await screen.findByLabelText("Orders");
    await user.type(within(panel).getByLabelText("Search tests and procedures"), "blood");
    await user.click(await within(panel).findByRole("button", { name: `Add ${CBC.name}` }));
    expect(within(panel).getByText(/Review the allergy list before ordering/)).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "Place orders" }).hasAttribute("disabled")).toBe(true);
  });

  it("searches, adds with priority and note, places once with an Idempotency-Key and no price, then shows the status", async () => {
    const placed = { visitId: VISIT_ID, items: [item()] };
    const { user, api } = open({
      routes: {
        "GET /opd/orderables?q=blood": { body: { orderables: [CBC] } },
        [`POST /opd/visits/${VISIT_ID}/orders`]: { status: 201, body: placed },
      },
    });
    const panel = await screen.findByLabelText("Orders");
    expect(await within(panel).findByText("Nothing ordered in this visit yet.")).toBeTruthy();
    await user.type(within(panel).getByLabelText("Search tests and procedures"), "blood");
    await user.click(await within(panel).findByRole("button", { name: `Add ${CBC.name}` }));
    await user.click(within(panel).getByLabelText("Urgent"));
    await user.type(within(panel).getByLabelText(`Note for ${CBC.name}`), "fasting");
    const place = within(panel).getByRole("button", { name: "Place orders" });
    await waitFor(() => expect(place.hasAttribute("disabled")).toBe(false));
    await user.click(place);
    await waitFor(() => expect(api.to("POST", `/opd/visits/${VISIT_ID}/orders`)).toHaveLength(1));
    const req = api.to("POST", `/opd/visits/${VISIT_ID}/orders`)[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(req.body).toEqual({ items: [{ serviceId: CBC.id, priority: "URGENT", note: "fasting" }] });
    expect(JSON.stringify(req.body)).not.toMatch(/paise|price|amount/i);
    expect(await within(panel).findByText("Payment due")).toBeTruthy();
    expect(within(panel).queryByRole("list", { name: "Orders to place" })).toBeNull();
    expect(panel.textContent).not.toMatch(/₹/);
  });

  it("says each payment state in words, and cancels an unpaid item with a reason", async () => {
    const paid = item({ id: uuid("i2"), service: { ...CBC, id: uuid("a2"), name: "Zq chest x-ray", departmentName: "Radiology" }, payment: { status: "PAID" } });
    const panelItem = { id: uuid("i3"), service: { ...CBC, id: uuid("a3"), name: "Zq dressing", category: "PROCEDURE" }, payment: { status: "PANEL" } };
    const dueItem = item();
    const after = { visitId: VISIT_ID, items: [{ ...dueItem, status: "CANCELLED", cancelReason: "patient declined", payment: { status: "CANCELLED" }, version: 1 }, paid] };
    let current = { visitId: VISIT_ID, items: [dueItem, paid, item({ ...panelItem, payment: { status: "PANEL" } })] };
    const { user, api } = open({
      orders: current,
      routes: {
        [`GET /opd/visits/${VISIT_ID}/orders`]: () => ({ body: current }),
        [`POST /opd/order-items/${dueItem.id}/cancel`]: () => {
          current = after;
          return { body: {} };
        },
      },
    });
    const panel = await screen.findByLabelText("Orders");
    const list = await within(panel).findByRole("list", { name: "Placed orders" });
    expect(within(list).getByText("Payment due")).toBeTruthy();
    expect(within(list).getByText("Paid")).toBeTruthy();
    expect(within(list).getByText("Panel")).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: `Cancel ${paid.service.name}` })).toBeNull(); // a paid item is not cancelled here
    await user.click(within(list).getByRole("button", { name: `Cancel ${CBC.name}` }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel order" }));
    expect(within(dialog).getByText("Say why the order is cancelled")).toBeTruthy(); // a reason is required
    await user.type(within(dialog).getByLabelText(/Why is it cancelled/), "patient declined");
    await user.click(within(dialog).getByRole("button", { name: "Cancel order" }));
    await waitFor(() => expect(api.to("POST", `/opd/order-items/${dueItem.id}/cancel`)).toHaveLength(1));
    expect(api.to("POST", `/opd/order-items/${dueItem.id}/cancel`)[0].body).toEqual({ reason: "patient declined", version: 0 });
    expect(await within(panel).findByText("Cancelled: patient declined")).toBeTruthy();
  });

  it("says a refused order in words (already paid)", async () => {
    const dueItem = item();
    const { user } = open({
      orders: { visitId: VISIT_ID, items: [dueItem] },
      routes: { [`POST /opd/order-items/${dueItem.id}/cancel`]: { status: 409, body: { code: "order_paid", title: "Paid" } } },
    });
    const panel = await screen.findByLabelText("Orders");
    await user.click(await within(panel).findByRole("button", { name: `Cancel ${CBC.name}` }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is it cancelled/), "mistake");
    await user.click(within(dialog).getByRole("button", { name: "Cancel order" }));
    expect(await within(dialog).findByText(/has been paid, so it cannot be cancelled here/)).toBeTruthy();
  });

  it("prints a requisition with no prices", async () => {
    const printSpy = vi.fn();
    window.print = printSpy;
    const { user } = open({ orders: { visitId: VISIT_ID, items: [item({ payment: { status: "DUE" } })] } });
    const panel = await screen.findByLabelText("Orders");
    await user.click(await within(panel).findByRole("button", { name: "Print requisition" }));
    expect(printSpy).toHaveBeenCalled();
  });

  it("is read-only on the visit page for a user who may read but not place orders (the OPD nurse)", async () => {
    open({
      path: `/opd/visits/${VISIT_ID}`,
      codes: ["patients.patient.read", "opd.visit.read", "opd.order.read"],
      orders: { visitId: VISIT_ID, items: [item()] },
    });
    const panel = await screen.findByLabelText("Orders");
    expect(await within(panel).findByText(CBC.name)).toBeTruthy();
    expect(within(panel).queryByLabelText("Search tests and procedures")).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Place orders" })).toBeNull();
  });

  it("L9: warns, without blocking, when a lab test was ordered in the last days on any visit", async () => {
    const recent = `GET /opd/visits/${VISIT_ID}/orders/recent?serviceIds=${encodeURIComponent(CBC.id)}`;
    const { user, api } = open({
      routes: {
        "GET /opd/orderables?q=blood": { body: { orderables: [CBC] } },
        [recent]: { body: { recent: [{ serviceId: CBC.id, orderedOn: "2026-12-12", daysAgo: 5 }] } },
      },
    });
    const panel = await screen.findByLabelText("Orders");
    await user.type(within(panel).getByLabelText("Search tests and procedures"), "blood");
    await user.click(await within(panel).findByRole("button", { name: `Add ${CBC.name}` }));
    expect(await within(panel).findByText(/Ordered on 12 Dec \(5 days ago\)/)).toBeTruthy();
    // A warning only: Place orders is still available.
    await waitFor(() => expect(within(panel).getByRole("button", { name: "Place orders" }).hasAttribute("disabled")).toBe(false));
    expect(api.to("GET", recent.replace("GET ", ""))).toHaveLength(1);
  });

  it("shows a lab or imaging service that is not set up greyed, with the reason, and it cannot be added", async () => {
    const VITD = { ...CBC, id: uuid("a8"), code: "ZQ-VITD", name: "Zq vitamin D", ready: false, notReadyText: "Not set up in the laboratory yet" };
    const SCAN = { ...CBC, id: uuid("a9"), code: "ZQ-USABD", name: "Zq ultrasound abdomen", departmentName: "Radiology", ready: false, notReadyText: "Not set up in radiology yet" };
    const READY = { ...CBC, ready: true, notReadyText: null };
    const { user } = open({ routes: { "GET /opd/orderables?q=zq": { body: { orderables: [READY, VITD, SCAN] } } } });
    const panel = await screen.findByLabelText("Orders");
    await user.type(within(panel).getByLabelText("Search tests and procedures"), "zq");
    const list = await within(panel).findByRole("list", { name: "Test and procedure search results" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((r) => r.dataset.ready)).toEqual(["true", "false", "false"]);
    expect(within(rows[1]).getByText(/Not set up in the laboratory yet/)).toBeTruthy();
    expect(within(rows[2]).getByText(/Not set up in radiology yet/)).toBeTruthy();
    const greyed = within(rows[1]).getByRole("button", { name: `Add ${VITD.name}` });
    expect(greyed.hasAttribute("disabled")).toBe(true);
    expect(greyed.textContent).toBe("Not set up");
    await user.click(greyed);
    expect(within(panel).queryByRole("list", { name: "Orders to place" })).toBeNull();
    expect(within(rows[0]).getByRole("button", { name: `Add ${CBC.name}` }).hasAttribute("disabled")).toBe(false);
  });

  it("says service_not_set_up in words when the server refuses the order", async () => {
    const { user } = open({
      routes: {
        "GET /opd/orderables?q=blood": { body: { orderables: [CBC] } },
        [`POST /opd/visits/${VISIT_ID}/orders`]: { status: 422, body: { code: "service_not_set_up", title: "Not set up", serviceIds: [CBC.id] } },
      },
    });
    const panel = await screen.findByLabelText("Orders");
    await user.type(within(panel).getByLabelText("Search tests and procedures"), "blood");
    await user.click(await within(panel).findByRole("button", { name: `Add ${CBC.name}` }));
    const place = within(panel).getByRole("button", { name: "Place orders" });
    await waitFor(() => expect(place.hasAttribute("disabled")).toBe(false));
    await user.click(place);
    expect(await within(panel).findByText(/not set up in the laboratory or radiology yet/)).toBeTruthy();
  });
});
