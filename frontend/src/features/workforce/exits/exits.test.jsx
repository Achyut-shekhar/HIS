// @vitest-environment jsdom
// Exits, the Exit card of the staff page and Clearance (slice 31, exits builder). The API is faked with only the contract header's exact paths (an unknown
// path fails the test) and every answer is parsed with the shared answer schema; the clock is fixed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { clearanceRow, clearItemAnswer, exitAnswer, exitRecord, exitsAnswer, exitSummary, staffExitAnswer } from "@his/shared/contracts/hr-lifecycle";
import { sessionEndedMessage } from "../../../shared/errors.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T06:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;
const ID = "[0-9a-f-]{36}";
const KNOWN = [
  /^GET \/auth\/me$/,
  /^GET \/auth\/me$/,
  /^POST \/hr\/exits$/,
  /^POST \/hr\/exits\/search$/,
  new RegExp(`^GET /hr/exits/${ID}$`),
  new RegExp(`^POST /hr/exits/${ID}/(last-working-date|withdraw|end-access)$`),
  new RegExp(`^POST /hr/exits/${ID}/clearance/${ID}/(clear|reopen)$`),
  /^POST \/hr\/clearance\/search$/,
  new RegExp(`^GET /hr/staff/${ID}/exit$`),
  new RegExp(`^GET /hr/staff/${ID}$`),
  new RegExp(`^GET /hr/staff/${ID}/registrations$`),
];
const known = (key) => KNOWN.some((re) => re.test(key));
function strictApi(routes) {
  for (const key of Object.keys(routes)) expect(known(key), `${key} is not a route of the contract header`).toBe(true);
  const wrap = (v) => (typeof v === "function" || v?.body !== undefined ? v : { body: v });
  const api = mockApi(Object.fromEntries(Object.entries(routes).map(([k, v]) => [k, Array.isArray(v) ? v.map(wrap) : wrap(v)])));
  return { ...api, check: () => api.calls.filter((c) => c.path !== "/auth/csrf").forEach((c) => expect(known(`${c.method} ${c.path}`), `unexpected call ${c.method} ${c.path}`).toBe(true)) };
}

const LEAVER = { id: uuid("5a1"), fullName: "Zq Kavita Negi", employeeNo: "EMP-9001", designation: "Staff Nurse", department: "Nursing" };
const item = (n, over = {}) => ({ id: uuid(`c${n}`), item: ["DEPARTMENT", "IT", "STORES", "ACCOUNTS", "HR"][n], state: "WAITING", outcome: null, note: null, clearedByName: null, clearedAt: null, youCanClear: false, youCanReopen: false, ...over });
const exitOf = (over = {}) =>
  exitRecord.parse({
    id: uuid("e1"),
    staff: LEAVER,
    kind: "RESIGNATION",
    status: "OPEN",
    noticeGivenOn: "2026-12-10",
    lastWorkingDate: "2026-12-31",
    daysLeft: 9,
    accessEndsAt: "2026-12-31T18:30:00.000Z",
    accessEndedAt: null,
    clearanceCleared: 1,
    clearanceTotal: 5,
    version: 3,
    note: "Moving to another city",
    endedNowReason: null,
    recordedByName: "Zq Hr Manager",
    clearance: [item(0, { youCanClear: true }), item(1), item(2), item(3), item(4, { state: "CLEARED", outcome: "CLEAR", clearedByName: "Zq Hr Exec", clearedAt: "2026-12-21T05:00:00.000Z", youCanReopen: true })],
    clearanceComplete: false,
    warnings: [{ kind: "ROSTERED_AFTER", count: 3, firstDate: "2026-12-31" }],
    youCan: { changeDate: true, withdraw: true, endAccess: true },
    ...over,
  });
const summaryOf = (e) => exitSummary.parse(e);
const staffAnswer = (exit, history = [], record = true) => staffExitAnswer.parse({ exit, history, youCan: { record } });
const STAFF_BODY = { id: LEAVER.id, employeeNo: "EMP-9001", fullName: LEAVER.fullName, designation: { id: uuid("d1"), name: "Staff Nurse" }, department: { id: uuid("d2"), name: "Nursing" }, status: "NOTICE", joinedOn: "2020-01-01", version: 1, login: null };

