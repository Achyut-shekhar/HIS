// @vitest-environment jsdom
// Rosters (slice 30, Hospital HR 3): the list of weeks, Create, the grid with its target row and warnings, Add shifts, Copy last week, Publish with each
// shortfall acknowledged, Amend with a reason, and the read-only view. The API is faked at fetch() and answers ONLY the routes of the header of
// shared/src/contracts/workforce.js (any other call fails the test); every answer is built to be valid against the shared response schemas.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { addEntriesRequest, amendRosterRequest, copyRosterRequest, createRosterRequest, publishRosterRequest, removeEntriesRequest } from "@his/shared/contracts/workforce";
import { formatDay } from "../../../shared/when.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { candidates, entry, listBody, NEXT_WEEK, noStrangeCalls, NURSES, published, rostersPath, rosterBody, scopes, summary, uuid, WARD, WEEK } from "./roster-fixtures.js";

const KEEPER = ["hr.roster.read", "hr.roster.write"];
const READER = ["hr.roster.read"];
const key = (call) => call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"];
const ID = uuid(900);

async function openRoster({ codes = KEEPER, body = rosterBody(), routes = {}, grid = true } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), [`GET /hr/rosters/${ID}`]: { body }, ...routes });
  const utils = renderApp({ path: `/workforce/rosters/${ID}` });
  await screen.findByRole("heading", { name: "Roster: Ward X" });
  if (grid) await screen.findByRole("table", { name: "Roster grid" });
  else await screen.findByText("No shifts on this roster yet.");
  return { api, ...utils };
}

describe("Rosters list", () => {
  async function openList(rows, scopeRows) {
    const api = mockApi({ "GET /auth/me": me(KEEPER), "GET /hr/roster-scopes": { body: scopes(scopeRows) }, [`GET ${rostersPath()}`]: { body: listBody(rows) } });
    const utils = renderApp({ path: "/workforce/rosters" });
    await screen.findByRole("heading", { name: "Rosters" });
    await screen.findByRole("table", { name: "Weeks and their rosters" });
    return { api, ...utils };
  }

  it("lists this week and the weeks ahead, with each roster's status and what is below the target", async () => {
    const { api } = await openList([summary()]);
    const row = screen.getByRole("table").querySelector(`[data-week="${WEEK}"]`);
    expect(row.textContent).toContain("Draft");
    expect(row.textContent).toContain("1 not acknowledged");
    expect(within(row).getByRole("link", { name: /Open the roster/ }).getAttribute("href")).toBe(`/workforce/rosters/${ID}`);
    expect(screen.getByRole("table").querySelector(`[data-week="${NEXT_WEEK}"]`).textContent).toContain("No roster");
    expect(api.to("GET", rostersPath())).toHaveLength(1);
    noStrangeCalls(api, expect);
  });

  it("creates a roster for a week with none: the shared body, one key, and opens it", async () => {
    const created = rosterBody({ id: uuid(901), weekStart: NEXT_WEEK, entries: [], coverage: [], shortfalls: [], warnings: [], acknowledgements: [] });
    const api = mockApi({
      "GET /auth/me": me(KEEPER),
      "GET /hr/roster-scopes": { body: scopes() },
      [`GET ${rostersPath()}`]: { body: listBody([summary()]) },
      "POST /hr/rosters": { status: 201, body: created },
      [`GET /hr/rosters/${uuid(901)}`]: { body: created },
    });
    const { user, router } = renderApp({ path: "/workforce/rosters" });
    await screen.findByRole("table", { name: "Weeks and their rosters" });
    await user.click(await screen.findByRole("button", { name: `Create the roster for the week of ${formatDay(NEXT_WEEK)}` }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/workforce/rosters/${uuid(901)}`));
    expect(createRosterRequest.parse(api.to("POST", "/hr/rosters")[0].body)).toEqual({ unitId: WARD.id, weekStart: NEXT_WEEK });
    expect(key(api.to("POST", "/hr/rosters")[0])).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("sends the shared create body with one key and opens the roster that already exists", async () => {
    const api = mockApi({
      "GET /auth/me": me(KEEPER),
      "GET /hr/roster-scopes": { body: scopes() },
      [`GET ${rostersPath()}`]: { body: listBody([]) },
      "POST /hr/rosters": { status: 409, body: { code: "roster_exists", title: "Exists", rosterId: ID } },
      [`GET /hr/rosters/${ID}`]: { body: rosterBody() },
    });
    const { user, router } = renderApp({ path: "/workforce/rosters" });
    await screen.findByRole("table", { name: "Weeks and their rosters" });
    const buttons = await screen.findAllByRole("button", { name: /Create the roster for the week of/ });
    await user.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(api.to("POST", "/hr/rosters")).toHaveLength(1));
    const [call] = api.to("POST", "/hr/rosters");
    expect(createRosterRequest.parse(call.body)).toEqual({ unitId: WARD.id, weekStart: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/workforce/rosters/${ID}`));
    noStrangeCalls(api, expect);
  });

  it("offers no Create to someone who does not keep the scope", async () => {
    mockApi({ "GET /auth/me": me(READER), "GET /hr/roster-scopes": { body: scopes([{ ...WARD, activeBeds: 12, canWrite: false, canSetNorms: false }]) }, [`GET ${rostersPath()}`]: { body: listBody([]) } });
    renderApp({ path: "/workforce/rosters" });
    await screen.findByRole("table", { name: "Weeks and their rosters" });
    expect(screen.queryByRole("button", { name: /Create the roster/ })).toBeNull();
  });

  it("is closed to a user without the read permission", async () => {
    mockApi({ "GET /auth/me": me(["hr.staff.read"]) });
    renderApp({ path: "/workforce/rosters" });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
  });
});

