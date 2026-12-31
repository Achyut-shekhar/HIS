// @vitest-environment jsdom
// Renewals, Expired registrations (slice 31, renewals builder): the fake API answers ONLY the header's exact paths (anything else is a 404 the test sees) and
// every answer is parsed with the shared answer schemas.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { alertAnswer, alertsAnswer, expiredCountAnswer, renewalsAnswer } from "@his/shared/contracts/hr-lifecycle";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { visibleNav } from "../../../app/navigation.js";

const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;
const staff = (n, name, over = {}) => ({ id: uuid(`5b${n}`), fullName: name, employeeNo: `EMP-${9100 + n}`, designation: "Staff Nurse", department: "Nursing", ...over });
const ASHA = staff(1, "Zq Asha Bisht");
const MEERA = staff(2, "Zq Meera Rawat", { designation: "Medical Officer", department: "Medicine" });

const row = (over = {}) => ({ kind: "REGISTRATION", subjectId: uuid("a1"), staff: ASHA, label: "Nursing", validUntil: "2027-01-10", daysLeft: 19, threshold: "D30", alertId: uuid("b1"), ...over });
const alert = (over = {}) => ({
  id: uuid("b2"),
  kind: "REGISTRATION",
  subjectId: uuid("a2"),
  staff: MEERA,
  label: "Medical",
  threshold: "EXPIRED",
  validUntil: "2026-12-10",
  raisedOn: "2026-12-11",
  resolvedOn: null,
  needsAcknowledgement: true,
  acknowledgement: null,
  youCan: { acknowledge: true },
  ...over,
});

const RENEWALS = "POST /hr/renewals/search";
const ALERTS = "POST /hr/renewals/alerts/search";
const COUNT = "GET /hr/renewals/expired-count";
const ack = (id) => `POST /hr/renewals/alerts/${id}/acknowledge`;
const ok = (schema, body) => ({ body: schema.parse(body) });

