// @vitest-environment jsdom
// Visits left open (slice 9): the list, Close as not seen (reason required,
// { version, reason } sent, the paid-fee words), the carried-over consultation
// that only the doctor finishes, the empty state, access, and the line on OPD
// queues. The visit page shows Not seen with its reason.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { DOCTOR, DR_ONE, FRONT_OFFICE, MEDICINE, UHID, VISIT_ID, uuid, visitView } from "../test-fixtures.js";

const row = (tail, status, extra = {}) => ({
  id: uuid(tail),
  version: 2,
  serviceDate: "2026-12-15",
  status,
  tokenNo: status === "REGISTERED" ? null : 4,
  patient: { id: uuid(61), fullName: `Zqpat ${tail}`, uhid: UHID },
  doctor: { fullName: DR_ONE.fullName },
  department: { name: MEDICINE.name },
  feePaid: false,
  dayState: "LEFT_OPEN",
  ...extra,
});
const UNPAID = row("c1", "REGISTERED");
const PAID = row("c2", "WAITING", { feePaid: true });
const WITH_DOCTOR = row("c3", "IN_CONSULTATION", { feePaid: true });
const LIST = { visits: [UNPAID, PAID, WITH_DOCTOR], nextCursor: null };

describe("Visits left open", () => {
  it("lists the visits, with Close as not seen on the unseen ones and Doctor to finish on the consultation", async () => {
    mockApi({ "GET /auth/me": me(FRONT_OFFICE), "GET /opd/visits/left-open": { body: LIST } });
    renderApp({ path: "/opd/left-open" });
    const table = within(await screen.findByRole("table", { name: "Visits left open" }));
    expect(table.getByText("Zqpat c1")).toBeTruthy();
    expect(table.getAllByRole("button", { name: /^Close as not seen/ })).toHaveLength(2);
    expect(table.getByText("Doctor to finish")).toBeTruthy();
    expect(table.getByText("Fee due")).toBeTruthy();
    expect(table.getByText("With the doctor")).toBeTruthy();
  });

  it("an unpaid visit: a reason is required, then { version, reason } is sent and the row goes", async () => {
    let closed = false;
    const api = mockApi({
      "GET /auth/me": me(FRONT_OFFICE),
      "GET /opd/visits/left-open": () => json(200, closed ? { visits: [PAID, WITH_DOCTOR], nextCursor: null } : LIST),
      [`POST /opd/visits/${UNPAID.id}/not-seen`]: () => {
        closed = true;
        return json(200, { visit: visitView({ id: UNPAID.id, status: "NOT_SEEN", version: 3, dayState: "CLOSED", fee: { status: "CANCELLED" } }) });
      },
    });
    const { user } = renderApp({ path: "/opd/left-open" });
    const first = (await screen.findAllByRole("button", { name: /^Close as not seen/ }))[0];
    await user.click(first);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/not paid; it is cancelled with the visit/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Close as not seen" }));
    expect(await within(dialog).findByText("Say why the visit is closed as not seen")).toBeTruthy();
    expect(api.to("POST", `/opd/visits/${UNPAID.id}/not-seen`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/^Why is it closed as not seen/), "  Patient never came  ");
    await user.click(within(dialog).getByRole("button", { name: "Close as not seen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.to("POST", `/opd/visits/${UNPAID.id}/not-seen`)[0].body).toEqual({ version: 2, reason: "Patient never came" });
    await waitFor(() => expect(screen.queryByText("Zqpat c1")).toBeNull());
  });

  it("a paid visit: the dialog says the fee is refunded in the refund step", async () => {
    mockApi({ "GET /auth/me": me(FRONT_OFFICE), "GET /opd/visits/left-open": { body: LIST } });
    const { user } = renderApp({ path: "/opd/left-open" });
    await user.click((await screen.findAllByRole("button", { name: /^Close as not seen/ }))[1]);
    expect(await screen.findByText(/It is not refunded now: the refund is done in the refund step/)).toBeTruthy();
  });

  it("a refused close (409 invalid_state) says so in the dialog and reads the list again", async () => {
    const api = mockApi({
      "GET /auth/me": me(FRONT_OFFICE),
      "GET /opd/visits/left-open": { body: LIST },
      [`POST /opd/visits/${UNPAID.id}/not-seen`]: json(409, { code: "invalid_state", title: "x" }),
    });
    const { user } = renderApp({ path: "/opd/left-open" });
    await user.click((await screen.findAllByRole("button", { name: /^Close as not seen/ }))[0]);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Why is it closed as not seen/), "Patient never came");
    await user.click(within(dialog).getByRole("button", { name: "Close as not seen" }));
    expect(await within(dialog).findByText(/This visit has moved on/)).toBeTruthy();
    await waitFor(() => expect(api.to("GET", "/opd/visits/left-open").length).toBeGreaterThan(1));
  });

  it("without opd.visit.close there is no Close as not seen button", async () => {
    mockApi({ "GET /auth/me": me(FRONT_OFFICE.filter((c) => c !== "opd.visit.close")), "GET /opd/visits/left-open": { body: LIST } });
    renderApp({ path: "/opd/left-open" });
    await screen.findByRole("table", { name: "Visits left open" });
    expect(screen.queryByRole("button", { name: /Close as not seen/ })).toBeNull();
    expect(screen.getByText("Doctor to finish")).toBeTruthy();
  });

  it("empty: No visits were left open.", async () => {
    mockApi({ "GET /auth/me": me(FRONT_OFFICE), "GET /opd/visits/left-open": { body: { visits: [], nextCursor: null } } });
    renderApp({ path: "/opd/left-open" });
    expect(await screen.findByText("No visits were left open.")).toBeTruthy();
  });

  it("Show more reads the next page with the cursor", async () => {
    const api = mockApi({
      "GET /auth/me": me(FRONT_OFFICE),
      "GET /opd/visits/left-open": () => json(200, { visits: [UNPAID], nextCursor: "abc" }),
    });
    const { user } = renderApp({ path: "/opd/left-open" });
    await user.click(await screen.findByRole("button", { name: "Show more" }));
    await waitFor(() => expect(api.calls.some((c) => c.path === "/opd/visits/left-open?cursor=abc")).toBe(true));
  });

  it("only with opd.queue.read: a doctor has no Visits left open", async () => {
    mockApi({ "GET /auth/me": me(DOCTOR) });
    renderApp({ path: "/opd/left-open" });
    await waitFor(() => expect(screen.queryByRole("table", { name: "Visits left open" })).toBeNull());
    expect(screen.queryByText("No visits were left open.")).toBeNull();
  });

  it("OPD queues: a line to Visits left open when some are open, none when the list is empty", async () => {
    mockApi({
      "GET /auth/me": me(FRONT_OFFICE),
      "GET /opd/queues": { body: { serviceDate: "2026-12-16", doctors: [] } },
      "GET /opd/visits/left-open": { body: LIST },
    });
    renderApp({ path: "/opd/queues" });
    const link = await screen.findByRole("link", { name: "Open Visits left open" });
    expect(link.getAttribute("href")).toBe("/opd/left-open");
    expect(screen.getByText(/Visits from earlier days are still open/)).toBeTruthy();
  });

  it("OPD queues: no line when nothing is left open", async () => {
    mockApi({
      "GET /auth/me": me(FRONT_OFFICE),
      "GET /opd/queues": { body: { serviceDate: "2026-12-16", doctors: [] } },
      "GET /opd/visits/left-open": { body: { visits: [], nextCursor: null } },
    });
    renderApp({ path: "/opd/queues" });
    await screen.findByText("No OPD visit with a token today yet.");
    expect(screen.queryByText(/Visits from earlier days are still open/)).toBeNull();
  });
});

describe("a visit closed as not seen, and day states", () => {
  it("shows Not seen and Closed, with the reason and who closed it", async () => {
    mockApi({
      "GET /auth/me": me(FRONT_OFFICE),
      [`GET /opd/visits/${VISIT_ID}`]: {
        body: {
          visit: visitView({
            status: "NOT_SEEN",
            version: 3,
            dayState: "CLOSED",
            fee: { status: "CANCELLED" },
            notSeenAt: "2026-12-16T03:30:00.000Z",
            notSeenReason: "Patient never came",
            notSeenBy: { fullName: "Zq Frontdesk" },
          }),
        },
      },
    });
    renderApp({ path: `/opd/visits/${VISIT_ID}` });
    expect(await screen.findByText("Not seen")).toBeTruthy();
    expect(screen.getByText("Closed")).toBeTruthy();
    expect(screen.getByText("Why it was closed as not seen: Patient never came")).toBeTruthy();
    expect(screen.getByText("Closed by: Zq Frontdesk")).toBeTruthy();
  });

  it("a left-open visit shows Left open next to its status", async () => {
    mockApi({ "GET /auth/me": me(FRONT_OFFICE), [`GET /opd/visits/${VISIT_ID}`]: { body: { visit: visitView({ status: "WAITING", dayState: "LEFT_OPEN" }) } } });
    renderApp({ path: `/opd/visits/${VISIT_ID}` });
    expect(await screen.findByText("Left open")).toBeTruthy();
    expect(screen.getByText("Waiting")).toBeTruthy();
  });
});
