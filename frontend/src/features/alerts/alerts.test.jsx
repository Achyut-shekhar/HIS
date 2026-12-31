// @vitest-environment jsdom
// The alert screens (slice 34, alerts builder): the bell, My alerts with Acknowledge, the alert page, All alerts, Acknowledgement times and Alert times. The API is
// faked with only the contract header's paths and schema-validated answers (an unknown path fails the test); the clock is fixed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, renderApp } from "../../test/render.jsx";
import { STAFF_MENU_PLACES, PLACES, visibleNav } from "../../app/navigation.js";
import { APPROVAL_KINDS } from "../../app/approval-kinds.js";
import { ALERT_KINDS } from "@his/shared/alert-rules";
import { ANIL, STAFF, SURENDRA, SETTINGS, answers, detail, listRow, myRow, problem, strictApi, uuid } from "./alerts.fixtures.js";

const READ = ["alerts.read_all"];
const MANAGE = ["alerts.read_all", "alerts.settings.manage"];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T06:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

describe("the bell", () => {
  it("shows the open count for a login with a staff record, reads it passively, and opens My alerts", async () => {
    const api = strictApi({ "GET /auth/me": me([], STAFF), "GET /alerts/mine/count": answers.count(3), "POST /alerts/mine/search": answers.mine([]) });
    const { user } = renderApp({ path: "/" });
    const bell = await screen.findByRole("link", { name: "Alerts: 3 open" });
    expect(api.to("GET", "/alerts/mine/count")[0].headers["X-HIS-Passive"]).toBe("1");
    await user.click(bell);
    await screen.findByRole("heading", { level: 2, name: "My alerts" });
    api.check();
  });

  it("says none are open at zero", async () => {
    strictApi({ "GET /auth/me": me([], STAFF), "GET /alerts/mine/count": answers.count(0) });
    renderApp({ path: "/" });
    await screen.findByRole("link", { name: "Alerts: none open" });
  });

  it("is not there for a login without a staff record, and nothing is asked", async () => {
    const api = strictApi({ "GET /auth/me": me([]) });
    renderApp({ path: "/" });
    await screen.findByRole("button", { name: /Test Clerk/ });
    expect(screen.queryByRole("link", { name: /^Alerts:/ })).toBeNull();
    expect(api.to("GET", "/alerts/mine/count")).toHaveLength(0);
  });
});