describe("Renewals", () => {
  it("lists what expires with days left, the alert, a link to each person and the open alerts", async () => {
    const api = mockApi({
      "GET /auth/me": me(["hr.renewal.read", "hr.staff.read"]),
      [RENEWALS]: ok(renewalsAnswer, {
        rows: [row(), row({ kind: "CERTIFICATE", subjectId: uuid("a3"), staff: MEERA, label: "Basic life support", validUntil: "2026-12-20", daysLeft: -2, threshold: "EXPIRED", alertId: null })],
        nextCursor: null,
      }),
      [ALERTS]: ok(alertsAnswer, { alerts: [alert()], nextCursor: null, waiting: 1 }),
    });
    renderApp({ path: "/workforce/renewals" });
    const table = await screen.findByRole("table", { name: "Expiring and expired" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Professional registration: Nursing");
    expect(rows[0].textContent).toContain("Expires in 19 days");
    expect(rows[0].textContent).toContain("30 days left");
    expect(rows[1].textContent).toContain("Training certificate: Basic life support");
    expect(rows[1].textContent).toContain("Expired 2 days ago");
    expect(within(rows[0]).getByRole("link", { name: "Zq Asha Bisht" }).getAttribute("href")).toBe(`/admin/staff/${ASHA.id}`);
    const alerts = await screen.findByRole("table", { name: "Open alerts" });
    expect(alerts.textContent).toContain("Waiting for acknowledgement");
    expect(screen.getByText(/1 expired registration report is waiting/)).toBeTruthy();
    expect(api.to("POST", "/hr/renewals/search")[0].body).toEqual({ state: "ALL", withinDays: 90 });
    // No personal data in any address.
    expect(api.calls.every((c) => !/Zq|EMP-/.test(c.path))).toBe(true);
  });

  it("sends the filters in the body and shows the empty state; no link without hr.staff.read", async () => {
    const api = mockApi({
      "GET /auth/me": me(["hr.renewal.read"]),
      [RENEWALS]: [ok(renewalsAnswer, { rows: [row()], nextCursor: null }), ok(renewalsAnswer, { rows: [], nextCursor: null })],
      [ALERTS]: ok(alertsAnswer, { alerts: [], nextCursor: null, waiting: 0 }),
    });
    const user = userEvent.setup();
    renderApp({ path: "/workforce/renewals" });
    expect(await screen.findByText("Zq Asha Bisht")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Zq Asha Bisht" })).toBeNull();
    await user.selectOptions(screen.getByLabelText("State"), "EXPIRED");
    await screen.findByText(/Nothing expires within 90 days/);
    expect(api.to("POST", "/hr/renewals/search").at(-1).body).toEqual({ state: "EXPIRED", withinDays: 90 });
    expect(screen.getByText("No open alerts.")).toBeTruthy();
  });

  it("adds the department and designation filters to the body when the lists can be read (TE-A7)", async () => {
    const dept = { id: uuid("d1"), code: "NUR", name: "Nursing" };
    const desig = { id: uuid("d2"), code: "SN", name: "Staff nurse", active: true };
    const api = mockApi({
      "GET /auth/me": me(["hr.renewal.read", "hr.staff.read"]),
      "GET /hr/departments": { body: { data: [dept] } },
      "GET /hr/designations": { body: { data: [desig] } },
      [RENEWALS]: ok(renewalsAnswer, { rows: [], nextCursor: null }),
      [ALERTS]: ok(alertsAnswer, { alerts: [], nextCursor: null, waiting: 0 }),
    });
    const user = userEvent.setup();
    renderApp({ path: "/workforce/renewals" });
    await user.selectOptions(await screen.findByLabelText("Department"), dept.id);
    await user.selectOptions(await screen.findByLabelText("Designation"), desig.id);
    await waitFor(() => expect(api.to("POST", "/hr/renewals/search").at(-1).body).toEqual({ state: "ALL", withinDays: 90, departmentId: dept.id, designationId: desig.id }));
  });

  it("shows the two filters from the training lookups to a login with hr.renewal.read and hr.training.read only, and sends the chosen ids", async () => {
    const dept = { id: uuid("d1"), name: "Nursing" };
    const desig = { id: uuid("d2"), name: "Staff nurse" };
    const api = mockApi({
      "GET /auth/me": me(["hr.renewal.read", "hr.training.read"]),
      "GET /hr/training/lookups": { body: { designations: [desig], departments: [dept] } },
      [RENEWALS]: ok(renewalsAnswer, { rows: [], nextCursor: null }),
      [ALERTS]: ok(alertsAnswer, { alerts: [], nextCursor: null, waiting: 0 }),
    });
    const user = userEvent.setup();
    renderApp({ path: "/workforce/renewals" });
    await user.selectOptions(await screen.findByLabelText("Department"), dept.id);
    await user.selectOptions(await screen.findByLabelText("Designation"), desig.id);
    await waitFor(() => expect(api.to("POST", "/hr/renewals/search").at(-1).body).toEqual({ state: "ALL", withinDays: 90, departmentId: dept.id, designationId: desig.id }));
    expect(api.calls.map((c) => c.path)).not.toContain("/hr/departments");
    expect(api.calls.map((c) => c.path)).not.toContain("/hr/designations");
  });

  it("shows a filter only when its list is not empty (a head of department gets no designations)", async () => {
    mockApi({
      "GET /auth/me": me(["hr.renewal.read", "hr.training.read"]),
      "GET /hr/training/lookups": { body: { designations: [], departments: [{ id: uuid("d1"), name: "Nursing" }] } },
      [RENEWALS]: ok(renewalsAnswer, { rows: [], nextCursor: null }),
      [ALERTS]: ok(alertsAnswer, { alerts: [], nextCursor: null, waiting: 0 }),
    });
    renderApp({ path: "/workforce/renewals" });
    await screen.findByLabelText("Department");
    expect(screen.queryByLabelText("Designation")).toBeNull();
  });

  it("is closed without hr.renewal.read", async () => {
    mockApi({ "GET /auth/me": me(["hr.staff.read"]) });
    renderApp({ path: "/workforce/renewals" });
    await waitFor(() => expect(screen.queryByRole("table")).toBeNull());
    expect(screen.queryByRole("heading", { name: "Renewals" })).toBeNull();
  });
});

describe("Expired registrations", () => {
  it("acknowledges a report with a note of at least 10 characters", async () => {
    const waitingAlert = alert();
    const api = mockApi({
      "GET /auth/me": me(["hr.renewal.read", "hr.renewal.acknowledge"]),
      [COUNT]: ok(expiredCountAnswer, { waiting: 1 }),
      [ALERTS]: [
        ok(alertsAnswer, { alerts: [waitingAlert], nextCursor: null, waiting: 1 }),
        ok(alertsAnswer, { alerts: [], nextCursor: null, waiting: 0 }),
      ],
      [ack(waitingAlert.id)]: ok(alertAnswer, { alert: alert({ acknowledgement: { byName: "Zq Superintendent", at: "2026-12-22T05:00:00.000Z", note: "Letter sent to the doctor" } }) }),
    });
    const user = userEvent.setup();
    renderApp({ path: "/workforce/expired-registrations" });
    await user.click(await screen.findByRole("button", { name: "Acknowledge the expired registration of Zq Meera Rawat" }));
    const dialog = await screen.findByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: "Acknowledge" });
    await user.type(within(dialog).getByLabelText("Note"), "too short");
    expect(submit.hasAttribute("disabled")).toBe(true);
    await user.type(within(dialog).getByLabelText("Note"), " but now long");
    await user.click(submit);
    await screen.findByText(/Acknowledged: the expired Medical registration of Zq Meera Rawat/);
    expect(api.to("POST", ack(waitingAlert.id).slice(5))[0].body).toEqual({ note: "too short but now long" });
    expect(api.to("POST", "/hr/renewals/alerts/search")[0].body).toEqual({ kind: "REGISTRATION", threshold: "EXPIRED", acknowledgement: "WAITING", openOnly: false });
  });

  it("asks for resolved reports only in the Acknowledged and All views (TE-A3)", async () => {
    const api = mockApi({ "GET /auth/me": me(["hr.renewal.read"]), [ALERTS]: ok(alertsAnswer, { alerts: [], nextCursor: null, waiting: 0 }) });
    const user = userEvent.setup();
    renderApp({ path: "/workforce/expired-registrations" });
    await screen.findByText("No reports are waiting.");
    await user.selectOptions(screen.getByLabelText("Show"), "ACKNOWLEDGED");
    await waitFor(() => expect(api.to("POST", "/hr/renewals/alerts/search").some((c) => c.body.acknowledgement === "ACKNOWLEDGED" && c.body.openOnly === false)).toBe(true));
  });

  it("offers no Acknowledge where youCan says no, and shows who acknowledged", async () => {
    mockApi({
      "GET /auth/me": me(["hr.renewal.read"]),
      [ALERTS]: ok(alertsAnswer, {
        alerts: [alert({ youCan: { acknowledge: false } }), alert({ id: uuid("b3"), acknowledgement: { byName: "Zq Superintendent", at: "2026-12-22T05:00:00.000Z", note: "Letter sent to the doctor" }, youCan: { acknowledge: false } })],
        nextCursor: null,
        waiting: 1,
      }),
    });
    renderApp({ path: "/workforce/expired-registrations" });
    await screen.findByRole("table", { name: "Expired registrations" });
    expect(screen.queryByRole("button", { name: /Acknowledge/ })).toBeNull();
    expect(screen.getByText(/Zq Superintendent/)).toBeTruthy();
    expect(screen.getByText("Letter sent to the doctor")).toBeTruthy();
  });
});

describe("the menu", () => {
  it("shows Renewals to a reader and Expired registrations only to an acknowledger, with the waiting count", async () => {
    const places = (codes) => visibleNav((code) => codes.includes(code), []).flatMap((g) => g.items.map((p) => p.id));
    expect(places(["hr.renewal.read"])).toContain("renewals");
    expect(places(["hr.renewal.read"])).not.toContain("expiredRegistrations");
    expect(places(["hr.renewal.read", "hr.renewal.acknowledge"])).toContain("expiredRegistrations");
    mockApi({
      "GET /auth/me": me(["hr.renewal.read", "hr.renewal.acknowledge"]),
      [COUNT]: ok(expiredCountAnswer, { waiting: 3 }),
      [ALERTS]: ok(alertsAnswer, { alerts: [], nextCursor: null, waiting: 3 }),
    });
    renderApp({ path: "/workforce/renewals" });
    expect(await screen.findByRole("link", { name: "Expired registrations, 3 waiting" })).toBeTruthy();
  });
});