describe("A roster", () => {
  it("shows the grid with shift codes, the target row and the warnings, and no reason anywhere", async () => {
    const { api } = await openRoster();
    const grid = screen.getByRole("table", { name: "Roster grid" });
    const asha = grid.querySelector(`[data-staff="${NURSES[0].id}"]`);
    expect(asha.textContent).toContain("Asha Rawat");
    expect(asha.querySelector(`[data-date="${WEEK}"]`).textContent).toContain("M");
    expect(asha.textContent).toContain("N");
    const target = screen.getByRole("table", { name: "Staff against the target" });
    const cell = target.querySelector(`[data-shift="MORNING"] [data-date="${WEEK}"]`);
    expect(cell.textContent).toContain("2 of 3");
    expect(cell.textContent).toContain("Not acknowledged");
    expect(screen.getByLabelText("Warnings").textContent).toContain("Asha Rawat: Less than 8 hours between two shifts");
    expect(screen.getByText(/Two nurses on training that day/)).toBeTruthy();
    expect(screen.queryByText(/reason/i)).toBeNull();
    noStrangeCalls(api, expect);
  });

  it("is read-only for a reader: no buttons, and the published roster is still shown", async () => {
    await openRoster({ codes: READER, body: rosterBody({ status: "PUBLISHED", youCan: { write: false, publish: false, amend: false, mark: false } }) });
    for (const name of ["Add shifts", "Publish", "Amend", "Copy last week"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByRole("button", { name: /Take off/ })).toBeNull();
  });

  it("offers Publish on a draft and Amend (not Publish) on a published roster, by the server's flags", async () => {
    const first = await openRoster();
    expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Amend" })).toBeNull();
    first.unmount();
    await openRoster({ body: published() });
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.getByRole("button", { name: "Amend" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Take off/ })).toBeNull();
  });

  it("takes a shift off a draft with the roster's version", async () => {
    const after = rosterBody({ version: 4, entries: [entry(2, NURSES[1], WEEK, "MORNING")] });
    const { api, user } = await openRoster({ routes: { [`POST /hr/rosters/${ID}/entries/remove`]: { body: after } } });
    await user.click(screen.getByRole("button", { name: /Take off Morning on .* for Asha Rawat/ }));
    await waitFor(() => expect(api.to("POST", `/hr/rosters/${ID}/entries/remove`)).toHaveLength(1));
    expect(removeEntriesRequest.parse(api.to("POST", `/hr/rosters/${ID}/entries/remove`)[0].body)).toEqual({ version: 3, entryIds: [uuid(501)] });
  });

  it("adds shifts: the person from the candidates, the days ticked, one key", async () => {
    const after = rosterBody({ version: 4 });
    const { api, user } = await openRoster({ routes: { [`GET /hr/rosters/${ID}/candidates`]: { body: candidates() }, [`POST /hr/rosters/${ID}/entries`]: { status: 200, body: after } } });
    await user.click(screen.getByRole("button", { name: "Add shifts" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByRole("option", { name: /Chitra Bisht/ })).toBeTruthy());
    await user.click(within(dialog).getByRole("button", { name: "Add shifts" }));
    expect((await within(dialog).findAllByText("Choose the person")).length).toBeGreaterThan(1);
    expect(api.to("POST", `/hr/rosters/${ID}/entries`)).toHaveLength(0);
    await user.selectOptions(within(dialog).getByLabelText(/^Person/), NURSES[2].id);
    await user.selectOptions(within(dialog).getByLabelText(/^Shift/), "EVENING");
    await user.click(within(dialog).getAllByRole("checkbox")[0]);
    await user.click(within(dialog).getAllByRole("checkbox")[2]);
    await user.click(within(dialog).getByRole("button", { name: "Add shifts" }));
    await waitFor(() => expect(api.to("POST", `/hr/rosters/${ID}/entries`)).toHaveLength(1));
    const [call] = api.to("POST", `/hr/rosters/${ID}/entries`);
    const body = addEntriesRequest.parse(call.body);
    expect(body.version).toBe(3);
    expect(body.entries.map((e) => [e.staffId, e.shift])).toEqual([[NURSES[2].id, "EVENING"], [NURSES[2].id, "EVENING"]]);
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    noStrangeCalls(api, expect);
  });

  it("says in words that a person is double booked", async () => {
    const { user } = await openRoster({
      routes: {
        [`GET /hr/rosters/${ID}/candidates`]: { body: candidates() },
        [`POST /hr/rosters/${ID}/entries`]: { status: 409, body: { code: "double_booked", title: "x", entries: [{ index: 0, staffId: NURSES[2].id, date: WEEK, shift: "EVENING" }] } },
      },
    });
    await user.click(screen.getByRole("button", { name: "Add shifts" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByRole("option", { name: /Chitra Bisht/ })).toBeTruthy());
    await user.selectOptions(within(dialog).getByLabelText(/^Person/), NURSES[2].id);
    await user.click(within(dialog).getAllByRole("checkbox")[0]);
    await user.click(within(dialog).getByRole("button", { name: "Add shifts" }));
    expect(await within(dialog).findByText(/already has an overlapping shift/)).toBeTruthy();
  });

  it("copies last week into an empty draft and says how many were copied and left out", async () => {
    const empty = rosterBody({ entries: [], coverage: [], shortfalls: [], warnings: [], acknowledgements: [] });
    const filled = { ...rosterBody({ version: 4 }), copied: 5, skipped: 1 };
    const { api, user } = await openRoster({ grid: false, body: empty, routes: { [`POST /hr/rosters/${ID}/copy-from-previous`]: { body: filled } } });
    await user.click(screen.getByRole("button", { name: "Copy last week" }));
    await waitFor(() => expect(api.to("POST", `/hr/rosters/${ID}/copy-from-previous`)).toHaveLength(1));
    const [call] = api.to("POST", `/hr/rosters/${ID}/copy-from-previous`);
    expect(copyRosterRequest.parse(call.body)).toEqual({ version: 3 });
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/Copied 5 shifts from last week\. 1 was left out/)).toBeTruthy();
  });
});