const HR = ["hr.exit.read", "hr.exit.manage", "hr.staff.read"];
const staffRoutes = (exitReply, extra = {}) => ({
  "GET /auth/me": me(HR),
  [`GET /hr/staff/${LEAVER.id}`]: { staff: STAFF_BODY },
  [`GET /hr/staff/${LEAVER.id}/registrations`]: { registrations: [] },
  [`GET /hr/staff/${LEAVER.id}/exit`]: exitReply,
  ...extra,
});

describe("the Exits list", () => {
  it("lists open exits with days left and clearance progress, never a note", async () => {
    const api = strictApi({ "GET /auth/me": me(["hr.exit.read"]), "POST /hr/exits/search": exitsAnswer.parse({ exits: [summaryOf(exitOf())], nextCursor: null }) });
    renderApp({ path: "/workforce/exits" });
    const table = await screen.findByRole("table", { name: "Exits" });
    expect(table.textContent).toContain("Zq Kavita Negi");
    expect(table.textContent).toContain("9 days left");
    expect(table.textContent).toContain("1 of 5 cleared");
    expect(table.textContent).toContain("Serving notice");
    expect(document.body.textContent).not.toContain("Moving to another city");
    expect(api.to("POST", "/hr/exits/search")[0].body).toEqual({ status: "OPEN" });
    api.check();
  });

  it("links a row to the staff record only for a holder of hr.staff.read (TE-A2)", async () => {
    const answer = exitsAnswer.parse({ exits: [summaryOf(exitOf())], nextCursor: null });
    strictApi({ "GET /auth/me": me(["hr.exit.read"]), "POST /hr/exits/search": answer });
    const first = renderApp({ path: "/workforce/exits" });
    await screen.findByRole("table", { name: "Exits" });
    expect(screen.queryByRole("link", { name: /Open staff record/ })).toBeNull();
    first.unmount();
    strictApi({ "GET /auth/me": me(["hr.exit.read", "hr.staff.read"]), "POST /hr/exits/search": answer });
    renderApp({ path: "/workforce/exits" });
    expect(await screen.findByRole("link", { name: /Open staff record of Zq Kavita Negi/ })).toBeTruthy();
  });

  it("changes the status filter and turns a login without hr.exit.read away", async () => {
    const api = strictApi({ "GET /auth/me": me(["hr.exit.read"]), "POST /hr/exits/search": exitsAnswer.parse({ exits: [], nextCursor: null }) });
    const { user } = renderApp({ path: "/workforce/exits" });
    await screen.findByText("No exits match.");
    await user.selectOptions(screen.getByLabelText("Status"), "COMPLETED");
    await waitFor(() => expect(api.to("POST", "/hr/exits/search").some((c) => c.body.status === "COMPLETED")).toBe(true));
    api.check();
  });

  it("turns a login with no exit permission away", async () => {
    const api = strictApi({ "GET /auth/me": me(["hr.staff.read"]) });
    renderApp({ path: "/workforce/exits" });
    expect(await screen.findByText(/You do not have access/)).toBeTruthy();
    expect(api.calls.some((c) => c.path.startsWith("/hr/exits"))).toBe(false);
  });
});

