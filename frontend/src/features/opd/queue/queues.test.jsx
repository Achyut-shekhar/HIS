// @vitest-environment jsdom
// The doctor's own queue (Call in, Finish, with the visit's version) and the
// front office's view of every queue; both read again every 15 seconds, the
// repeats as passive reads.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import { formatUhid } from "@his/shared/uhid";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { DOCTOR, DR_ONE, DR_TWO, FRONT_OFFICE, UHID, uuid } from "../test-fixtures.js";

afterEach(() => {
  vi.useRealTimers();
});

const patient = (fullName) => ({ id: uuid(61), uhid: UHID, fullName, sex: "MALE", ageText: "52 y" });
const item = (tail, status, tokenNo, fullName, extra = {}) => ({
  id: uuid(tail),
  visitNo: `12345${tail}`,
  version: 3,
  status,
  visitType: "NEW",
  token: { no: tokenNo, issuedAt: "2026-12-16T04:00:00.000Z" },
  patient: patient(fullName),
  service: { id: uuid("b1"), name: "Zq consultation, new" },
  times: { calledAt: null, completedAt: null },
  waitingMinutes: null,
  ...extra,
});
const W1 = item("f1", "WAITING", 4, "Zqfirst Waiting", { waitingMinutes: 75 });
const W2 = item("f2", "WAITING", 5, "Zqsecond Waiting", { waitingMinutes: 12 });
const IN = item("f3", "IN_CONSULTATION", 3, "Zqwith Doctor", { times: { calledAt: "2026-12-16T05:00:00.000Z", completedAt: null } });
const DONE = item("f4", "COMPLETED", 1, "Zqdone Patient", { times: { calledAt: "2026-12-16T04:10:00.000Z", completedAt: "2026-12-16T04:20:00.000Z" } });
const QUEUE = { serviceDate: "2026-12-16", visits: [W1, W2, IN, DONE] };

