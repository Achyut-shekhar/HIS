// @vitest-environment jsdom
// Maintenance requests (slice 32, requests builder): Report a fault with its photo, My maintenance requests and the menu entry, the queue with its tabs and filters,
// the request page and each action, Sign off, My work, Critical maintenance and Priority limits. The API is faked with only the contract header's paths and
// schema-validated answers (an unknown path fails the test); the clock is fixed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, renderApp } from "../../../test/render.jsx";
import { STAFF_MENU_PLACES } from "../../../app/navigation.js";
import { PHOTO_MAX_BYTES } from "@his/shared/facilities-rules";
import { BME, ICU, LIFT, LIMITS, RAJESH, SUMAN, TECH, VENT, WARD, answers, detail, limitOf, strictApi, summary, uuid } from "./requests.fixtures.js";

const STAFF = { staffId: uuid("5a0") };
const READ = ["facilities.request.read"];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
const png = (name = "fault.png") => new File([new Uint8Array(PNG)], name, { type: "image/png" });
const created = uuid("c77");
const FILE_INPUT = { selector: "input" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T06:00:00.000Z"));
  URL.createObjectURL = vi.fn(() => "blob:fake-photo");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.useRealTimers());

describe("Report a fault", () => {
  it("raises a request with the session's staff, one Idempotency-Key, then adds the photo as a raw body with the CSRF header", async () => {
    const api = strictApi({
      "GET /auth/me": me([], STAFF),
      "GET /facilities/lookups": answers.lookups(),
      "POST /facilities/lookups/assets": answers.lookupAssets([LIFT]),
      "POST /facilities/requests": answers.request(detail({ id: created, number: "MR-2627-000077" }), 201),
      [`PUT /facilities/requests/${created}/photo`]: { status: 200, body: { mediaType: "image/png", byteSize: 12 } },
      [`GET /facilities/requests/${created}`]: answers.request(detail({ id: created, number: "MR-2627-000077" }, { cancel: true })),
    });
    const { user } = renderApp({ path: "/facilities/requests/new" });
    await screen.findByRole("heading", { level: 2, name: "Report a fault" });
    expect(screen.getAllByText(/Do not photograph patients\./).length).toBeGreaterThan(0);
    await screen.findByRole("option", { name: "Zq Ward A" });
    await user.selectOptions(screen.getByLabelText(/^Unit/), WARD.id);
    await screen.findByRole("option", { name: "FAC-00002 Zq Lift 2" });
    await user.selectOptions(screen.getByLabelText(/^Asset/), LIFT.id);
    await user.selectOptions(screen.getByLabelText(/^Kind of work/), "LIFT");
    await user.type(screen.getByLabelText(/^Exact place/), "Zq Lift lobby, ground floor");
    await user.type(screen.getByLabelText(/^What is wrong/), "Zq the lift door does not close");
    await user.selectOptions(screen.getByLabelText(/^Suggested priority/), "HIGH");
    await user.upload(screen.getByLabelText("Choose a photo", FILE_INPUT), png());
    await screen.findByRole("img", { name: "Preview of the photo" });
    await user.click(screen.getByRole("button", { name: "Raise request" }));
    await screen.findByRole("heading", { level: 2, name: "Request MR-2627-000077" });
    const [post] = api.to("POST", "/facilities/requests");
    expect(post.body).toEqual({ unitId: WARD.id, place: "Zq Lift lobby, ground floor", category: "LIFT", assetId: LIFT.id, description: "Zq the lift door does not close", priority: "HIGH" });
    expect(Object.keys(post.body)).not.toContain("staffId");
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    const [put] = api.to("PUT", `/facilities/requests/${created}/photo`);
    expect(put.body).toBeInstanceOf(File);
    expect(put.headers["X-CSRF-Token"]).toBe("csrf-test");
    expect(put.headers["Content-Type"]).toBe("image/png");
    expect(put.headers["Idempotency-Key"]).toBeUndefined();
    api.check();
  });

  it("makes the kind Biomedical equipment when a biomedical asset is chosen", async () => {
    const api = strictApi({
      "GET /auth/me": me([], STAFF),
      "GET /facilities/lookups": answers.lookups(),
      "POST /facilities/lookups/assets": answers.lookupAssets([VENT]),
      "POST /facilities/requests": answers.request(detail({ id: created, number: "MR-2627-000078", category: "BIOMEDICAL" }), 201),
      [`GET /facilities/requests/${created}`]: answers.request(detail({ id: created, number: "MR-2627-000078", category: "BIOMEDICAL" })),
    });
    const { user } = renderApp({ path: "/facilities/requests/new" });
    await screen.findByRole("option", { name: "Zq ICU" });
    await user.selectOptions(screen.getByLabelText(/^Unit/), ICU.id);
    await screen.findByRole("option", { name: "BME-00001 Zq Ventilator" });
    await user.selectOptions(screen.getByLabelText(/^Asset/), VENT.id);
    expect(screen.getByLabelText(/^Kind of work/).value).toBe("BIOMEDICAL");
    expect(screen.getByLabelText(/^Kind of work/).disabled).toBe(true);
    await user.type(screen.getByLabelText(/^Exact place/), "Zq Bed 3");
    await user.type(screen.getByLabelText(/^What is wrong/), "Zq alarm will not silence");
    await user.click(screen.getByRole("button", { name: "Raise request" }));
    await screen.findByRole("heading", { level: 2, name: "Request MR-2627-000078" });
    expect(api.to("POST", "/facilities/requests")[0].body.category).toBe("BIOMEDICAL");
    expect(api.to("PUT", `/facilities/requests/${created}/photo`)).toHaveLength(0);
  });

  it("refuses a form that is not filled in, with the shared words, and sends nothing", async () => {
    const api = strictApi({ "GET /auth/me": me([], STAFF), "GET /facilities/lookups": answers.lookups() });
    const { user } = renderApp({ path: "/facilities/requests/new" });
    await screen.findByRole("option", { name: "Zq Ward A" });
    await user.click(screen.getByRole("button", { name: "Raise request" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Choose the unit/);
    expect(api.to("POST", "/facilities/requests")).toHaveLength(0);
  });

  it("refuses a photo that is not an image or is over 2 MB before anything is sent", async () => {
    const api = strictApi({ "GET /auth/me": me([], STAFF), "GET /facilities/lookups": answers.lookups() });
    const { user } = renderApp({ path: "/facilities/requests/new" });
    const input = await screen.findByLabelText("Choose a photo", FILE_INPUT);
    await user.upload(input, new File(["<html>"], "x.png", { type: "image/png" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/not a JPEG, PNG or WebP/);
    expect(screen.queryByRole("img", { name: "Preview of the photo" })).toBeNull();
    const big = new File([new Uint8Array(PHOTO_MAX_BYTES + 1)], "big.png", { type: "image/png" });
    await user.upload(input, big);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/over 2 MB/));
    expect(api.calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });

  it("tells a login with no staff record, and does not show the form", async () => {
    strictApi({ "GET /auth/me": me([]), "GET /facilities/lookups": answers.lookups() });
    renderApp({ path: "/facilities/requests/new" });
    expect((await screen.findByRole("status")).textContent).toMatch(/not linked to a staff record/);
    expect(screen.queryByRole("button", { name: "Raise request" })).toBeNull();
  });

  it("keeps the request when the photo is refused and opens it", async () => {
    strictApi({
      "GET /auth/me": me([], STAFF),
      "GET /facilities/lookups": answers.lookups(),
      "POST /facilities/lookups/assets": answers.lookupAssets([]),
      "POST /facilities/requests": answers.request(detail({ id: created, number: "MR-2627-000079" }), 201),
      [`PUT /facilities/requests/${created}/photo`]: { status: 415, body: { code: "photo_not_image", title: "x" } },
      [`GET /facilities/requests/${created}`]: answers.request(detail({ id: created, number: "MR-2627-000079" }, { addPhoto: true })),
    });
    const { user } = renderApp({ path: "/facilities/requests/new" });
    await screen.findByRole("option", { name: "Zq Ward A" });
    await user.selectOptions(screen.getByLabelText(/^Unit/), WARD.id);
    await user.selectOptions(screen.getByLabelText(/^Kind of work/), "PLUMBING");
    await user.type(screen.getByLabelText(/^Exact place/), "Zq Room 2");
    await user.type(screen.getByLabelText(/^What is wrong/), "Zq tap leaks badly");
    await user.upload(screen.getByLabelText("Choose a photo", FILE_INPUT), png());
    await user.click(screen.getByRole("button", { name: "Raise request" }));
    await screen.findByRole("heading", { level: 2, name: "Request MR-2627-000079" });
    expect(await screen.findByText("Add a photo")).toBeTruthy();
  });
});

describe("My maintenance requests and the menu", () => {
  it("is offered in the user menu to a login with a staff record", () => {
    expect(STAFF_MENU_PLACES).toContain("myMaintenanceRequests");
  });

  it("lists my requests, filters by state in the body and offers Report a fault", async () => {
    const api = strictApi({
      "GET /auth/me": me([], STAFF),
      "POST /facilities/requests/mine/search": (call) =>
        call.body.state === "OPEN" ? answers.requests([summary({ id: uuid("c02"), number: "MR-2627-000002", state: "ASSIGNED", assignee: TECH })]) : answers.requests([summary({ repeatFault: true, hasPhoto: true })]),
    });
    const { user } = renderApp({ path: "/facilities/requests/mine" });
    const table = await screen.findByRole("table", { name: "My maintenance requests" });
    expect(within(table).getByText("Repeat fault")).toBeTruthy();
    expect(within(table).getByRole("link", { name: "MR-2627-000001" }).getAttribute("href")).toBe(`/facilities/requests/${uuid("c01")}`);
    expect(screen.getByRole("link", { name: "Report a fault" }).getAttribute("href")).toBe("/facilities/requests/new");
    await user.selectOptions(screen.getByLabelText("Show"), "OPEN");
    await screen.findByText("Zq Tara Technician");
    expect(api.to("POST", "/facilities/requests/mine/search").map((c) => c.body)).toEqual([{ state: "ALL" }, { state: "OPEN" }]);
    api.check();
  });

  it("says so when the login has no staff record", async () => {
    strictApi({ "GET /auth/me": me([]), "POST /facilities/requests/mine/search": answers.requests([]) });
    renderApp({ path: "/facilities/requests/mine" });
    expect((await screen.findByRole("status")).textContent).toMatch(/not linked to a staff record/);
  });
});

describe("Maintenance requests (the queue)", () => {
  it("shows the tabs with their counts, the flags, and pages with Show more", async () => {
    const api = strictApi({
      "GET /auth/me": me(READ),
      "GET /facilities/lookups": answers.lookups(),
      "POST /facilities/requests/search": (call) =>
        call.body.cursor
          ? answers.requests([summary({ id: uuid("c03"), number: "MR-2627-000003" })])
          : answers.requests([summary({ overdue: ["NOT_ASSIGNED"], repeatFault: true, escalated: ["NOT_ASSIGNED"] })], "next-page"),
    });
    const { user } = renderApp({ path: "/facilities/requests" });
    expect(await screen.findByRole("tab", { name: "New (3)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Waiting for sign-off (4)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Escalated (5)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Closed" })).toBeTruthy();
    const table = await screen.findByRole("table", { name: "Maintenance requests" });
    expect(within(table).getByText("Repeat fault")).toBeTruthy();
    expect(within(table).getByText("Overdue: not assigned in time")).toBeTruthy();
    expect(within(table).getByText("Escalated")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await screen.findByRole("link", { name: "MR-2627-000003" });
    expect(api.to("POST", "/facilities/requests/search")[1].body).toEqual({ tab: "NEW", cursor: "next-page" });
    api.check();
  });

  it("sends the tab and the filters in the body", async () => {
    const api = strictApi({
      "GET /auth/me": me(READ),
      "GET /facilities/lookups": answers.lookups(),
      "POST /facilities/requests/search": answers.requests([]),
    });
    const { user } = renderApp({ path: "/facilities/requests" });
    await screen.findByRole("option", { name: "Zq ICU" });
    await user.click(screen.getByRole("tab", { name: /^Escalated/ }));
    await user.selectOptions(screen.getByLabelText("Unit"), ICU.id);
    await user.selectOptions(screen.getByLabelText("Priority"), "CRITICAL");
    await user.click(screen.getByLabelText("Repeat fault"));
    await user.click(screen.getByLabelText("Overdue"));
    await waitFor(() => expect(api.to("POST", "/facilities/requests/search").at(-1).body).toEqual({ tab: "ESCALATED", unitId: ICU.id, priority: "CRITICAL", repeatFault: true, overdue: true }));
    await screen.findByText("No request matches this tab and these filters.");
  });

  it("needs facilities.request.read", async () => {
    strictApi({ "GET /auth/me": me([]) });
    renderApp({ path: "/facilities/requests" });
    expect((await screen.findByRole("status")).textContent).toMatch(/do not have access/);
  });
});

describe("one request", () => {
  const open = (r, codes = [], extra = {}) =>
    strictApi({
      "GET /auth/me": me(codes, STAFF),
      "GET /facilities/lookups": answers.lookups([WARD], extra.technicians ?? []),
      [`GET /facilities/requests/${r.id}`]: answers.request(r),
      ...(extra.routes ?? {}),
    });

  it("shows the request, its limits and its events, and only the buttons youCan allows", async () => {
    open(detail({ assignee: null }, { assign: true, cancel: true }), READ);
    renderApp({ path: `/facilities/requests/${uuid("c01")}` });
    await screen.findByRole("heading", { level: 2, name: "Request MR-2627-000001" });
    expect(screen.getByText(/Zq Room 4, bathroom/)).toBeTruthy();
    expect(screen.getByText(/Assign by:/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Assign" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel the request" })).toBeTruthy();
    for (const name of ["Start work", "Work done", "Sign off", "Close without sign-off", "Waiting for parts"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(within(screen.getByRole("list", { name: "What happened" })).getByText(/Raised by Zq Rajesh Negi/)).toBeTruthy();
  });

  it("the Asset line is a link to the asset page for a reader of assets, and plain words for anyone else (found by the Phase 2 journey 4.29)", async () => {
    const r = detail({ asset: LIFT });
    open(r, [...READ, "facilities.asset.read"]);
    renderApp({ path: `/facilities/requests/${r.id}` });
    await screen.findByText(/FAC-00002/);
    const link = screen.getByRole("link", { name: /Zq Lift 2/ });
    expect(link.getAttribute("href")).toBe(`/facilities/assets/${LIFT.id}`);
  });

  it("the Asset line is plain words without the permission to read assets", async () => {
    const r = detail({ asset: LIFT });
    open(r, READ);
    renderApp({ path: `/facilities/requests/${r.id}` });
    await screen.findByText(/FAC-00002/);
    expect(screen.queryByRole("link", { name: /Zq Lift 2/ })).toBeNull();
  });

  it("assigns with a technician and the final priority; the raiser is not offered", async () => {
    const r = detail({}, { assign: true });
    const assigned = detail({ state: "ASSIGNED", assignee: TECH, priority: "HIGH" }, { reassign: true });
    const technicians = [
      { ...TECH, designation: "Technician", biomedical: false },
      { ...RAJESH, designation: "Technician", biomedical: false },
    ];
    const api = open(r, ["facilities.request.manage"], {
      technicians,
      routes: {
        [`POST /facilities/requests/${r.id}/assign`]: answers.request(assigned),
        [`GET /facilities/requests/${r.id}`]: [answers.request(r), answers.request(assigned)],
      },
    });
    const { user } = renderApp({ path: `/facilities/requests/${r.id}` });
    await user.click(await screen.findByRole("button", { name: "Assign" }));
    const dialog = await screen.findByRole("dialog", { name: "Assign the request" });
    expect(within(dialog).queryByRole("option", { name: /Zq Rajesh Negi/ })).toBeNull();
    await user.selectOptions(within(dialog).getByLabelText(/^Technician/), TECH.id);
    await user.selectOptions(within(dialog).getByLabelText("Priority"), "HIGH");
    await user.click(within(dialog).getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.to("POST", `/facilities/requests/${r.id}/assign`)[0].body).toEqual({ assigneeId: TECH.id, priority: "HIGH", note: null });
    await screen.findByRole("button", { name: "Assign to someone else" });
  });

  it("offers a biomedical request only to biomedical engineers", async () => {
    const r = detail({ category: "BIOMEDICAL" }, { assign: true });
    open(r, ["facilities.request.manage"], { technicians: [{ ...TECH, designation: "Technician", biomedical: false }, { ...BME, designation: "Engineer", biomedical: true }] });
    const { user } = renderApp({ path: `/facilities/requests/${r.id}` });
    await user.click(await screen.findByRole("button", { name: "Assign" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("option", { name: /Zq Bimal Engineer/ })).toBeTruthy();
    expect(within(dialog).queryByRole("option", { name: /Zq Tara Technician/ })).toBeNull();
  });

  it("starts work, flags waiting for parts with a note, and marks the work done", async () => {
    const r = detail({ state: "ASSIGNED", assignee: TECH }, { start: true });
    const started = detail({ state: "IN_PROGRESS", assignee: TECH }, { waitingParts: true, workDone: true });
    const waiting = detail({ state: "IN_PROGRESS", assignee: TECH, waitingForParts: true, waitingForPartsSince: "2026-12-23T05:00:00.000Z" }, { waitingParts: true, workDone: true });
    const finished = detail({ state: "DONE", assignee: TECH, actionTaken: "Zq changed the tube light" });
    const api = open(r, ["facilities.request.work"], {
      routes: {
        [`GET /facilities/requests/${r.id}`]: [answers.request(r), answers.request(started), answers.request(waiting), answers.request(finished)],
        [`POST /facilities/requests/${r.id}/start`]: answers.request(started),
        [`POST /facilities/requests/${r.id}/waiting-parts`]: answers.request(waiting),
        [`POST /facilities/requests/${r.id}/done`]: answers.request(finished),
      },
    });
    const { user } = renderApp({ path: `/facilities/requests/${r.id}` });
    await user.click(await screen.findByRole("button", { name: "Start work" }));
    await user.click(await screen.findByRole("button", { name: "Waiting for parts" }));
    let dialog = await screen.findByRole("dialog", { name: "Waiting for parts" });
    await user.click(within(dialog).getByRole("button", { name: "Mark waiting for parts" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/Write what you are waiting for/);
    await user.type(within(dialog).getByLabelText(/^What are you waiting for/), "Zq a new ballast");
    await user.click(within(dialog).getByRole("button", { name: "Mark waiting for parts" }));
    await screen.findByRole("button", { name: "Parts received" });
    await user.click(screen.getByRole("button", { name: "Work done" }));
    dialog = await screen.findByRole("dialog", { name: "Work done" });
    await user.type(within(dialog).getByLabelText(/^Action taken/), "Zq changed the tube light");
    await user.click(within(dialog).getByRole("button", { name: "Mark work done" }));
    await waitFor(() => expect(api.to("POST", `/facilities/requests/${r.id}/done`)).toHaveLength(1));
    expect(api.to("POST", `/facilities/requests/${r.id}/start`)[0].body).toEqual({});
    expect(api.to("POST", `/facilities/requests/${r.id}/waiting-parts`)[0].body).toEqual({ waiting: true, note: "Zq a new ballast" });
    expect(api.to("POST", `/facilities/requests/${r.id}/done`)[0].body).toEqual({ actionTaken: "Zq changed the tube light", partsNote: null });
  });

  it("signs off as Not fixed only with a reason", async () => {
    const r = detail({ state: "DONE", assignee: TECH, actionTaken: "Zq changed the tube light", closeWithoutSignOffOpensAt: "2026-12-26T05:00:00.000Z" }, { signOff: true });
    const back = answers.request(detail({ state: "ASSIGNED", assignee: TECH, reopenCount: 1 }));
    const api = open(r, [], { routes: { [`POST /facilities/requests/${r.id}/sign-off`]: back, [`GET /facilities/requests/${r.id}`]: [answers.request(r), back] } });
    const { user } = renderApp({ path: `/facilities/requests/${r.id}` });
    expect(await screen.findByText(/can be closed without sign-off from/)).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Sign off" }));
    const dialog = await screen.findByRole("dialog", { name: "Sign off the work" });
    await user.click(within(dialog).getByLabelText("Not fixed"));
    await user.click(within(dialog).getByRole("button", { name: "Sign off" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/Write why it is not fixed/);
    expect(api.to("POST", `/facilities/requests/${r.id}/sign-off`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/^Why it is not fixed/), "Zq still flickers");
    await user.click(within(dialog).getByRole("button", { name: "Sign off" }));
    await waitFor(() => expect(api.to("POST", `/facilities/requests/${r.id}/sign-off`)).toHaveLength(1));
    expect(api.to("POST", `/facilities/requests/${r.id}/sign-off`)[0].body).toEqual({ outcome: "NOT_FIXED", reason: "Zq still flickers" });
    await screen.findByText(/Sent back as not fixed:/);
  });

  it("signs off as Fixed with no reason", async () => {
    const r = detail({ state: "DONE", assignee: TECH }, { signOff: true });
    const api = open(r, [], { routes: { [`POST /facilities/requests/${r.id}/sign-off`]: answers.request(detail({ state: "CLOSED", assignee: TECH })) } });
    const { user } = renderApp({ path: `/facilities/requests/${r.id}` });
    await user.click(await screen.findByRole("button", { name: "Sign off" }));
    const dialog = await screen.findByRole("dialog", { name: "Sign off the work" });
    await user.click(within(dialog).getByRole("button", { name: "Sign off" }));
    await waitFor(() => expect(api.to("POST", `/facilities/requests/${r.id}/sign-off`)[0].body).toEqual({ outcome: "FIXED", reason: null }));
  });

  it("shows a refusal in plain words, never the code", async () => {
    const r = detail({ state: "DONE", assignee: TECH }, { signOff: true });
    open(r, [], { routes: { [`POST /facilities/requests/${r.id}/sign-off`]: { status: 403, body: { code: "sign_off_not_allowed", title: "x" } } } });
    const { user } = renderApp({ path: `/facilities/requests/${r.id}` });
    await user.click(await screen.findByRole("button", { name: "Sign off" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Sign off" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toMatch(/Nobody signs off work they did or were assigned/);
    expect(alert.textContent).not.toContain("sign_off_not_allowed");
  });

  it("closes without sign-off and cancels, each with its note or reason", async () => {
    const r = detail({ state: "DONE", assignee: TECH }, { closeWithoutSignOff: true, cancel: true });
    const api = open(r, [], {
      routes: {
        [`POST /facilities/requests/${r.id}/close`]: answers.request(detail({ state: "CLOSED", closedWithoutSignOff: true }, { cancel: true })),
        [`POST /facilities/requests/${r.id}/cancel`]: answers.request(detail({ state: "CANCELLED" })),
      },
    });
    const { user } = renderApp({ path: `/facilities/requests/${r.id}` });
    await user.click(await screen.findByRole("button", { name: "Close without sign-off" }));
    let dialog = await screen.findByRole("dialog", { name: "Close without sign-off" });
    await user.type(within(dialog).getByLabelText(/^Note/), "Zq nobody answered");
    await user.click(within(dialog).getByRole("button", { name: "Close the request" }));
    await waitFor(() => expect(api.to("POST", `/facilities/requests/${r.id}/close`)).toHaveLength(1));
    expect(api.to("POST", `/facilities/requests/${r.id}/close`)[0].body).toEqual({ note: "Zq nobody answered" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(await screen.findByRole("button", { name: "Cancel the request" }));
    dialog = await screen.findByRole("dialog", { name: "Cancel the request" });
    await user.type(within(dialog).getByLabelText(/^Why the request is cancelled/), "Zq raised twice");
    await user.click(within(dialog).getByRole("button", { name: "Cancel the request" }));
    await waitFor(() => expect(api.to("POST", `/facilities/requests/${r.id}/cancel`)[0].body).toEqual({ reason: "Zq raised twice" }));
  });

  it("shows the photo from the authenticated GET as an object URL and revokes it on leaving", async () => {
    const r = detail({ hasPhoto: true, photo: { mediaType: "image/png", byteSize: 12 } });
    const api = open(r, READ, { routes: { [`GET /facilities/requests/${r.id}/photo`]: new Response(new Blob([new Uint8Array(PNG)], { type: "image/png" })) } });
    const { unmount } = renderApp({ path: `/facilities/requests/${r.id}` });
    const img = await screen.findByRole("img", { name: "Photo of the fault" });
    expect(img.getAttribute("src")).toBe("blob:fake-photo");
    expect(api.to("GET", `/facilities/requests/${r.id}/photo`)).toHaveLength(1);
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:fake-photo");
    api.check();
  });

  it("offers Add a photo only when the server says addPhoto, and uploads the raw file", async () => {
    const r = detail({}, { addPhoto: true, cancel: true });
    const api = open(r, [], { routes: { [`PUT /facilities/requests/${r.id}/photo`]: { status: 200, body: { mediaType: "image/png", byteSize: 12 } } } });
    const { user } = renderApp({ path: `/facilities/requests/${r.id}` });
    await screen.findByText("Add a photo");
    await user.upload(screen.getByLabelText("Choose a photo", FILE_INPUT), png());
    await user.click(await screen.findByRole("button", { name: "Upload the photo" }));
    await waitFor(() => expect(api.to("PUT", `/facilities/requests/${r.id}/photo`)).toHaveLength(1));
    expect(api.to("PUT", `/facilities/requests/${r.id}/photo`)[0].body).toBeInstanceOf(File);
  });

  it("says plainly when the request is not there or not the person's to see", async () => {
    strictApi({ "GET /auth/me": me([], STAFF), [`GET /facilities/requests/${uuid("c09")}`]: { status: 404, body: { code: "not_found", title: "x" } } });
    renderApp({ path: `/facilities/requests/${uuid("c09")}` });
    expect((await screen.findByRole("alert")).textContent).toMatch(/not there any more, or it is not yours to see/);
  });
});

describe("My work, Sign off and Critical maintenance", () => {
  it("My work lists what is assigned and asks by state", async () => {
    const api = strictApi({ "GET /auth/me": me(["facilities.request.work"], STAFF), "POST /facilities/requests/work/search": answers.requests([summary({ state: "ASSIGNED", assignee: TECH })]) });
    const { user } = renderApp({ path: "/facilities/requests/work" });
    await screen.findByRole("table", { name: "My work" });
    await user.selectOptions(screen.getByLabelText("Show"), "WAITING_FOR_SIGN_OFF");
    await waitFor(() => expect(api.to("POST", "/facilities/requests/work/search").at(-1).body).toEqual({ state: "WAITING_FOR_SIGN_OFF" }));
  });

  it("Sign off lists the work waiting and narrows by unit", async () => {
    const api = strictApi({
      "GET /auth/me": me(["facilities.request.sign_off"], STAFF),
      "GET /facilities/lookups": answers.lookups(),
      "POST /facilities/requests/sign-off/search": answers.requests([summary({ state: "DONE", assignee: SUMAN })]),
    });
    const { user } = renderApp({ path: "/facilities/requests/sign-off" });
    await screen.findByRole("table", { name: "Requests to sign off" });
    await screen.findByRole("option", { name: "Zq ICU" });
    await user.selectOptions(screen.getByLabelText("Unit"), ICU.id);
    await waitFor(() => expect(api.to("POST", "/facilities/requests/sign-off/search").at(-1).body).toEqual({ unitId: ICU.id }));
  });

  it("My work needs its permission", async () => {
    strictApi({ "GET /auth/me": me(READ, STAFF) });
    renderApp({ path: "/facilities/requests/work" });
    expect((await screen.findByRole("status")).textContent).toMatch(/do not have access/);
  });

  it("Critical maintenance asks for open CRITICAL escalations and shows the delay", async () => {
    const api = strictApi({
      "GET /auth/me": me(READ),
      "POST /facilities/escalations/search": answers.escalations([{ id: uuid("f01"), kind: "NOT_DONE", escalatedAt: "2026-12-23T05:00:00.000Z", request: summary({ priority: "CRITICAL", state: "IN_PROGRESS", assignee: TECH }) }]),
    });
    renderApp({ path: "/facilities/critical" });
    const table = await screen.findByRole("table", { name: "Critical maintenance" });
    expect(within(table).getByText("Not done in time")).toBeTruthy();
    expect(api.to("POST", "/facilities/escalations/search")[0].body).toEqual({ priority: "CRITICAL", openOnly: true });
  });
});

describe("Priority limits", () => {
  it("shows the limits in words with their history; a reader has no Change button", async () => {
    const history = [{ assignWithinMinutes: 30, doneWithinMinutes: 240, effectiveFrom: "2026-12-01T00:00:00.000Z", changedBy: SUMAN, reason: "Zq starting values" }];
    strictApi({ "GET /auth/me": me(READ), "GET /facilities/limits": answers.limits([limitOf("CRITICAL", 30, 240, { history }), ...LIMITS.slice(1)]) });
    renderApp({ path: "/facilities/limits" });
    const table = await screen.findByRole("table", { name: "Priority limits" });
    expect(within(table).getByText("30 minutes")).toBeTruthy();
    expect(within(table).getByText("4 hours")).toBeTruthy();
    expect(within(table).getAllByText("1 day").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^Change the/ })).toBeNull();
    expect(screen.getByText(/set by Zq Suman Bisht/)).toBeTruthy();
  });

  it("changes a limit with a reason and the version shown", async () => {
    const api = strictApi({
      "GET /auth/me": me(["facilities.limits.manage"]),
      "GET /facilities/limits": answers.limits(),
      "PUT /facilities/limits/CRITICAL": answers.limit(limitOf("CRITICAL", 20, 240, { version: 2 })),
    });
    const { user } = renderApp({ path: "/facilities/limits" });
    await user.click(await screen.findByRole("button", { name: "Change the Critical limits" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the Critical limits" });
    const assign = within(dialog).getByLabelText(/^Assign within/);
    await user.clear(assign);
    await user.type(assign, "20");
    await user.click(within(dialog).getByRole("button", { name: "Save limits" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/Write the reason/);
    await user.type(within(dialog).getByLabelText(/^Reason/), "Zq faster response");
    await user.click(within(dialog).getByRole("button", { name: "Save limits" }));
    await waitFor(() => expect(api.to("PUT", "/facilities/limits/CRITICAL")).toHaveLength(1));
    expect(api.to("PUT", "/facilities/limits/CRITICAL")[0].body).toEqual({ assignWithinMinutes: 20, doneWithinMinutes: 240, reason: "Zq faster response", version: 1 });
  });

  it("does not open for a login with neither facilities.request.read nor facilities.limits.manage", async () => {
    strictApi({ "GET /auth/me": me(["facilities.asset.read"]) });
    renderApp({ path: "/facilities/limits" });
    expect((await screen.findByRole("status")).textContent).toMatch(/do not have access/);
  });
});