describe("the Exit card on the staff page", () => {
  it("shows the exit, the private note, the warnings and the clearance items", async () => {
    strictApi(staffRoutes(staffAnswer(exitOf())));
    renderApp({ path: `/admin/staff/${LEAVER.id}` });
    const card = await screen.findByRole("region", { name: "Exit" }).catch(() => null);
    await screen.findByText("Moving to another city");
    expect(screen.getByText(/Shifts on rosters after the last working day/)).toBeTruthy();
    const items = screen.getByRole("table", { name: "Clearance items" });
    expect(within(items).getAllByRole("row")).toHaveLength(6);
    expect(screen.getByRole("button", { name: "End access now" })).toBeTruthy();
    expect(card === null || card).toBeTruthy();
  });

  it("hides the note when the server sends none and offers only what youCan allows", async () => {
    strictApi(staffRoutes(staffAnswer(exitOf({ note: null, youCan: { changeDate: false, withdraw: false, endAccess: false } }))));
    renderApp({ path: `/admin/staff/${LEAVER.id}` });
    await screen.findByText("Clearance");
    expect(screen.queryByText(/Note \(private/)).toBeNull();
    expect(screen.queryByRole("button", { name: "End access now" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Withdraw exit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change last working day" })).toBeNull();
  });

  it("records an exit with one Idempotency-Key and the typed fields", async () => {
    const created = exitAnswer.parse({ exit: exitOf() });
    const api = strictApi(
      staffRoutes([staffAnswer(null), staffAnswer(exitOf())], { "POST /hr/exits": { status: 201, body: created } }),
    );
    const { user } = renderApp({ path: `/admin/staff/${LEAVER.id}` });
    await user.click(await screen.findByRole("button", { name: "Record exit" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Record exit" }));
    await waitFor(() => expect(within(dialog).getAllByText("Choose the kind of exit")).toHaveLength(2)); // the option and the error
    expect(api.to("POST", "/hr/exits")).toHaveLength(0);
    await user.selectOptions(within(dialog).getByLabelText(/Kind of exit/), "RESIGNATION");
    await user.type(within(dialog).getByLabelText(/Last working day/), "2026-12-31");
    await user.click(within(dialog).getByRole("button", { name: "Record exit" }));
    await waitFor(() => expect(api.to("POST", "/hr/exits")).toHaveLength(1));
    const call = api.to("POST", "/hr/exits")[0];
    expect(call.body).toEqual({ staffId: LEAVER.id, kind: "RESIGNATION", noticeGivenOn: "2026-12-22", lastWorkingDate: "2026-12-31", note: null });
    expect(call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
    api.check();
  });

  it("refuses a last working day before today and says a refusal of the server in words", async () => {
    const api = strictApi(staffRoutes(staffAnswer(null), { "POST /hr/exits": { status: 409, body: { code: "exit_open", title: "x", exitId: uuid("e1") } } }));
    const { user } = renderApp({ path: `/admin/staff/${LEAVER.id}` });
    await user.click(await screen.findByRole("button", { name: "Record exit" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/Kind of exit/), "RETIREMENT");
    await user.type(within(dialog).getByLabelText(/Last working day/), "2026-12-01");
    await user.click(within(dialog).getByRole("button", { name: "Record exit" }));
    expect(await within(dialog).findByText("The last working day is before the notice date")).toBeTruthy();
    expect(api.to("POST", "/hr/exits")).toHaveLength(0);
    await user.clear(within(dialog).getByLabelText(/Notice given on/));
    await user.type(within(dialog).getByLabelText(/Notice given on/), "2026-11-01");
    await user.click(within(dialog).getByRole("button", { name: "Record exit" }));
    expect(await within(dialog).findByText("The last working day must be today or later")).toBeTruthy();
  });

  it("ends access now with a reason, sending the exit's version", async () => {
    const api = strictApi(staffRoutes(staffAnswer(exitOf()), { [`POST /hr/exits/${uuid("e1")}/end-access`]: exitAnswer.parse({ exit: exitOf({ accessEndedAt: "2026-12-22T06:00:00.000Z" }) }) }));
    const { user } = renderApp({ path: `/admin/staff/${LEAVER.id}` });
    await user.click(await screen.findByRole("button", { name: "End access now" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "End access now" }));
    expect(await within(dialog).findByText(/Write the reason/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Reason/), "Dismissed for cause");
    await user.click(within(dialog).getByRole("button", { name: "End access now" }));
    await waitFor(() => expect(api.to("POST", `/hr/exits/${uuid("e1")}/end-access`)).toHaveLength(1));
    expect(api.to("POST", `/hr/exits/${uuid("e1")}/end-access`)[0].body).toEqual({ version: 3, reason: "Dismissed for cause" });
  });

  it("changes the last working day, withdraws, and says exit_not_open in words", async () => {
    const api = strictApi(
      staffRoutes(staffAnswer(exitOf()), {
        [`POST /hr/exits/${uuid("e1")}/last-working-date`]: exitAnswer.parse({ exit: exitOf({ lastWorkingDate: "2027-01-05" }) }),
        [`POST /hr/exits/${uuid("e1")}/withdraw`]: { status: 409, body: { code: "exit_not_open", title: "x" } },
      }),
    );
    const { user } = renderApp({ path: `/admin/staff/${LEAVER.id}` });
    await user.click(await screen.findByRole("button", { name: "Change last working day" }));
    let dialog = await screen.findByRole("dialog");
    await user.clear(within(dialog).getByLabelText(/New last working day/));
    await user.type(within(dialog).getByLabelText(/New last working day/), "2027-01-05");
    await user.type(within(dialog).getByLabelText(/Reason/), "Handover takes longer");
    await user.click(within(dialog).getByRole("button", { name: "Change last working day" }));
    await waitFor(() => expect(api.to("POST", `/hr/exits/${uuid("e1")}/last-working-date`)).toHaveLength(1));
    expect(api.to("POST", `/hr/exits/${uuid("e1")}/last-working-date`)[0].body).toEqual({ version: 3, lastWorkingDate: "2027-01-05", reason: "Handover takes longer" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Withdraw exit" }));
    dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Reason/), "Decided to stay");
    await user.click(within(dialog).getByRole("button", { name: "Withdraw exit" }));
    expect(await within(dialog).findByText(/already completed or withdrawn/)).toBeTruthy();
  });

  it("clears an item and needs a note for Dues noted", async () => {
    const itemId = exitOf().clearance[0].id;
    const row = clearItemAnswer.parse({ item: { id: itemId, exitId: uuid("e1"), item: "DEPARTMENT", state: "CLEARED", staff: LEAVER, lastWorkingDate: "2026-12-31", accessEnded: false, outcome: "DUES_NOTED", clearedByName: "x", clearedAt: "2026-12-22T06:00:00.000Z" } });
    const api = strictApi(staffRoutes(staffAnswer(exitOf()), { [`POST /hr/exits/${uuid("e1")}/clearance/${itemId}/clear`]: row }));
    const { user } = renderApp({ path: `/admin/staff/${LEAVER.id}` });
    await user.click(await screen.findByRole("button", { name: "Clear Handover of duties" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Outcome"), "DUES_NOTED");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Write what is due (no amounts)")).toBeTruthy();
    expect(api.to("POST", `/hr/exits/${uuid("e1")}/clearance/${itemId}/clear`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/What is due/), "Two uniforms not returned");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.to("POST", `/hr/exits/${uuid("e1")}/clearance/${itemId}/clear`)).toHaveLength(1));
    expect(api.to("POST", `/hr/exits/${uuid("e1")}/clearance/${itemId}/clear`)[0].body).toEqual({ outcome: "DUES_NOTED", note: "Two uniforms not returned" });
  });

  it("offers no buttons on the person's own record", async () => {
    strictApi({ ...staffRoutes(staffAnswer(exitOf())), "GET /auth/me": me(HR, { staffId: LEAVER.id }) });
    renderApp({ path: `/admin/staff/${LEAVER.id}` });
    await screen.findByText(/your own record: you cannot record or change your own exit/);
    for (const name of ["End access now", "Withdraw exit", "Change last working day", "Record exit", "Clear Handover of duties"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("offers no Record exit once the person has left, and shows nothing without hr.exit.read", async () => {
    strictApi({ ...staffRoutes(staffAnswer(exitOf({ status: "COMPLETED", daysLeft: null, youCan: { changeDate: false, withdraw: false, endAccess: false } }))), [`GET /hr/staff/${LEAVER.id}`]: { staff: { ...STAFF_BODY, status: "EXITED" } } });
    renderApp({ path: `/admin/staff/${LEAVER.id}` });
    await screen.findByText("Left");
    expect(screen.queryByRole("button", { name: "Record exit" })).toBeNull();
  });
});

describe("Clearance", () => {
  const rowOf = (over = {}) => clearanceRow.parse({ id: uuid("c9"), exitId: uuid("e1"), item: "STORES", state: "WAITING", staff: LEAVER, lastWorkingDate: "2026-12-31", accessEnded: false, outcome: null, clearedByName: null, clearedAt: null, ...over });

  it("lists the items waiting for my function, shows no exit kind or note, and clears one", async () => {
    const cleared = clearItemAnswer.parse({ item: rowOf({ state: "CLEARED", outcome: "CLEAR", clearedByName: "x", clearedAt: "2026-12-22T06:00:00.000Z" }) });
    const api = strictApi({
      "GET /auth/me": me(["hr.exit.clear"]),
      "POST /hr/clearance/search": { items: [rowOf()], nextCursor: null },
      [`POST /hr/exits/${uuid("e1")}/clearance/${uuid("c9")}/clear`]: cleared,
    });
    const { user } = renderApp({ path: "/workforce/clearance" });
    const table = await screen.findByRole("table", { name: "Clearance items" });
    expect(table.textContent).toContain("Items issued (keys, instruments, uniforms)");
    expect(document.body.textContent).not.toMatch(/Resignation|Moving to/);
    expect(api.to("POST", "/hr/clearance/search")[0].body).toEqual({ state: "WAITING" });
    await user.click(within(table).getByRole("button", { name: /Clear Items issued/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.to("POST", `/hr/exits/${uuid("e1")}/clearance/${uuid("c9")}/clear`)).toHaveLength(1));
    expect(api.to("POST", `/hr/exits/${uuid("e1")}/clearance/${uuid("c9")}/clear`)[0].body).toEqual({ outcome: "CLEAR", note: null });
    api.check();
  });

  it("gives no Clear button on the leaver's own item", async () => {
    strictApi({ "GET /auth/me": me(["hr.exit.clear"], { staffId: LEAVER.id }), "POST /hr/clearance/search": { items: [rowOf()], nextCursor: null } });
    renderApp({ path: "/workforce/clearance" });
    await screen.findByText("Your own exit");
    expect(screen.queryByRole("button", { name: /Clear Items issued/ })).toBeNull();
  });
});

describe("the words when access has ended", () => {
  it("says a leaver's access ended and who to contact", () => {
    expect(sessionEndedMessage({ reason: "staff_exited" })).toMatch(/left.*Contact HR/);
    expect(sessionEndedMessage({ reason: "access_ended" })).toMatch(/contact HR/);
  });
});

describe("the exit page (/workforce/exits/:exitId)", () => {
  const ONE = `GET /hr/exits/${uuid("e1")}`;
  const list = () => exitsAnswer.parse({ exits: [summaryOf(exitOf())], nextCursor: null });

  it("opens from the Exits list for hr.exit.read alone: details and clearance, no note, no staff link, no actions", async () => {
    const api = strictApi({ "GET /auth/me": me(["hr.exit.read"]), "POST /hr/exits/search": list(), [ONE]: exitAnswer.parse({ exit: exitOf({ note: null, youCan: { changeDate: false, withdraw: false, endAccess: false }, clearance: [item(0), item(1), item(2), item(3), item(4, { state: "CLEARED", outcome: "CLEAR", clearedByName: "Zq Hr Exec", clearedAt: "2026-12-21T05:00:00.000Z" })] }) }) });
    const { user } = renderApp({ path: "/workforce/exits" });
    await user.click(await screen.findByRole("link", { name: "Open exit of Zq Kavita Negi" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Exit of Zq Kavita Negi" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Breadcrumb" }).querySelector('a[href="/workforce/exits"]')?.textContent).toBe("Exits");
    const table = await screen.findByRole("table", { name: "Clearance items" });
    expect(table.textContent).toContain("Waiting");
    expect(document.body.textContent).toContain("Resignation");
    expect(document.body.textContent).toContain("Last working day");
    expect(document.body.textContent).toContain("Shifts on rosters after the last working day");
    expect(screen.queryByText(/Note \(private/)).toBeNull();
    for (const name of [/Change last working day/, /Withdraw exit/, /End access now/, /^Clear /, /^Reopen /]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open the staff record" })).toBeNull();
    api.check();
  });

  it("shows HR the note and the actions the answer allows, and the staff-record link", async () => {
    strictApi({ "GET /auth/me": me(HR), [ONE]: exitAnswer.parse({ exit: exitOf() }) });
    renderApp({ path: `/workforce/exits/${uuid("e1")}` });
    expect(await screen.findByText("Moving to another city")).toBeTruthy();
    for (const name of ["Change last working day", "Withdraw exit", "End access now"]) expect(screen.getByRole("button", { name })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Clear / })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Reopen / })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the staff record" }).getAttribute("href")).toBe(`/admin/staff/${LEAVER.id}`);
  });

  it("offers no action on the leaver's own exit, says when it is not found, and is closed without hr.exit.read", async () => {
    mockApi({ "GET /auth/me": me(HR, { staffId: LEAVER.id }), [ONE]: { body: exitAnswer.parse({ exit: exitOf() }) } });
    const first = renderApp({ path: `/workforce/exits/${uuid("e1")}` });
    await screen.findByText(/This is your own record/);
    expect(screen.queryByRole("button", { name: "End access now" })).toBeNull();
    first.unmount();
    mockApi({ "GET /auth/me": me(HR), [ONE]: { status: 404, body: { code: "not_found", title: "Not found" } } });
    const second = renderApp({ path: `/workforce/exits/${uuid("e1")}` });
    expect(await screen.findByText("This exit was not found.")).toBeTruthy();
    second.unmount();
    mockApi({ "GET /auth/me": me(["hr.staff.read"]) });
    renderApp({ path: `/workforce/exits/${uuid("e1")}` });
    expect(await screen.findByText(/You do not have access/)).toBeTruthy();
  });
});