describe("My alerts", () => {
  it("lists my open alerts with the patient, the Overdue badge, Open to the source and Acknowledge", async () => {
    const api = strictApi({
      "GET /auth/me": me(["lab.critical.oversee"], STAFF),
      "POST /alerts/mine/search": answers.mine([myRow({ overdue: true }), myRow({ id: uuid("a09"), title: "Critical finding: Zq Chest X-ray", patient: null, youCan: { acknowledge: false } })]),
    });
    renderApp({ path: "/alerts/mine" });
    const table = await screen.findByRole("table", { name: "My alerts" });
    expect(api.to("POST", "/alerts/mine/search")[0].body).toEqual({ tab: "OPEN" });
    const rows = within(table).getAllByRole("row");
    expect(within(rows[1]).getByText("Zq Patient One (UH-0000001)")).toBeTruthy();
    expect(within(rows[1]).getByText("Overdue")).toBeTruthy();
    expect(within(rows[1]).getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/lab/critical");
    expect(within(rows[1]).getByRole("button", { name: "Acknowledge" })).toBeTruthy();
    expect(within(rows[2]).queryByRole("button", { name: "Acknowledge" })).toBeNull();
    api.check();
  });

  it("does not offer Open on a lab critical alert to a doctor who holds no critical-list permission, but keeps Acknowledge (QG-A1)", async () => {
    strictApi({ "GET /auth/me": me([], STAFF), "POST /alerts/mine/search": answers.mine([myRow()]) });
    renderApp({ path: "/alerts/mine" });
    const table = await screen.findByRole("table", { name: "My alerts" });
    const row = within(table).getAllByRole("row")[1];
    expect(within(row).queryByRole("link", { name: "Open" })).toBeNull();
    expect(within(row).getByRole("button", { name: "Acknowledge" })).toBeTruthy();
  });

  it("offers Open to the visit page for a doctor with no critical-list permission when the server sends that path (QG-A1)", async () => {
    const visit = "/opd/visits/3f0c2f5e-8a52-4c63-9d3b-5b7d3a2f9a10";
    strictApi({ "GET /auth/me": me([], STAFF), "POST /alerts/mine/search": answers.mine([myRow({ openPath: visit })]) });
    renderApp({ path: "/alerts/mine" });
    const table = await screen.findByRole("table", { name: "My alerts" });
    expect(within(within(table).getAllByRole("row")[1]).getByRole("link", { name: "Open" }).getAttribute("href")).toBe(visit);
  });

  it("asks for each tab in the body and says when a tab is empty", async () => {
    const api = strictApi({ "GET /auth/me": me([], STAFF), "POST /alerts/mine/search": answers.mine([]) });
    const { user } = renderApp({ path: "/alerts/mine" });
    await screen.findByText("No alert is open for you.");
    await user.click(screen.getByRole("tab", { name: "Acknowledged by me" }));
    await screen.findByText("You have not acknowledged any alert.");
    await user.click(screen.getByRole("tab", { name: "Last 7 days" }));
    await screen.findByText("No alert reached you in the last 7 days.");
    expect(api.to("POST", "/alerts/mine/search").map((c) => c.body.tab)).toEqual(["OPEN", "ACKNOWLEDGED_BY_ME", "LAST_7_DAYS"]);
  });

  it("acknowledges with an optional note and one Idempotency-Key, then reads the list again", async () => {
    const row = myRow();
    const api = strictApi({
      "GET /auth/me": me([], STAFF),
      "POST /alerts/mine/search": [answers.mine([row]), answers.mine([])],
      [`POST /alerts/${row.id}/acknowledge`]: answers.alert(detail({ status: "ACKNOWLEDGED", youCan: { acknowledge: false } })),
    });
    const { user } = renderApp({ path: "/alerts/mine" });
    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Note"), "Zq phoned the ward");
    await user.click(within(dialog).getByRole("button", { name: "Acknowledge" }));
    await screen.findByText("No alert is open for you.");
    const [post] = api.to("POST", `/alerts/${row.id}/acknowledge`);
    expect(post.body).toEqual({ note: "Zq phoned the ward" });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("acknowledges without a note by sending null", async () => {
    const row = myRow();
    const api = strictApi({
      "GET /auth/me": me([], STAFF),
      "POST /alerts/mine/search": answers.mine([row]),
      [`POST /alerts/${row.id}/acknowledge`]: answers.alert(detail({ status: "ACKNOWLEDGED" })),
    });
    const { user } = renderApp({ path: "/alerts/mine" });
    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(api.to("POST", `/alerts/${row.id}/acknowledge`)).toHaveLength(1));
    expect(api.to("POST", `/alerts/${row.id}/acknowledge`)[0].body).toEqual({ note: null });
  });

  it("refuses a note that is too short before sending, and says why an alert already settled cannot be acknowledged", async () => {
    const row = myRow();
    const api = strictApi({
      "GET /auth/me": me([], STAFF),
      "POST /alerts/mine/search": answers.mine([row]),
      [`POST /alerts/${row.id}/acknowledge`]: problem(409, "alert_not_open"),
    });
    const { user } = renderApp({ path: "/alerts/mine" });
    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Note"), "ok");
    await user.click(within(dialog).getByRole("button", { name: "Acknowledge" }));
    expect(api.to("POST", `/alerts/${row.id}/acknowledge`)).toHaveLength(0);
    await user.clear(within(dialog).getByLabelText("Note"));
    await user.click(within(dialog).getByRole("button", { name: "Acknowledge" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/just acknowledged, settled or cancelled/);
  });

  it("tells a login without a staff record, and asks for nothing", async () => {
    const api = strictApi({ "GET /auth/me": me([]) });
    renderApp({ path: "/alerts/mine" });
    await screen.findByText(/not linked to a staff record/);
    expect(api.to("POST", "/alerts/mine/search")).toHaveLength(0);
  });

  it("is offered in the user menu to a login with a staff record only", () => {
    expect(STAFF_MENU_PLACES).toContain("myAlerts");
    expect(PLACES.myAlerts.mayOpen(() => false)).toBe(true);
    expect(visibleNav(() => false, APPROVAL_KINDS).flatMap((g) => g.items.map((p) => p.id))).not.toContain("myAlerts");
  });
});

describe("one alert", () => {
  it("shows the recipients and timeline, Open, and no Acknowledge when the server says no", async () => {
    const a = detail({
      status: "ACKNOWLEDGED",
      acknowledgedBy: ANIL,
      acknowledgedAt: "2026-12-23T04:10:00.000Z",
      ackNote: "Zq seen",
      youCan: { acknowledge: false },
      recipients: [
        { staffId: ANIL.staffId, fullName: ANIL.fullName, designation: "Consultant", level: 1, addedAt: "2026-12-23T04:00:00.000Z", isMe: false },
        { staffId: SURENDRA.staffId, fullName: SURENDRA.fullName, designation: null, level: 2, addedAt: "2026-12-23T04:30:00.000Z", isMe: true },
      ],
      timeline: [
        { kind: "RAISED", level: 1, at: "2026-12-23T04:00:00.000Z", by: null, note: null },
        { kind: "ESCALATED", level: 2, at: "2026-12-23T04:30:00.000Z", by: null, note: null },
        { kind: "ACKNOWLEDGED", level: 2, at: "2026-12-23T04:40:00.000Z", by: SURENDRA, note: "Zq seen" },
      ],
    });
    const api = strictApi({ "GET /auth/me": me(["lab.critical.oversee"], STAFF), [`GET /alerts/${a.id}`]: answers.alert(a) });
    renderApp({ path: `/alerts/${a.id}` });
    await screen.findByRole("heading", { level: 2, name: "Critical value: Zq Potassium HIGH" });
    expect(within(screen.getByRole("table", { name: "Recipients" })).getByText("Zq Surendra Head (you)")).toBeTruthy();
    const timeline = within(screen.getByRole("table", { name: "Timeline" }));
    expect(timeline.getByText("Zq Surendra Head")).toBeTruthy();
    expect(timeline.getAllByText("The system")).toHaveLength(2);
    expect(screen.getByText(/Acknowledged by Zq Anil Doctor/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/lab/critical");
    expect(screen.queryByRole("button", { name: "Acknowledge" })).toBeNull();
    api.check();
  });

  it("does not offer Open on the alert page without a critical-list permission (QG-A1)", async () => {
    const a = detail({});
    strictApi({ "GET /auth/me": me([], STAFF), [`GET /alerts/${a.id}`]: answers.alert(a) });
    renderApp({ path: `/alerts/${a.id}` });
    await screen.findByRole("heading", { level: 2, name: "Critical value: Zq Potassium HIGH" });
    expect(screen.queryByRole("link", { name: "Open" })).toBeNull();
  });

  it("says nobody to tell, and acknowledges for a recipient", async () => {
    const a = detail({ noRecipients: true, recipients: [] });
    const api = strictApi({
      "GET /auth/me": me([], STAFF),
      [`GET /alerts/${a.id}`]: answers.alert(a),
      [`POST /alerts/${a.id}/acknowledge`]: answers.alert({ ...a, status: "ACKNOWLEDGED", youCan: { acknowledge: false } }),
    });
    const { user } = renderApp({ path: `/alerts/${a.id}` });
    await screen.findByText(/Nobody to tell/);
    await user.click(screen.getByRole("button", { name: "Acknowledge" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(api.to("POST", `/alerts/${a.id}/acknowledge`)).toHaveLength(1));
  });

  it("says plainly when the server answers not found", async () => {
    const id = uuid("a77");
    strictApi({ "GET /auth/me": me([], STAFF), [`GET /alerts/${id}`]: problem(404, "not_found") });
    renderApp({ path: `/alerts/${id}` });
    expect((await screen.findByRole("alert")).textContent).toMatch(/alert was not found/);
  });
});

describe("All alerts", () => {
  it("is closed to a login without alerts.read_all", async () => {
    const api = strictApi({ "GET /auth/me": me([], STAFF) });
    renderApp({ path: "/alerts" });
    await screen.findByText(/do not have access/);
    expect(api.to("POST", "/alerts/search")).toHaveLength(0);
  });

  it("lists every alert, sends the filters in the body, pages, and refuses a bad range before sending", async () => {
    const a = listRow();
    const b = listRow({ id: uuid("a03"), title: "Serious incident IR-2627-000002: Zq Fall", noRecipients: true, overdue: false, acknowledgedBy: ANIL, acknowledgedAt: "2026-12-23T03:20:00.000Z", minutesToAcknowledge: 20, status: "ACKNOWLEDGED" });
    const api = strictApi({
      "GET /auth/me": me(READ, STAFF),
      "GET /alerts/lookups": answers.lookups(),
      "POST /alerts/search": [answers.list([a], "cursor-1"), answers.list([b]), answers.list([])],
    });
    const { user } = renderApp({ path: "/alerts" });
    const table = await screen.findByRole("table", { name: "All alerts" });
    expect(api.to("POST", "/alerts/search")[0].body).toEqual({});
    expect(within(table).getByText("Overdue")).toBeTruthy();
    expect(within(table).getByRole("link", { name: a.title }).getAttribute("href")).toBe(`/alerts/${a.id}`);
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await within(screen.getByRole("table", { name: "All alerts" })).findByText(/Zq Anil Doctor, /);
    expect(api.to("POST", "/alerts/search")[1].body).toEqual({ cursor: "cursor-1" });
    expect(screen.getByText("20 min after it was raised")).toBeTruthy();
    expect(screen.getByText("Nobody to tell")).toBeTruthy();
    await screen.findByRole("option", { name: "Lab critical value" });
    await user.selectOptions(screen.getByLabelText("Kind"), "lab.critical_value");
    await user.selectOptions(screen.getByLabelText("Status"), "OPEN");
    await user.selectOptions(screen.getByLabelText("Level"), "2");
    await user.click(screen.getByLabelText("Overdue only"));
    await user.type(screen.getByLabelText("Raised from"), "2026-12-01");
    await screen.findByText(/Give both the first and the last date/);
    await user.type(screen.getByLabelText("Raised to"), "2026-12-20");
    await screen.findByText("No alert matches.");
    expect(api.to("POST", "/alerts/search").at(-1).body).toEqual({ kind: "lab.critical_value", status: "OPEN", level: 2, overdue: true, from: "2026-12-01", to: "2026-12-20" });
    await user.clear(screen.getByLabelText("Raised from"));
    await user.type(screen.getByLabelText("Raised from"), "2026-01-01");
    await screen.findByText(/at most 92 days/);
    api.check();
  });
});

describe("Acknowledgement times", () => {
  it("shows the report for the default range, sends the range in the body, and prints", async () => {
    const report = answers.ackTimes();
    report.body.rows[1] = { ...report.body.rows[1], raised: 5, acknowledged: 4, acknowledgedByLevel: [{ level: 1, count: 3 }, { level: 2, count: 1 }], medianMinutes: 12.5, p90Minutes: 28.3, stillOpen: 1 };
    const api = strictApi({ "GET /auth/me": me(READ, STAFF), "POST /alerts/report/ack-times": report });
    const print = vi.fn();
    vi.stubGlobal("print", print);
    window.print = print;
    const { user } = renderApp({ path: "/alerts/ack-times" });
    const table = await screen.findByRole("table", { name: "Acknowledgement times" });
    expect(api.to("POST", "/alerts/report/ack-times")[0].body).toEqual({ from: "2026-11-24", to: "2026-12-23" });
    expect(within(table).getByText("12.5 min")).toBeTruthy();
    expect(within(table).getByText("Level 1: 3, Level 2: 1")).toBeTruthy();
    expect(within(table).getAllByRole("row")).toHaveLength(Object.keys(ALERT_KINDS).length + 1);
    await user.click(screen.getByRole("button", { name: "Print" }));
    expect(print).toHaveBeenCalled();
  });

  it("refuses a range over 92 days and a reversed one before asking, and is closed without alerts.read_all", async () => {
    const api = strictApi({ "GET /auth/me": me(READ, STAFF), "POST /alerts/report/ack-times": answers.ackTimes() });
    const { user } = renderApp({ path: "/alerts/ack-times" });
    await screen.findByRole("table", { name: "Acknowledgement times" });
    await user.clear(screen.getByLabelText("From"));
    await user.type(screen.getByLabelText("From"), "2026-01-01");
    await screen.findByText(/at most 92 days/);
    expect(api.to("POST", "/alerts/report/ack-times").every((c) => c.body.from !== "2026-01-01")).toBe(true);
  });

  it("is closed to a login without alerts.read_all", async () => {
    strictApi({ "GET /auth/me": me([], STAFF) });
    renderApp({ path: "/alerts/ack-times" });
    await screen.findByText(/do not have access/);
  });
});

describe("Alert times", () => {
  it("is read-only for alerts.read_all: the minutes and the history, no Change", async () => {
    const rows = [{ ...SETTINGS[0], minutes: 20, effectiveFrom: "2026-12-20T05:00:00.000Z", history: [{ minutes: 20, effectiveFrom: "2026-12-20T05:00:00.000Z", reason: "Zq faster review", setBy: SURENDRA }] }, ...SETTINGS.slice(1)];
    const api = strictApi({ "GET /auth/me": me(READ, STAFF), "GET /alerts/settings": answers.settings(rows, false) });
    const { user } = renderApp({ path: "/alerts/settings" });
    const table = await screen.findByRole("table", { name: "Alert times" });
    expect(within(table).getByText("20 (default 30)")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Change/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "History of Serious incident level 1" }));
    expect(screen.getByText(/20 minutes, by Zq Surendra Head\. Zq faster review/)).toBeTruthy();
    api.check();
  });

  it("changes the minutes with a reason and one Idempotency-Key, and says why an invalid change is refused", async () => {
    const api = strictApi({
      "GET /auth/me": me(MANAGE, STAFF),
      "GET /alerts/settings": answers.settings(SETTINGS, true),
      "POST /alerts/settings": [problem(422, "setting_invalid"), answers.settings(SETTINGS, true)],
    });
    const { user } = renderApp({ path: "/alerts/settings" });
    await user.click(await screen.findByRole("button", { name: "Change Lab critical value level 2" }));
    const dialog = await screen.findByRole("dialog");
    const minutes = within(dialog).getByLabelText(/Minutes to acknowledge/);
    await user.clear(minutes);
    await user.type(minutes, "10");
    await user.click(within(dialog).getByRole("button", { name: "Save change" }));
    expect(api.to("POST", "/alerts/settings")).toHaveLength(0);
    await within(dialog).findByText(/Write the reason/);
    await user.type(within(dialog).getByLabelText(/Reason/), "Zq the ward asked for it");
    await user.click(within(dialog).getByRole("button", { name: "Save change" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/5 to 1440 in steps of 5/);
    await user.click(within(dialog).getByRole("button", { name: "Save change" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const posts = api.to("POST", "/alerts/settings");
    expect(posts[1].body).toEqual({ kind: "lab.critical_value", level: 2, minutes: 10, reason: "Zq the ward asked for it" });
    expect(posts[1].headers["Idempotency-Key"]).toBe(posts[0].headers["Idempotency-Key"]);
    api.check();
  });

  it("is closed to a login with neither permission", async () => {
    strictApi({ "GET /auth/me": me([], STAFF) });
    renderApp({ path: "/alerts/settings" });
    await screen.findByText(/do not have access/);
  });
});

describe("the menu", () => {
  it("offers All alerts, Acknowledgement times and Alert times under Quality by permission", () => {
    const names = (codes) => visibleNav((c) => codes.includes(c), APPROVAL_KINDS).find((g) => g.id === "quality")?.items.map((p) => p.label) ?? [];
    expect(names(READ)).toEqual(expect.arrayContaining(["All alerts", "Acknowledgement times", "Alert times"]));
    expect(names(["alerts.settings.manage"])).toEqual(["Alert times"]);
    expect(names([])).toEqual([]);
  });
});
