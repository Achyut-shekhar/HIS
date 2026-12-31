// @vitest-environment jsdom
// Leave (/workforce/leave): the list, Record leave for someone, one leave with Cancel, and the Reviews for hr.leave and hr.shift_swap as the approvals page
// shows them. The API is faked with only the contract header's paths and validated answers; the clock is fixed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, renderApp } from "../../../test/render.jsx";
import { answers, entryRef, leaveOf, ME, OTHER, strictApi, swapOf, THIRD, uuid } from "./leave.fixtures.js";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T06:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

const HR = ["hr.leave.record", "hr.leave.approve"];

describe("the Leave list", () => {
  it("lists leave by status, shows no reason, and links each leave", async () => {
    const l = leaveOf({ id: uuid("1e1"), staff: OTHER, requestedByYou: false, reason: "Private matter" });
    const api = strictApi({ "GET /auth/me": me(HR), "POST /hr/leave/search": answers.leaves([l]) });
    renderApp({ path: "/workforce/leave" });
    const table = await screen.findByRole("table", { name: "Leave requests" });
    expect(table.textContent).toContain("Zq Kavita Negi");
    expect(table.textContent).toContain("30 Dec 2026 to 31 Dec 2026");
    expect(document.body.textContent).not.toContain("Private matter");
    expect(within(table).getByRole("link", { name: /Open leave of Zq Kavita Negi/ }).getAttribute("href")).toBe(`/workforce/leave/${uuid("1e1")}`);
    expect(api.to("POST", "/hr/leave/search")[0].body).toEqual({ status: "WAITING" });
    api.check();
  });

  it("changes the filter and pages with the cursor in the body", async () => {
    const api = strictApi({
      "GET /auth/me": me(HR),
      "POST /hr/leave/search": (call) => (call.body.cursor === "c2" ? answers.leaves([leaveOf({ id: uuid("1e3"), staff: THIRD })]) : answers.leaves([leaveOf({ id: uuid("1e1") })], "c2")),
    });
    const { user } = renderApp({ path: "/workforce/leave" });
    await screen.findByRole("table", { name: "Leave requests" });
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(screen.getAllByRole("link", { name: /Open leave of/ })).toHaveLength(2));
    await user.selectOptions(screen.getByLabelText("Status"), "APPROVED");
    await waitFor(() => expect(api.to("POST", "/hr/leave/search").some((c) => c.body.status === "APPROVED")).toBe(true));
    api.check();
  });

  it("offers Record leave for someone only to HR, and the guard turns away someone with neither permission", async () => {
    strictApi({ "GET /auth/me": me(["hr.leave.approve"]), "POST /hr/leave/search": answers.leaves([]) });
    renderApp({ path: "/workforce/leave" });
    await screen.findByText("No leave matches.");
    expect(screen.queryByRole("link", { name: "Record leave for someone" })).toBeNull();
  });

  it("turns a login with no leave permission away", async () => {
    const api = strictApi({ "GET /auth/me": me(["hr.staff.read"]) });
    renderApp({ path: "/workforce/leave" });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
    expect(api.calls.some((c) => c.path.startsWith("/hr/leave"))).toBe(false);
  });
});

describe("Record leave for someone", () => {
  it("finds the person, asks for the leave for them and sends their id with it", async () => {
    const created = leaveOf({ id: uuid("1e5"), staff: OTHER, requestedByYou: true });
    const api = strictApi({
      "GET /auth/me": me(HR),
      "GET /hr/staff?q=Kavita": { body: { data: [{ id: OTHER.id, employeeNo: OTHER.employeeNo, fullName: OTHER.fullName, status: "ACTIVE" }, { id: THIRD.id, employeeNo: "ZQ-EXIT", fullName: "Zq Exited Person", status: "EXITED" }], nextCursor: null } },
      "POST /hr/leave/cover-options": answers.coverOptions(OTHER, [answers.coverShift("1", "2026-12-30", "MORNING", [THIRD])]),
      "POST /hr/leave": answers.leaveRequested(created),
      [`GET /hr/leave/${uuid("1e5")}`]: answers.leave(created),
    });
    const { user } = renderApp({ path: "/workforce/leave/new" });
    await user.type(await screen.findByRole("textbox", { name: /Find the staff member/ }), "Kavita");
    const choose = await screen.findByRole("button", { name: "Choose Zq Kavita Negi" });
    expect(screen.queryByRole("button", { name: "Choose Zq Exited Person" })).toBeNull(); // WF-A7: an exited person is not offered
    await user.click(choose);
    const form = await screen.findByRole("form", { name: "Record leave" });
    await user.type(within(form).getByLabelText("First day"), "2026-12-30");
    await user.type(within(form).getByLabelText("Last day"), "2026-12-31");
    const cover = await within(form).findByRole("combobox", { name: /Cover for 30 Dec 2026/ });
    await user.selectOptions(cover, THIRD.id);
    await user.click(within(form).getByRole("button", { name: "Record leave" }));
    await screen.findByRole("heading", { name: "Zq Kavita Negi" });
    const [post] = api.to("POST", "/hr/leave");
    expect(post.body).toEqual({ staffId: OTHER.id, type: "CASUAL", from: "2026-12-30", to: "2026-12-31", reason: null, covers: [{ entryId: uuid("e1"), coverStaffId: THIRD.id }] });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(api.to("POST", "/hr/leave/cover-options")[0].body).toEqual({ staffId: OTHER.id, from: "2026-12-30", to: "2026-12-31" });
    api.check();
  });

  it("is closed to a login without hr.leave.record", async () => {
    strictApi({ "GET /auth/me": me(["hr.leave.approve"]) });
    renderApp({ path: "/workforce/leave/new" });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
  });
});