describe("Publish", () => {
  it("asks for a note on each unacknowledged shortfall, refuses a short one, and sends them all with the version", async () => {
    const { api, user } = await openRoster({ routes: { [`POST /hr/rosters/${ID}/publish`]: { body: published() } } });
    await user.click(screen.getByRole("button", { name: "Publish" }));
    const dialog = await screen.findByRole("dialog");
    const note = within(dialog).getByLabelText(/Morning: 2 of 3/);
    expect(within(dialog).getAllByRole("textbox")).toHaveLength(1); // the acknowledged one is not asked again
    await user.type(note, "short");
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    expect(await within(dialog).findByText(/at least 10 characters/, { selector: ".mantine-InputWrapper-error" })).toBeTruthy();
    expect(api.to("POST", `/hr/rosters/${ID}/publish`)).toHaveLength(0);
    await user.type(note, " but a nurse is on call");
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(api.to("POST", `/hr/rosters/${ID}/publish`)).toHaveLength(1));
    const body = publishRosterRequest.parse(api.to("POST", `/hr/rosters/${ID}/publish`)[0].body);
    expect(body).toEqual({ version: 3, acknowledgements: [{ date: WEEK, shift: "MORNING", note: "short but a nurse is on call" }] });
    expect(await screen.findByText(/The roster is published/)).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("publishes at once when nothing is below the target", async () => {
    const body = rosterBody({ shortfalls: [], coverage: [], acknowledgements: [] });
    const { api, user } = await openRoster({ body, routes: { [`POST /hr/rosters/${ID}/publish`]: { body: published() } } });
    await user.click(screen.getByRole("button", { name: "Publish" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryAllByRole("textbox")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(api.to("POST", `/hr/rosters/${ID}/publish`)).toHaveLength(1));
    expect(api.to("POST", `/hr/rosters/${ID}/publish`)[0].body).toEqual({ version: 3, acknowledgements: [] });
  });

  it("says in words that the roster is no longer a draft", async () => {
    const { user } = await openRoster({ body: rosterBody({ shortfalls: [], coverage: [] }), routes: { [`POST /hr/rosters/${ID}/publish`]: { status: 409, body: { code: "roster_not_draft", title: "x" } } } });
    await user.click(screen.getByRole("button", { name: "Publish" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    expect(await within(dialog).findByText(/already published/)).toBeTruthy();
  });
});

describe("Amend", () => {
  it("needs a reason, asks for a note when the server names a new shortfall, then sends again with it", async () => {
    const shortfall = { date: WEEK, shift: "EVENING", required: 3, rostered: 1 };
    const routes = {
      [`GET /hr/rosters/${ID}/candidates`]: { body: candidates() },
      [`POST /hr/rosters/${ID}/amend`]: [{ status: 409, body: { code: "roster_shortfall", title: "x", shortfalls: [shortfall] } }, { body: published({ version: 5 }) }],
    };
    const { api, user } = await openRoster({ body: published(), routes });
    await user.click(screen.getByRole("button", { name: "Amend" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("checkbox", { name: /Asha Rawat, .*Morning/ }));
    await user.click(within(dialog).getByRole("button", { name: "Amend" }));
    expect(await within(dialog).findByText(/at least 10 characters/, { selector: ".mantine-InputWrapper-error" })).toBeTruthy();
    expect(api.to("POST", `/hr/rosters/${ID}/amend`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Why is the roster changed/), "Asha is unwell today");
    await user.click(within(dialog).getByRole("button", { name: "Amend" }));
    await waitFor(() => expect(api.to("POST", `/hr/rosters/${ID}/amend`)).toHaveLength(1));
    const first = amendRosterRequest.parse(api.to("POST", `/hr/rosters/${ID}/amend`)[0].body);
    expect(first).toMatchObject({ version: 3, reason: "Asha is unwell today", remove: [uuid(501)], add: [], acknowledgements: [] });
    expect(key(api.to("POST", `/hr/rosters/${ID}/amend`)[0])).toMatch(/^[0-9a-f-]{36}$/);
    const ack = await within(dialog).findByLabelText(/Afternoon and evening: 1 of 3/);
    await user.type(ack, "A float nurse comes in");
    await user.click(within(dialog).getByRole("button", { name: "Amend" }));
    await waitFor(() => expect(api.to("POST", `/hr/rosters/${ID}/amend`)).toHaveLength(2));
    const second = amendRosterRequest.parse(api.to("POST", `/hr/rosters/${ID}/amend`)[1].body);
    expect(second.acknowledgements).toEqual([{ date: WEEK, shift: "EVENING", note: "A float nurse comes in" }]);
    expect(await screen.findByText("The roster was amended.")).toBeTruthy();
    noStrangeCalls(api, expect);
  });
});
