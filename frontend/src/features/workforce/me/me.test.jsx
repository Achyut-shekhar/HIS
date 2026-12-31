// @vitest-environment jsdom
// My shifts and leave (/workforce/me), as the real route, the API faked at fetch() with only the contract header's paths and validated answers. The clock is
// fixed (hospital date 2026-12-22) so no test depends on the day it runs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { json, me, renderApp } from "../../../test/render.jsx";
import { answers, entryRef, leaveOf, ME, ME_STAFF, myShift, OTHER, strictApi, swapOf, THIRD, uuid } from "../leave/leave.fixtures.js";

const NOW = "2026-12-22T06:00:00.000Z";
const SHIFTS_PATH = "/hr/me/shifts?from=2026-12-22&to=2027-01-18";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => vi.useRealTimers());

const baseRoutes = (over = {}) => ({
  "GET /auth/me": me([], { staffId: ME_STAFF }),
  [`GET ${SHIFTS_PATH}`]: answers.myShifts([]),
  "GET /hr/me/leave": answers.myLeave([]),
  "GET /hr/me/swaps": answers.mySwaps([]),
  ...over,
});

describe("My shifts and leave: access", () => {
  it("tells a login with no staff record so, and asks for nothing", async () => {
    const api = strictApi({ "GET /auth/me": me([], { staffId: null }) });
    renderApp({ path: "/workforce/me" });
    expect(await screen.findByText(/not linked to a staff record/)).toBeTruthy();
    expect(api.calls.some((c) => c.path.startsWith("/hr/me"))).toBe(false);
    api.check();
  });
  it("shows words, not a code, when the server refuses with no_staff_record", async () => {
    const api = strictApi(baseRoutes({ "GET /hr/me/leave": { status: 403, body: { code: "no_staff_record", title: "x" } } }));
    renderApp({ path: "/workforce/me" });
    expect(await screen.findByText(/not linked to an active staff record/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("no_staff_record");
    api.check();
  });
});

describe("My shifts", () => {
  it("lists the next 4 weeks and offers Propose a swap only where the server says so", async () => {
    const api = strictApi(
      baseRoutes({
        [`GET ${SHIFTS_PATH}`]: answers.myShifts([
          myShift("1", "2026-12-28", "MORNING"),
          myShift("2", "2026-12-29", "NIGHT", { youCan: { proposeSwap: false } }),
          myShift("3", "2026-12-30", "GENERAL", { status: "ON_LEAVE" , youCan: { proposeSwap: false } }),
        ]),
      }),
    );
    renderApp({ path: "/workforce/me" });
    const table = await screen.findByRole("table", { name: "My shifts, next 4 weeks" });
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(table.textContent).toContain("28 Dec 2026");
    expect(table.textContent).toContain("On leave");
    expect(within(table).getAllByRole("button", { name: /Propose a swap/ })).toHaveLength(1);
    api.check();
  });
  it("says when there is no shift", async () => {
    const api = strictApi(baseRoutes());
    renderApp({ path: "/workforce/me" });
    expect(await screen.findByText("You have no published shift in the next 4 weeks.")).toBeTruthy();
    api.check();
  });
});

describe("Request leave", () => {
  const covers = () =>
    answers.coverOptions(ME, [
      answers.coverShift("1", "2026-12-30", "MORNING", [OTHER, THIRD]),
      answers.coverShift("2", "2026-12-31", "NIGHT", [], { published: false }),
    ]);

  async function fillDates(user, from = "2026-12-30", to = "2026-12-31") {
    await user.click(await screen.findByRole("button", { name: "Request leave" }));
    const form = await screen.findByRole("form", { name: "Request leave" });
    await user.selectOptions(within(form).getByLabelText("Kind of leave"), "SICK");
    await user.type(within(form).getByLabelText("First day"), from);
    await user.type(within(form).getByLabelText("Last day"), to);
    return form;
  }

  it("lists my shifts inside the dates, sends the named cover and my own staff id never", async () => {
    const api = strictApi(
      baseRoutes({
        "POST /hr/me/leave/cover-options": covers(),
        "POST /hr/me/leave": answers.leaveRequested(leaveOf()),
      }),
    );
    const { user } = renderApp({ path: "/workforce/me" });
    const form = await fillDates(user);
    const table = await within(form).findByRole("table", { name: "Shifts in the leave dates" });
    expect(table.textContent).toContain("(draft roster)");
    expect(within(table).getByRole("combobox", { name: /Cover for 31 Dec 2026/ }).textContent).toContain("No one is free");
    await user.selectOptions(within(table).getByRole("combobox", { name: /Cover for 30 Dec 2026/ }), OTHER.id);
    expect(within(form).getByText(/1 shift has no cover/)).toBeTruthy();
    await user.type(within(form).getByLabelText(/Reason/), "Family function");
    await user.click(within(form).getByRole("button", { name: "Send leave request" }));
    expect(await screen.findByText(/Your leave request was sent/)).toBeTruthy();
    const [post] = api.to("POST", "/hr/me/leave");
    expect(post.body).toEqual({ type: "SICK", from: "2026-12-30", to: "2026-12-31", reason: "Family function", covers: [{ entryId: uuid("e1"), coverStaffId: OTHER.id }] });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(post.body)).not.toContain(ME_STAFF);
    expect(api.to("POST", "/hr/me/leave/cover-options")[0].body).toEqual({ from: "2026-12-30", to: "2026-12-31" });
    api.check();
  });

  it("refuses dates before the first allowed day without sending anything (casual from today, sick from 7 days back)", async () => {
    const api = strictApi(baseRoutes({ "POST /hr/me/leave/cover-options": covers() }));
    const { user } = renderApp({ path: "/workforce/me" });
    await user.click(await screen.findByRole("button", { name: "Request leave" }));
    const form = await screen.findByRole("form", { name: "Request leave" });
    await user.type(within(form).getByLabelText("First day"), "2026-12-21");
    await user.type(within(form).getByLabelText("Last day"), "2026-12-22");
    expect(await within(form).findByText(/Sick leave may start up to 7 days back; other leave starts today or later/)).toBeTruthy();
    expect(api.to("POST", "/hr/me/leave/cover-options")).toHaveLength(0);
    await user.selectOptions(within(form).getByLabelText("Kind of leave"), "SICK");
    expect(await within(form).findByRole("table", { name: "Shifts in the leave dates" })).toBeTruthy();
    expect(api.to("POST", "/hr/me/leave")).toHaveLength(0);
    api.check();
  });

  it("says a leave that overlaps in plain words", async () => {
    const api = strictApi(baseRoutes({ "POST /hr/me/leave/cover-options": answers.coverOptions(ME, []), "POST /hr/me/leave": { status: 409, body: { code: "leave_overlaps", title: "x", leaveId: uuid("1e9") } } }));
    const { user } = renderApp({ path: "/workforce/me" });
    const form = await fillDates(user);
    await user.click(within(form).getByRole("button", { name: "Send leave request" }));
    expect(await within(form).findByText("This person already has leave on some of these days.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("leave_overlaps");
    api.check();
  });

  it("shows a cover that is no longer free as plain words", async () => {
    const api = strictApi(baseRoutes({ "POST /hr/me/leave/cover-options": covers(), "POST /hr/me/leave": { status: 409, body: { code: "cover_unavailable", title: "x", shifts: [uuid("e1")] } } }));
    const { user } = renderApp({ path: "/workforce/me" });
    const form = await fillDates(user);
    await user.click(within(form).getByRole("button", { name: "Send leave request" }));
    expect(await within(form).findByText(/A named cover is no longer free/)).toBeTruthy();
    api.check();
  });
});

describe("My leave", () => {
  it("lists my leave with my reason and Withdraw while it waits; withdrawing goes through the approvals engine", async () => {
    const waiting = leaveOf({ id: uuid("1e1"), reason: "Family function", shifts: [{ ...entryRef("1", "2026-12-30", "MORNING"), cover: null }], uncoveredCount: 1 });
    const approved = leaveOf({ id: uuid("1e2"), status: "APPROVED", approvalRequestId: uuid("a9"), from: "2027-01-05", to: "2027-01-05" });
    const api = strictApi(baseRoutes({ "GET /hr/me/leave": answers.myLeave([waiting, approved]), [`POST /approvals/${uuid("a1")}/withdraw`]: { body: { request: {} } } }));
    const { user } = renderApp({ path: "/workforce/me" });
    const table = await screen.findByRole("table", { name: "My leave" });
    expect(table.textContent).toContain("Family function");
    expect(table.textContent).toContain("Waiting for approval");
    expect(within(table).getAllByRole("button", { name: /Withdraw/ })).toHaveLength(1);
    await user.click(within(table).getByRole("button", { name: /Withdraw leave/ }));
    await user.click(await screen.findByRole("button", { name: "Withdraw the request" }));
    await waitFor(() => expect(api.to("POST", `/approvals/${uuid("a1")}/withdraw`)).toHaveLength(1));
    expect(api.to("POST", `/approvals/${uuid("a1")}/withdraw`)[0].body).toEqual({});
    api.check();
  });
});

describe("Swaps", () => {
  it("shows the swaps waiting for me with Agree and Decline, and sends each", async () => {
    const forMe = swapOf({ id: uuid("5f1"), take: entryRef("9", "2026-12-29", "EVENING") });
    const api = strictApi(
      baseRoutes({
        "GET /hr/me/swaps": answers.mySwaps([forMe]),
        [`POST /hr/swaps/${uuid("5f1")}/agree`]: answers.swapAgreed({ ...forMe, status: "AGREED", youCan: { agree: false, decline: false, withdraw: true } }),
        [`POST /hr/swaps/${uuid("5f1")}/decline`]: answers.swap({ ...forMe, status: "DECLINED" }),
      }),
    );
    const { user } = renderApp({ path: "/workforce/me" });
    const table = await screen.findByRole("table", { name: "Swaps waiting for me" });
    expect(table.textContent).toContain("Zq Kavita Negi gives 28 Dec 2026");
    expect(table.textContent).toContain("Zq Meena Rawat gives 29 Dec 2026");
    await user.click(within(table).getByRole("button", { name: "Agree" }));
    await waitFor(() => expect(api.to("POST", `/hr/swaps/${uuid("5f1")}/agree`)).toHaveLength(1));
    await user.click(within(table).getByRole("button", { name: "Decline" }));
    await user.type(await screen.findByLabelText(/Note for the other person/), "Cannot do nights");
    await user.click(screen.getByRole("button", { name: "Decline the swap" }));
    await waitFor(() => expect(api.to("POST", `/hr/swaps/${uuid("5f1")}/decline`)).toHaveLength(1));
    expect(api.to("POST", `/hr/swaps/${uuid("5f1")}/decline`)[0].body).toEqual({ note: "Cannot do nights" });
    api.check();
  });

  it("offers no buttons when the server says I cannot answer, and Withdraw on my own proposal", async () => {
    const decided = swapOf({ id: uuid("5f2"), status: "APPROVED", youCan: { agree: false, decline: false, withdraw: false } });
    const mine = swapOf({ id: uuid("5f3"), proposer: ME, partner: OTHER, youCan: { agree: false, decline: false, withdraw: true } });
    const api = strictApi(baseRoutes({ "GET /hr/me/swaps": answers.mySwaps([decided, mine]), [`POST /hr/swaps/${uuid("5f3")}/withdraw`]: answers.swap({ ...mine, status: "WITHDRAWN" }) }));
    const { user } = renderApp({ path: "/workforce/me" });
    expect(await screen.findByText("No one is waiting for your answer.")).toBeTruthy();
    const table = await screen.findByRole("table", { name: "Swaps I proposed" });
    expect(screen.queryByRole("button", { name: "Agree" })).toBeNull();
    await user.click(within(table).getByRole("button", { name: /Withdraw the swap/ }));
    await waitFor(() => expect(api.to("POST", `/hr/swaps/${uuid("5f3")}/withdraw`)).toHaveLength(1));
    api.check();
  });

  it("keeps a swap I agreed to on my screen with Withdraw (the approval request is mine); the proposer sees it Agreed with no button (WF-A2)", async () => {
    const agreed = swapOf({ id: uuid("5f4"), status: "AGREED", approvalRequestId: uuid("a4"), youCan: { agree: false, decline: false, withdraw: true } });
    const theirs = swapOf({ id: uuid("5f5"), status: "AGREED", proposer: ME, partner: OTHER, approvalRequestId: uuid("a5"), youCan: { agree: false, decline: false, withdraw: false } });
    const api = strictApi(baseRoutes({ "GET /hr/me/swaps": answers.mySwaps([agreed, theirs]), [`POST /approvals/${uuid("a4")}/withdraw`]: { body: { request: {} } } }));
    const { user } = renderApp({ path: "/workforce/me" });
    const table = await screen.findByRole("table", { name: "Swaps I agreed to" });
    await user.click(within(table).getByRole("button", { name: /Withdraw my agreement/ }));
    await waitFor(() => expect(api.to("POST", `/approvals/${uuid("a4")}/withdraw`)).toHaveLength(1));
    const proposed = screen.getByRole("table", { name: "Swaps I proposed" });
    expect(proposed.textContent).toContain("Agreed");
    expect(within(proposed).queryByRole("button", { name: /Withdraw/ })).toBeNull();
    api.check();
  });

  it("proposes a swap for one of my shifts: the partner, then a shift in exchange", async () => {
    const mineShift = myShift("1", "2026-12-28", "MORNING");
    const partnerShift = entryRef("7", "2026-12-29", "EVENING");
    const api = strictApi(
      baseRoutes({
        [`GET ${SHIFTS_PATH}`]: answers.myShifts([mineShift]),
        "POST /hr/swaps/options": answers.swapOptions(entryRef("1", "2026-12-28", "MORNING"), [{ staff: OTHER, shifts: [partnerShift] }]),
        "POST /hr/swaps": answers.swapCreated(swapOf({ proposer: ME, partner: OTHER })),
      }),
    );
    const { user } = renderApp({ path: "/workforce/me" });
    await user.click(await screen.findByRole("button", { name: /Propose a swap for 28 Dec 2026/ }));
    const form = await screen.findByRole("form", { name: "Propose a swap" });
    await user.selectOptions(await within(form).findByLabelText("Swap with"), OTHER.id);
    await user.selectOptions(within(form).getByLabelText("In return"), partnerShift.entryId);
    await user.click(within(form).getByRole("button", { name: "Propose swap" }));
    expect(await screen.findByText(/The swap was proposed/)).toBeTruthy();
    const [post] = api.to("POST", "/hr/swaps");
    expect(post.body).toEqual({ entryId: mineShift.entryId, partnerStaffId: OTHER.id, partnerEntryId: partnerShift.entryId });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(api.to("POST", "/hr/swaps/options")[0].body).toEqual({ entryId: mineShift.entryId });
    api.check();
  });

  it("says why a swap cannot be proposed, from the server's reason", async () => {
    const mineShift = myShift("1", "2026-12-28", "MORNING");
    const api = strictApi(
      baseRoutes({
        [`GET ${SHIFTS_PATH}`]: answers.myShifts([mineShift]),
        "POST /hr/swaps/options": answers.swapOptions(entryRef("1", "2026-12-28", "MORNING"), [{ staff: OTHER, shifts: [] }]),
        "POST /hr/swaps": json(409, { code: "swap_unavailable", title: "x", reason: "ALREADY_STARTED" }),
      }),
    );
    const { user } = renderApp({ path: "/workforce/me" });
    await user.click(await screen.findByRole("button", { name: /Propose a swap for/ }));
    const form = await screen.findByRole("form", { name: "Propose a swap" });
    await user.selectOptions(await within(form).findByLabelText("Swap with"), OTHER.id);
    await user.click(within(form).getByRole("button", { name: "Propose swap" }));
    expect(await within(form).findByText("One of the shifts has already started")).toBeTruthy();
    expect(document.body.textContent).not.toContain("swap_unavailable");
    api.check();
  });
});