describe("one leave", () => {
  const approved = (over = {}) =>
    leaveOf({
      id: uuid("1e1"),
      staff: OTHER,
      status: "APPROVED",
      requestedByYou: false,
      reason: "Family function",
      shifts: [
        { ...entryRef("1", "2026-12-30", "MORNING"), cover: THIRD },
        { ...entryRef("2", "2026-12-31", "EVENING"), cover: null },
      ],
      uncoveredCount: 1,
      youCan: { cancel: true, decide: false },
      ...over,
    });

  it("shows the shifts with their covers and the reason the server sent, and cancels with a reason", async () => {
    const api = strictApi({
      "GET /auth/me": me(HR),
      [`GET /hr/leave/${uuid("1e1")}`]: answers.leave(approved()),
      [`POST /hr/leave/${uuid("1e1")}/cancel`]: answers.leave(approved({ status: "CANCELLED", youCan: { cancel: false, decide: false } })),
    });
    const { user } = renderApp({ path: `/workforce/leave/${uuid("1e1")}` });
    const table = await screen.findByRole("table", { name: "Shifts inside the leave" });
    expect(table.textContent).toContain("Zq Asha Bisht");
    expect(table.textContent).toContain("No cover");
    expect(screen.getByText("Family function")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel the leave" }));
    await screen.findByText("Cancel this leave?");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel the leave" }));
    expect(await screen.findByText("Write the reason (at least 5 characters)")).toBeTruthy();
    expect(api.to("POST", `/hr/leave/${uuid("1e1")}/cancel`)).toHaveLength(0);
    await user.type(screen.getByLabelText(/Why/), "Duty changed");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel the leave" }));
    await waitFor(() => expect(api.to("POST", `/hr/leave/${uuid("1e1")}/cancel`)).toHaveLength(1));
    expect(api.to("POST", `/hr/leave/${uuid("1e1")}/cancel`)[0].body).toEqual({ reason: "Duty changed" });
    api.check();
  });

  it("shows the link to the approval request only to the maker, a decider or HR (WF-A10)", async () => {
    const waiting = (over) => answers.leave(approved({ status: "WAITING", reason: null, youCan: { cancel: false, decide: false }, ...over }));
    strictApi({ "GET /auth/me": me(["hr.roster.write"]), [`GET /hr/leave/${uuid("1e1")}`]: waiting({ requestedByYou: false }) });
    renderApp({ path: `/workforce/leave/${uuid("1e1")}` });
    await screen.findByRole("table", { name: "Shifts inside the leave" });
    expect(screen.queryByRole("link", { name: "Open the request" })).toBeNull();
    strictApi({ "GET /auth/me": me(["hr.roster.write"]), [`GET /hr/leave/${uuid("1e1")}`]: waiting({ requestedByYou: true }) });
    renderApp({ path: `/workforce/leave/${uuid("1e1")}` });
    expect(await screen.findByRole("link", { name: "Open the request" })).toBeTruthy();
  });

  it("offers no cancel when the server says it cannot be cancelled, and shows no reason when none was sent", async () => {
    const api = strictApi({ "GET /auth/me": me(HR), [`GET /hr/leave/${uuid("1e1")}`]: answers.leave(approved({ reason: null, youCan: { cancel: false, decide: false } })) });
    renderApp({ path: "/workforce/leave/" + uuid("1e1") });
    await screen.findByRole("table", { name: "Shifts inside the leave" });
    expect(screen.queryByRole("button", { name: "Cancel the leave" })).toBeNull();
    expect(screen.queryByText(/Reason:/)).toBeNull();
    api.check();
  });

  it("says in words that a leave cannot be cancelled any more", async () => {
    const api = strictApi({
      "GET /auth/me": me(HR),
      [`GET /hr/leave/${uuid("1e1")}`]: answers.leave(approved()),
      [`POST /hr/leave/${uuid("1e1")}/cancel`]: { status: 409, body: { code: "leave_not_cancellable", title: "x" } },
    });
    const { user } = renderApp({ path: `/workforce/leave/${uuid("1e1")}` });
    await user.click(await screen.findByRole("button", { name: "Cancel the leave" }));
    await user.type(await screen.findByLabelText(/Why/), "Duty changed");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel the leave" }));
    expect(await screen.findByText("Only approved leave can be cancelled, and only before its first day.")).toBeTruthy();
    api.check();
  });
});

describe("the Reviews", () => {
  const request = (kind, title, detail, over = {}) => ({
    id: uuid("a1"),
    kind,
    title,
    summary: "x",
    status: "PENDING",
    requestedAt: "2026-12-22T04:00:00.000Z",
    requestedBy: { id: uuid("e1"), displayName: "Zq Maker" },
    decidedAt: null,
    decidedBy: null,
    decisionNote: null,
    mine: false,
    canDecide: true,
    blockedBy: null,
    payloadHash: "a".repeat(64),
    detail,
    ...over,
  });
  async function open(req, codes, marker) {
    const api = strictApi({ "GET /auth/me": me(codes), "GET /approvals/inbox": { body: { data: [], total: 0 } }, [`GET /approvals/${req.id}`]: { body: { request: req } } });
    renderApp({ path: `/approvals/${req.id}` });
    await screen.findByRole("heading", { name: req.title });
    await screen.findByText(marker);
    return api;
  }

  it("Leave: shows the person, dates, each shift with its cover, the reason and how many have no cover", async () => {
    const leave = leaveOf({
      staff: OTHER,
      requestedByYou: false,
      type: "SICK",
      reason: "Fever",
      shifts: [
        { ...entryRef("1", "2026-12-30", "MORNING"), cover: THIRD },
        { ...entryRef("2", "2026-12-31", "NIGHT"), cover: null },
        { ...entryRef("3", "2027-01-01", "NIGHT"), cover: null },
      ],
      uncoveredCount: 2,
    });
    await open(request("hr.leave", "Leave", answers.leaveDetail(leave)), ["hr.leave.approve"], "Shifts inside the leave");
    const body = document.body.textContent;
    expect(body).toContain("Zq Kavita Negi");
    expect(body).toContain("Sick");
    expect(body).toContain("30 Dec 2026 to 31 Dec 2026");
    expect(body).toContain("Fever");
    expect(body).toContain("Zq Asha Bisht");
    expect(body).toContain("2 shifts have no cover");
    expect(body).toContain("You confirm your password first");
    expect(screen.queryByText("This request can no longer be approved")).toBeNull();
  });

  it("Leave: says a cover is no longer free when the server marks it", async () => {
    const leave = leaveOf({ staff: OTHER, requestedByYou: false });
    await open(request("hr.leave", "Leave", answers.leaveDetail(leave, { cannotApprove: "cover_unavailable" }), { blockedBy: "cover_unavailable" }), ["hr.leave.approve"], "Shifts inside the leave");
    expect(await screen.findByText("This request can no longer be approved")).toBeTruthy();
    expect(document.body.textContent).toContain("A named cover is no longer free");
  });

  it("Leave: a decided request shows no decision text", async () => {
    const leave = leaveOf({ staff: OTHER, requestedByYou: false, status: "APPROVED" });
    await open(request("hr.leave", "Leave", answers.leaveDetail(leave), { status: "APPROVED", canDecide: false }), ["hr.leave.approve"], "Shifts inside the leave");
    expect(document.body.textContent).not.toContain("You confirm your password first");
  });

  it("Shift swap: shows who gives which shift and what comes back, and the unavailable warning", async () => {
    const s = swapOf({ status: "AGREED", proposer: OTHER, partner: ME, take: entryRef("9", "2026-12-29", "EVENING") });
    await open(request("hr.shift_swap", "Shift swap", answers.swapDetail(s, { cannotApprove: "swap_unavailable" }), { blockedBy: "swap_unavailable" }), ["hr.swap.approve"], /proposed this swap/);
    const body = document.body.textContent;
    expect(body).toContain("Zq Kavita Negi gives 28 Dec 2026");
    expect(body).toContain("Zq Meena Rawat gives 29 Dec 2026");
    expect(body).toContain("A shift or a person changed since the swap was agreed");
  });

  it("Shift swap: a take-over says nothing comes back", async () => {
    const s = swapOf({ status: "AGREED", take: null });
    await open(request("hr.shift_swap", "Shift swap", answers.swapDetail(s)), ["hr.swap.approve"], /proposed this swap/);
    expect(document.body.textContent).toContain("takes the shift and gives nothing back");
  });
});