describe("My queue", () => {
  it("shows who is with the doctor, who waits (token order, how long) and who is finished", async () => {
    mockApi({ "GET /auth/me": me(DOCTOR), "GET /opd/queue/mine": { body: QUEUE } });
    renderApp({ path: "/opd/queue" });
    expect(await screen.findByText(/Today, 16 Dec 2026\. Patients with a token for you\. The list updates every 15 seconds\./)).toBeTruthy();
    const waiting = within(screen.getByRole("table", { name: "Waiting" }));
    const rows = waiting.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("4");
    expect(rows[0].textContent).toContain("Zqfirst Waiting");
    expect(rows[0].textContent).toContain(formatUhid(UHID));
    expect(rows[0].textContent).toContain("52 y · M");
    expect(rows[0].textContent).toContain("1 h 15 min");
    expect(rows[1].textContent).toContain("12 min");
    expect(within(rows[0]).getByRole("link", { name: "Zqfirst Waiting" }).getAttribute("href")).toBe(`/opd/visits/${W1.id}`);
    expect(screen.getByRole("heading", { name: "Waiting (2)" })).toBeTruthy();
    const withMe = within(screen.getByRole("table", { name: "With you" }));
    expect(withMe.getByText("Zqwith Doctor")).toBeTruthy();
    expect(withMe.getByText("16 Dec 2026, 10:30")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Finished today" })).getByText("16 Dec 2026, 09:50")).toBeTruthy();
  });

  it("Call in and Finish send the visit's version, then the queue is read again", async () => {
    const called = { visit: { id: W1.id, patient: { id: uuid(61) } } };
    const api = mockApi({
      "GET /auth/me": me(DOCTOR),
      "GET /opd/queue/mine": { body: QUEUE },
      [`POST /opd/visits/${W1.id}/call`]: { body: called },
      [`POST /opd/visits/${IN.id}/finish`]: { body: { visit: { id: IN.id, patient: { id: uuid(61) } } } },
    });
    const { user } = renderApp({ path: "/opd/queue" });
    await user.click(await screen.findByRole("button", { name: "Call in token 4" }));
    await waitFor(() => expect(api.to("POST", `/opd/visits/${W1.id}/call`)).toHaveLength(1));
    expect(api.to("POST", `/opd/visits/${W1.id}/call`)[0].body).toEqual({ version: 3 });
    await waitFor(() => expect(api.to("GET", "/opd/queue/mine").length).toBe(2));
    await user.click(screen.getByRole("button", { name: "Finish token 3" }));
    await waitFor(() => expect(api.to("POST", `/opd/visits/${IN.id}/finish`)).toHaveLength(1));
    expect(api.to("POST", `/opd/visits/${IN.id}/finish`)[0].body).toEqual({ version: 3 });
  });

  it.each([
    ["not_found", 404, "This patient is not in your queue any more. The list has been read again."],
    ["conflict", 409, "Someone else changed this visit just now. It has been read again: check it, then try again."],
    ["invalid_state", 409, "This visit has moved on (for example it was paid, cancelled or called in on another screen). It has been read again."],
  ])("a refused Call in (%s) is said in words and the queue is read again", async (code, status, words) => {
    const api = mockApi({ "GET /auth/me": me(DOCTOR), "GET /opd/queue/mine": { body: QUEUE }, [`POST /opd/visits/${W2.id}/call`]: json(status, { code, title: "No" }) });
    const { user } = renderApp({ path: "/opd/queue" });
    await user.click(await screen.findByRole("button", { name: "Call in token 5" }));
    expect(await screen.findByText(words)).toBeTruthy();
    await waitFor(() => expect(api.to("GET", "/opd/queue/mine").length).toBe(2));
  });

  it("an empty day", async () => {
    mockApi({ "GET /auth/me": me(DOCTOR), "GET /opd/queue/mine": { body: { serviceDate: "2026-12-16", visits: [] } } });
    renderApp({ path: "/opd/queue" });
    expect(await screen.findByText("Nobody is waiting.")).toBeTruthy();
    expect(screen.getByText("Nobody is with you. Call in the next patient.")).toBeTruthy();
  });

  it("reads again every 15 seconds; the repeats are passive", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = mockApi({ "GET /auth/me": me(DOCTOR), "GET /opd/queue/mine": { body: QUEUE } });
    renderApp({ path: "/opd/queue" });
    await screen.findByRole("table", { name: "Waiting" });
    expect(api.to("GET", "/opd/queue/mine")).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    await waitFor(() => expect(api.to("GET", "/opd/queue/mine")).toHaveLength(2));
    const [first, second] = api.to("GET", "/opd/queue/mine");
    expect(first.headers["X-HIS-Passive"]).toBeUndefined();
    expect(second.headers["X-HIS-Passive"]).toBe("1");
  });

  it("a doctor whose grants are for a unit: My queue opens (the server lists only their patients), with the names as plain text", async () => {
    const reply = me(DOCTOR);
    reply.body.permissions = DOCTOR.map((code) => ({ code, units: [uuid(51)] }));
    const api = mockApi({ "GET /auth/me": reply, "GET /opd/queue/mine": { body: QUEUE } });
    renderApp({ path: "/opd/queue" });
    const waiting = within(await screen.findByRole("table", { name: "Waiting" }));
    expect(waiting.getByText("Zqfirst Waiting")).toBeTruthy();
    // Opening a visit needs opd.visit.read hospital-wide: no link that would answer "no access".
    expect(waiting.queryByRole("link", { name: "Zqfirst Waiting" })).toBeNull();
    expect(waiting.getByRole("button", { name: "Call in token 4" })).toBeTruthy();
    expect(api.to("GET", "/opd/queue/mine")).toHaveLength(1);
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    expect(nav.getByRole("link", { name: "My queue" }).getAttribute("href")).toBe("/opd/queue");
  });

  it("only doctors: front office has no My queue", async () => {
    const api = mockApi({ "GET /auth/me": me(FRONT_OFFICE) });
    renderApp({ path: "/opd/queue" });
    expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
    expect(api.to("GET", "/opd/queue/mine")).toHaveLength(0);
  });

  it("shows Out of range badge for flagged vitals, Consultation link with opd.consult.note, and note_not_signed refusal", async () => {
    const docNote = [...DOCTOR, "opd.consult.note"];
    const flagged = { ...W1, vitalsFlagged: true };
    const queue = { serviceDate: "2026-12-16", visits: [flagged, IN] };
    const { user } = {
      ...renderApp({
        path: "/opd/queue",
        ...(mockApi({
          "GET /auth/me": me(docNote),
          "GET /opd/queue/mine": { body: queue },
          [`POST /opd/visits/${IN.id}/finish`]: json(409, { code: "note_not_signed", title: "Sign note first" }),
        }) && {}),
      }),
    };
    const waiting = within(await screen.findByRole("table", { name: "Waiting" }));
    expect(waiting.getByText("Out of range")).toBeTruthy();
    const withMe = within(screen.getByRole("table", { name: "With you" }));
    expect(withMe.getByRole("link", { name: "Consultation" }).getAttribute("href")).toBe(`/opd/visits/${IN.id}/consultation`);
    await user.click(withMe.getByRole("button", { name: "Finish token 3" }));
    expect(await screen.findByText("Write and sign the consultation note before finishing the visit.")).toBeTruthy();
  });

  it("shows No range next to Out of range, and Started <date> on a consultation carried over from an earlier day", async () => {
    const both = { ...W1, vitalsFlagged: true, vitalsNoRange: true };
    const noRangeOnly = { ...W2, vitalsFlagged: false, vitalsNoRange: true };
    const carried = { ...IN, carriedOver: true, serviceDate: "2026-12-15" };
    mockApi({ "GET /auth/me": me(DOCTOR), "GET /opd/queue/mine": { body: { serviceDate: "2026-12-16", visits: [both, noRangeOnly, carried] } } });
    renderApp({ path: "/opd/queue" });
    const waiting = within(await screen.findByRole("table", { name: "Waiting" }));
    const rows = waiting.getAllByRole("row").slice(1);
    expect(within(rows[0]).getByText("Out of range")).toBeTruthy();
    expect(within(rows[0]).getByText("No range")).toBeTruthy();
    expect(within(rows[1]).queryByText("Out of range")).toBeNull();
    expect(within(rows[1]).getByText("No range")).toBeTruthy();
    const withMe = within(screen.getByRole("table", { name: "With you" }));
    expect(withMe.getByText("Started 15 Dec 2026")).toBeTruthy();
    expect(waiting.queryByText(/^Started/)).toBeNull();
  });
});

describe("My queue: the appointment badge", () => {
  it("shows Appointment HH:MM on a patient who came with an appointment, and nothing on a walk-in", async () => {
    const booked = { ...W1, appointment: { slotStart: "10:30" } };
    const walkIn = { ...W2, appointment: null };
    mockApi({ "GET /auth/me": me(DOCTOR), "GET /opd/queue/mine": { body: { serviceDate: "2026-12-16", visits: [booked, walkIn] } } });
    renderApp({ path: "/opd/queue" });
    const rows = within(await screen.findByRole("table", { name: "Waiting" })).getAllByRole("row").slice(1);
    expect(within(rows[0]).getByText("Appointment 10:30")).toBeTruthy();
    expect(within(rows[1]).queryByText(/^Appointment/)).toBeNull();
  });
});

describe("OPD queues", () => {
  const QUEUES = {
    serviceDate: "2026-12-16",
    doctors: [
      { doctor: DR_ONE, department: { id: uuid("d1"), name: "Medicine" }, waiting: 3, inConsultation: 1, completed: 5, longestWaitMinutes: 42, appointmentsBooked: 4, appointmentsCheckedIn: 2 },
      { doctor: DR_TWO, department: { id: uuid("d1"), name: "Medicine" }, waiting: 0, inConsultation: 0, completed: 2, longestWaitMinutes: null, appointmentsBooked: 0, appointmentsCheckedIn: 0 },
    ],
  };

  it("one row per doctor, with the longest wait now, and the totals; no patient is named", async () => {
    mockApi({ "GET /auth/me": me(FRONT_OFFICE), "GET /opd/queues": { body: QUEUES } });
    renderApp({ path: "/opd/queues" });
    const table = within(await screen.findByRole("table", { name: "OPD queues" }));
    const rows = table.getAllByRole("row").map((r) => Array.from(r.children).map((c) => c.textContent));
    expect(rows).toEqual([
      ["Doctor", "Department", "Waiting", "With the doctor", "Finished", "Longest wait now", "Appointments booked", "Appointments checked in"],
      [DR_ONE.fullName, "Medicine", "3", "1", "5", "42 min", "4", "2"],
      [DR_TWO.fullName, "Medicine", "0", "0", "2", "-", "0", "0"],
      ["All doctors", "3", "1", "7", "", "4", "2"],
    ]);
  });

  it("an empty day, and every 15 seconds a passive read again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = mockApi({ "GET /auth/me": me(FRONT_OFFICE), "GET /opd/queues": { body: { serviceDate: "2026-12-16", doctors: [] } } });
    renderApp({ path: "/opd/queues" });
    expect(await screen.findByText("No OPD visit with a token today yet.")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    await waitFor(() => expect(api.to("GET", "/opd/queues")).toHaveLength(2));
    expect(api.to("GET", "/opd/queues")[1].headers["X-HIS-Passive"]).toBe("1");
  });

  it("a read that fails offers Try again", async () => {
    mockApi({ "GET /auth/me": me(FRONT_OFFICE), "GET /opd/queues": json(500, { code: "internal", title: "Something went wrong on the server." }) });
    renderApp({ path: "/opd/queues" });
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("only with opd.queue.read: a doctor has no OPD queues", async () => {
    mockApi({ "GET /auth/me": me(DOCTOR) });
    renderApp({ path: "/opd/queues" });
    expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
  });
});
