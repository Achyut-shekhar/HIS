// @vitest-environment jsdom
// Training (slice 31, training builder): the Training calendar and Schedule a session, one session (Book people, Remove, Record attendance, Cancel), Courses
// and the mandatory list, Training due, the Training card of the staff page, My training and the menu entry. The API is faked with only the contract
// header's paths and schema-validated answers; the clock is fixed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, renderApp } from "../../../test/render.jsx";
import { adminReads, staff as adminStaff, uuid as adminUuid } from "../../admin/test-fixtures.js";
import { addDays } from "@his/shared/dates";
import { monthRange, shiftMonth } from "./parts.jsx";
import { ANITA, answers, attendeeOf, BINA, BLS, CHETAN, completionOf, courseOf, dueCourse, FIRE, sessionBase, sessionFull, strictApi, uuid } from "./training.fixtures.js";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T06:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

const READ = ["hr.training.read"];
const MANAGE = ["hr.training.read", "hr.training.manage"];
const SESSIONS_PATH = "GET /hr/training/sessions?from=2026-12-01&to=2026-12-31";

describe("the month helpers", () => {
  it("knows the ends of a month, a leap February and the year change", () => {
    expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
  });
});

describe("the Training calendar", () => {
  it("lists the month's sessions, links each, and hides Schedule a session from a reader", async () => {
    const api = strictApi({
      "GET /auth/me": me(READ),
      "GET /hr/training/courses?includeInactive=true": answers.courses([courseOf(BLS)]),
      [SESSIONS_PATH]: answers.sessions([sessionBase(), sessionBase({ id: uuid("5e2"), status: "CANCELLED", cancelReason: "Trainer unwell" })]),
    });
    renderApp({ path: "/workforce/training" });
    const table = await screen.findByRole("table", { name: "Training sessions" });
    expect(table.textContent).toContain("Basic life support");
    expect(table.textContent).toContain("1 of 10 booked");
    expect(table.textContent).toContain("Cancelled");
    expect(within(table).getAllByRole("link")[0].getAttribute("href")).toBe(`/workforce/training/sessions/${uuid("5e1")}`);
    expect(screen.queryByRole("button", { name: "Schedule a session" })).toBeNull();
    api.check();
  });

  it("changes the month and asks for that month only", async () => {
    const api = strictApi({
      "GET /auth/me": me(READ),
      "GET /hr/training/courses?includeInactive=true": answers.courses([]),
      [SESSIONS_PATH]: answers.sessions([]),
      "GET /hr/training/sessions?from=2027-01-01&to=2027-01-31": answers.sessions([]),
    });
    const { user } = renderApp({ path: "/workforce/training" });
    await screen.findByText("No sessions in December 2026.");
    await user.click(screen.getByRole("button", { name: "Next month" }));
    await screen.findByText("No sessions in January 2027.");
    expect(api.calls.some((c) => c.path === "/hr/training/sessions?from=2027-01-01&to=2027-01-31")).toBe(true);
    api.check();
  });

  it("schedules a session: the course, hospital times as instants, one Idempotency-Key, then the session page", async () => {
    const created = sessionFull();
    const api = strictApi({
      "GET /auth/me": me(MANAGE),
      "GET /hr/training/courses?includeInactive=true": answers.courses([courseOf(BLS)]),
      "GET /hr/training/courses?includeInactive=false": answers.courses([courseOf(BLS)]),
      [SESSIONS_PATH]: answers.sessions([]),
      "POST /hr/training/sessions": answers.session(created, 201),
      [`GET /hr/training/sessions/${uuid("5e1")}`]: answers.session(created),
    });
    const { user } = renderApp({ path: "/workforce/training" });
    await user.click(await screen.findByRole("button", { name: "Schedule a session" }));
    const dialog = await screen.findByRole("dialog", { name: "Schedule a session" });
    await within(dialog).findByRole("option", { name: "Basic life support" });
    await user.selectOptions(within(dialog).getByLabelText(/^Course/), uuid("c01"));
    await user.type(within(dialog).getByLabelText(/^Starts/), "2026-12-28T10:00");
    await user.type(within(dialog).getByLabelText(/^Ends/), "2026-12-28T13:00");
    await user.type(within(dialog).getByLabelText(/^Place/), "Zq Seminar Hall");
    await user.type(within(dialog).getByLabelText(/^Trainer/), "Zq Dr Trainer");
    await user.click(within(dialog).getByRole("button", { name: "Schedule session" }));
    await screen.findByRole("heading", { level: 2, name: "Basic life support" });
    const [post] = api.to("POST", "/hr/training/sessions");
    expect(post.body).toEqual({ courseId: uuid("c01"), startsAt: "2026-12-28T10:00:00.000+05:30".replace("2026-12-28T10:00:00.000+05:30", "2026-12-28T04:30:00.000Z"), endsAt: "2026-12-28T07:30:00.000Z", place: "Zq Seminar Hall", trainer: "Zq Dr Trainer", capacity: 20 });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    api.check();
  });

  it("refuses a session that lasts over 12 hours before sending anything", async () => {
    const api = strictApi({
      "GET /auth/me": me(MANAGE),
      "GET /hr/training/courses?includeInactive=true": answers.courses([courseOf(BLS)]),
      "GET /hr/training/courses?includeInactive=false": answers.courses([courseOf(BLS)]),
      [SESSIONS_PATH]: answers.sessions([]),
    });
    const { user } = renderApp({ path: "/workforce/training" });
    await user.click(await screen.findByRole("button", { name: "Schedule a session" }));
    const dialog = await screen.findByRole("dialog", { name: "Schedule a session" });
    await within(dialog).findByRole("option", { name: "Basic life support" });
    await user.selectOptions(within(dialog).getByLabelText(/^Course/), uuid("c01"));
    await user.type(within(dialog).getByLabelText(/^Starts/), "2026-12-28T06:00");
    await user.type(within(dialog).getByLabelText(/^Ends/), "2026-12-28T20:00");
    await user.type(within(dialog).getByLabelText(/^Place/), "Zq Hall");
    await user.type(within(dialog).getByLabelText(/^Trainer/), "Zq Trainer");
    await user.click(within(dialog).getByRole("button", { name: "Schedule session" }));
    expect(await within(dialog).findByText(/lasts at most 12 hours/)).toBeTruthy();
    expect(api.to("POST", "/hr/training/sessions")).toHaveLength(0);
  });

  it("turns a login without hr.training.read away", async () => {
    const api = strictApi({ "GET /auth/me": me(["hr.staff.read"]) });
    renderApp({ path: "/workforce/training" });
    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
    expect(api.calls.some((c) => c.path.startsWith("/hr/training"))).toBe(false);
  });
});

describe("one session", () => {
  const PATH = `/workforce/training/sessions/${uuid("5e1")}`;
  const SESSION_GET = `GET /hr/training/sessions/${uuid("5e1")}`;

  it("books people found by a POST search (the typed text in the body), shows the due status, and sends the ids with one key", async () => {
    const after = sessionFull({ attendees: [attendeeOf(ANITA), attendeeOf(BINA)], booked: 2, seatsLeft: 8, version: 2 });
    const api = strictApi({
      "GET /auth/me": me(MANAGE),
      [SESSION_GET]: [answers.session(sessionFull()), answers.session(after)],
      "POST /hr/training/people/search": answers.people([{ ...BINA, dueStatus: "EXPIRING" }, { ...ANITA, dueStatus: "DUE" }]),
      [`POST /hr/training/sessions/${uuid("5e1")}/attendees`]: answers.session(after),
    });
    const { user } = renderApp({ path: PATH });
    await screen.findByRole("heading", { level: 2, name: "Basic life support" });
    const book = await screen.findByLabelText("Book people");
    await user.type(within(book).getByRole("textbox", { name: /Find the person/ }), "Bina");
    await within(book).findByRole("button", { name: "Choose Zq Bina Negi" });
    expect(within(book).queryByRole("button", { name: "Choose Zq Anita Rawat" })).toBeNull(); // already booked
    expect(within(book).getByText("Expiring soon")).toBeTruthy();
    expect(api.to("POST", "/hr/training/people/search")[0].body).toEqual({ q: "Bina", courseId: uuid("c01") });
    expect(api.calls.every((c) => !c.path.includes("Bina"))).toBe(true);
    await user.click(within(book).getByRole("button", { name: "Choose Zq Bina Negi" }));
    await user.click(within(book).getByRole("button", { name: "Book 1 person" }));
    await waitFor(() => expect(api.to("POST", `/hr/training/sessions/${uuid("5e1")}/attendees`)).toHaveLength(1));
    const [post] = api.to("POST", `/hr/training/sessions/${uuid("5e1")}/attendees`);
    expect(post.body).toEqual({ staffIds: [BINA.id] });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    await screen.findByText("2 of 10 seats booked");
    api.check();
  });

  it("says in plain words that the session is full", async () => {
    const api = strictApi({
      "GET /auth/me": me(MANAGE),
      [SESSION_GET]: answers.session(sessionFull()),
      "POST /hr/training/people/search": answers.people([{ ...BINA, dueStatus: "DUE" }]),
      [`POST /hr/training/sessions/${uuid("5e1")}/attendees`]: { status: 409, body: { code: "session_full", title: "Full", seatsLeft: 0 } },
    });
    const { user } = renderApp({ path: PATH });
    const book = await screen.findByLabelText("Book people");
    await user.type(within(book).getByRole("textbox", { name: /Find the person/ }), "Bina");
    await user.click(await within(book).findByRole("button", { name: "Choose Zq Bina Negi" }));
    await user.click(within(book).getByRole("button", { name: "Book 1 person" }));
    expect(await within(book).findByText(/no seat left for everyone chosen/)).toBeTruthy();
    api.check();
  });

  it("removes a person before the session starts", async () => {
    const api = strictApi({
      "GET /auth/me": me(MANAGE),
      [SESSION_GET]: answers.session(sessionFull()),
      [`POST /hr/training/sessions/${uuid("5e1")}/attendees/remove`]: answers.session(sessionFull({ attendees: [], booked: 0, seatsLeft: 10 })),
    });
    const { user } = renderApp({ path: PATH });
    await user.click(await screen.findByRole("button", { name: "Remove Zq Anita Rawat" }));
    await waitFor(() => expect(api.to("POST", `/hr/training/sessions/${uuid("5e1")}/attendees/remove`)[0].body).toEqual({ staffIds: [ANITA.id] }));
    api.check();
  });

  it("records attendance and results for the people marked, and only offers it when the server says youCan.mark", async () => {
    const held = sessionFull({ attendees: [attendeeOf(ANITA), attendeeOf(BINA)], youCan: { edit: false, book: false, cancel: false, mark: true } });
    const api = strictApi({
      "GET /auth/me": me(MANAGE),
      [SESSION_GET]: answers.session(held),
      [`POST /hr/training/sessions/${uuid("5e1")}/attendance`]: answers.session(held),
    });
    const { user } = renderApp({ path: PATH });
    const card = await screen.findByLabelText("Record attendance");
    expect(screen.queryByLabelText("Book people")).toBeNull();
    await user.selectOptions(within(card).getByLabelText("Attendance of Zq Anita Rawat"), "ATTENDED");
    await user.selectOptions(within(card).getByLabelText("Result of Zq Anita Rawat"), "PASSED");
    await user.selectOptions(within(card).getByLabelText("Attendance of Zq Bina Negi"), "ABSENT");
    expect(within(card).getByLabelText("Result of Zq Bina Negi").disabled).toBe(true);
    await user.click(within(card).getByRole("button", { name: "Save attendance" }));
    await waitFor(() => expect(api.to("POST", `/hr/training/sessions/${uuid("5e1")}/attendance`)).toHaveLength(1));
    expect(api.to("POST", `/hr/training/sessions/${uuid("5e1")}/attendance`)[0].body).toEqual({
      marks: [
        { staffId: ANITA.id, attendance: "ATTENDED", result: "PASSED" },
        { staffId: BINA.id, attendance: "ABSENT", result: null },
      ],
    });
    api.check();
  });

  it("shows no action to a reader, and counts the attendees a head of department does not see", async () => {
    strictApi({ "GET /auth/me": me(READ), [SESSION_GET]: answers.session(sessionFull({ youCan: { edit: false, book: false, cancel: false, mark: false }, attendeesNotShown: 3 })) });
    renderApp({ path: PATH });
    await screen.findByRole("heading", { level: 2, name: "Basic life support" });
    for (const name of ["Cancel session", "Change the session", "Remove Zq Anita Rawat"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByLabelText("Book people")).toBeNull();
    expect(screen.getByText(/3 more people from other departments/)).toBeTruthy();
  });

  it("cancels with a reason", async () => {
    const api = strictApi({
      "GET /auth/me": me(MANAGE),
      [SESSION_GET]: answers.session(sessionFull()),
      [`POST /hr/training/sessions/${uuid("5e1")}/cancel`]: answers.session(sessionFull({ status: "CANCELLED", cancelReason: "Trainer unwell", youCan: { edit: false, book: false, cancel: false, mark: false } })),
    });
    const { user } = renderApp({ path: PATH });
    await user.click(await screen.findByRole("button", { name: "Cancel session" }));
    const dialog = await screen.findByRole("dialog", { name: "Cancel this session?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel session" }));
    expect(await within(dialog).findByText(/at least 10 characters/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/^Reason/), "Trainer unwell today");
    await user.click(within(dialog).getByRole("button", { name: "Cancel session" }));
    await waitFor(() => expect(api.to("POST", `/hr/training/sessions/${uuid("5e1")}/cancel`)[0].body).toEqual({ reason: "Trainer unwell today" }));
    api.check();
  });

  it("explains a closed attendance window in plain words", async () => {
    strictApi({
      "GET /auth/me": me(MANAGE),
      [SESSION_GET]: answers.session(sessionFull({ youCan: { edit: false, book: false, cancel: false, mark: true } })),
      [`POST /hr/training/sessions/${uuid("5e1")}/attendance`]: { status: 409, body: { code: "attendance_window_closed", title: "Closed", opensAt: "2026-12-28T04:30:00.000Z", closesAt: "2027-01-04T07:30:00.000Z" } },
    });
    const { user } = renderApp({ path: PATH });
    const card = await screen.findByLabelText("Record attendance");
    await user.selectOptions(within(card).getByLabelText("Attendance of Zq Anita Rawat"), "ATTENDED");
    await user.click(within(card).getByRole("button", { name: "Save attendance" }));
    expect(await within(card).findByText(/Attendance can be recorded from the start of the session/)).toBeTruthy();
  });
});

describe("Courses", () => {
  const desig = { id: uuid("de1"), code: "STAFF_NURSE", name: "Staff nurse", active: true, suggestedRoles: [] };
  const reqRow = (n, course, designation, active = true) => ({ id: uuid(`4e${n}`), course, designation, active });

  it("lists the courses and the mandatory list; Add a course sends the code, name and validity with one key", async () => {
    const api = strictApi({
      "GET /auth/me": me(MANAGE),
      "GET /hr/training/courses?includeInactive=false": answers.courses([courseOf(BLS), courseOf(FIRE, { validityMonths: null })]),
      "GET /hr/training/requirements": answers.requirements([reqRow("1", FIRE, null), reqRow("2", BLS, { id: desig.id, name: "Staff nurse" }), reqRow("3", BLS, null, false)]),
      "GET /hr/training/lookups": { body: { designations: [{ id: desig.id, name: desig.name }], departments: [] } },
      "POST /hr/training/courses": answers.course(courseOf({ id: uuid("c09"), code: "POSH", name: "Prevention of sexual harassment" }, { validityMonths: 36 }), 201),
    });
    const { user } = renderApp({ path: "/workforce/training/courses" });
    const courses = await screen.findByRole("table", { name: "Courses" });
    expect(courses.textContent).toContain("24 months");
    expect(courses.textContent).toContain("Never expires");
    const mandatory = await screen.findByRole("table", { name: "Mandatory courses" });
    expect(within(mandatory).getAllByRole("row")).toHaveLength(3); // header + 2 active; the removed one is not listed
    expect(mandatory.textContent).toContain("Everyone");
    await user.click(screen.getByRole("button", { name: "Add a course" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a course" });
    await user.type(within(dialog).getByLabelText(/^Course code/), "posh");
    await user.type(within(dialog).getByLabelText(/^Course name/), "Prevention of sexual harassment");
    await user.type(within(dialog).getByLabelText(/^Valid for/), "36");
    await user.click(within(dialog).getByRole("button", { name: "Add course" }));
    await waitFor(() => expect(api.to("POST", "/hr/training/courses")).toHaveLength(1));
    const [post] = api.to("POST", "/hr/training/courses");
    expect(post.body).toEqual({ code: "POSH", name: "Prevention of sexual harassment", validityMonths: 36 });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    api.check();
  });

  it("adds to the mandatory list for everyone, and removes a pair", async () => {
    const api = strictApi({
      "GET /auth/me": me(MANAGE),
      "GET /hr/training/courses?includeInactive=false": answers.courses([courseOf(BLS)]),
      "GET /hr/training/requirements": answers.requirements([reqRow("2", BLS, { id: desig.id, name: "Staff nurse" })]),
      "GET /hr/training/lookups": { body: { designations: [{ id: desig.id, name: desig.name }], departments: [] } },
      "POST /hr/training/requirements": answers.requirement(reqRow("5", BLS, null), 201),
      [`POST /hr/training/requirements/${uuid("4e2")}/remove`]: answers.requirement(reqRow("2", BLS, { id: desig.id, name: "Staff nurse" }, false)),
    });
    const { user } = renderApp({ path: "/workforce/training/courses" });
    await screen.findByRole("table", { name: "Mandatory courses" });
    await user.click(screen.getByRole("button", { name: "Add to the mandatory list" }));
    const dialog = await screen.findByRole("dialog", { name: "Add to the mandatory list" });
    await within(dialog).findByRole("option", { name: "Basic life support" });
    await user.selectOptions(within(dialog).getByLabelText(/^Course/), uuid("c01"));
    // TE-A3-style guard (TE-A1): the form does not start on Everyone; saving without choosing is refused with no request.
    await user.click(within(dialog).getByRole("button", { name: "Add to the list" }));
    expect((await within(dialog).findAllByText("Choose who it is mandatory for")).length).toBeGreaterThan(1); // the option and the refusal
    expect(api.to("POST", "/hr/training/requirements")).toHaveLength(0);
    await user.selectOptions(within(dialog).getByLabelText(/^Mandatory for/), "ALL");
    await user.click(within(dialog).getByRole("button", { name: "Add to the list" }));
    await waitFor(() => expect(api.to("POST", "/hr/training/requirements")[0].body).toEqual({ courseId: uuid("c01"), designationId: null }));
    await user.click(await screen.findByRole("button", { name: "Remove Basic life support for Staff nurse" }));
    await waitFor(() => expect(api.to("POST", `/hr/training/requirements/${uuid("4e2")}/remove`)).toHaveLength(1));
    api.check();
  });

  it("offers no Add to the mandatory list to a manager whose lookups do not load or list no job titles (TE-A1)", async () => {
    strictApi({
      "GET /auth/me": me(MANAGE),
      "GET /hr/training/courses?includeInactive=false": answers.courses([courseOf(BLS)]),
      "GET /hr/training/requirements": answers.requirements([]),
      "GET /hr/training/lookups": { status: 403, body: { code: "forbidden", title: "No" } },
    });
    renderApp({ path: "/workforce/training/courses" });
    await screen.findByRole("table", { name: "Courses" });
    expect(await screen.findByText("Nothing is mandatory yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a course" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add to the mandatory list" })).toBeNull();
  });

  it("shows no button to a reader and works without hr.staff.read (no designation read)", async () => {
    strictApi({
      "GET /auth/me": me(READ),
      "GET /hr/training/courses?includeInactive=false": answers.courses([courseOf(BLS)]),
      "GET /hr/training/requirements": answers.requirements([]),
      "GET /hr/training/lookups": { status: 403, body: { code: "forbidden", title: "No" } },
    });
    renderApp({ path: "/workforce/training/courses" });
    await screen.findByRole("table", { name: "Courses" });
    expect(screen.queryByRole("button", { name: "Add a course" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change Basic life support" })).toBeNull();
    expect(await screen.findByText("Nothing is mandatory yet.")).toBeTruthy();
  });
});

describe("Training due", () => {
  it("lists people with due training, filters in the body of a POST and pages by cursor", async () => {
    const row = (staff, c, status, over = {}) => ({ ...dueCourse(c, status, over), staff });
    const api = strictApi({
      "GET /auth/me": me(READ),
      "GET /hr/training/courses?includeInactive=false": answers.courses([courseOf(BLS), courseOf(FIRE)]),
      "GET /hr/training/lookups": { body: { designations: [], departments: [{ id: uuid("d1"), name: "Medicine" }] } },
      "POST /hr/training/due/search": (call) =>
        call.body.cursor === "c2"
          ? answers.due([row(CHETAN, FIRE, "EXPIRED")])
          : answers.due([row(ANITA, BLS, "DUE"), row(BINA, FIRE, "EXPIRING", { daysLeft: 12, validUntil: "2027-01-03" })], "c2"),
    });
    const { user } = renderApp({ path: "/workforce/training/due" });
    const table = await screen.findByRole("table", { name: "Training due" });
    expect(table.textContent).toContain("Zq Anita Rawat (EMP-9001)");
    expect(table.textContent).toContain("Not done");
    expect(table.textContent).toContain("Expires in 12 days");
    expect(api.to("POST", "/hr/training/due/search")[0].body).toEqual({});
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(screen.getByRole("table", { name: "Training due" }).textContent).toContain("Zq Chetan Bisht"));
    await user.selectOptions(screen.getByLabelText("Status"), "EXPIRED");
    await waitFor(() => expect(api.to("POST", "/hr/training/due/search").some((c) => c.body.status === "EXPIRED")).toBe(true));
    api.check();
  });
});

describe("the Training card of the staff page", () => {
  const record = adminStaff({ id: adminUuid("5a1") });
  const training = (youCan = true) =>
    answers.staffTraining({
      staff: { ...ANITA, id: record.id },
      due: [dueCourse(BLS, "EXPIRING", { daysLeft: 20, validUntil: "2027-01-11" }), dueCourse(FIRE, "DUE")],
      completions: [completionOf(), completionOf({ id: uuid("d02"), source: "EXTERNAL", issuer: "Zq Institute", certificateNo: "C-77", voided: true, voidReason: "Wrong person" })],
      sessions: [{ session: sessionBase(), attendance: "NOT_MARKED", result: null }],
      youCan: { recordCertificate: youCan },
    });
  const reads = (extra = {}) => ({ ...adminReads({ staffRecord: record }), "GET /auth/me": me(["hr.staff.read", ...MANAGE]), [`GET /hr/staff/${record.id}/training`]: training(), ...extra });

  it("shows the due list, the completions (a voided one marked) and the booked sessions, and records a certificate", async () => {
    const api = (await import("../../../test/render.jsx")).mockApi({ ...reads(), "POST /hr/training/completions": answers.completion(completionOf({ id: uuid("d03"), source: "EXTERNAL" }), 201), "GET /hr/training/courses?includeInactive=false": answers.courses([courseOf(BLS), courseOf(FIRE)]) });
    const { user } = renderApp({ path: `/admin/staff/${record.id}` });
    const card = await screen.findByLabelText("Training");
    await within(card).findByRole("table", { name: "Mandatory courses" });
    expect(card.textContent).toContain("Expires in 20 days");
    expect(card.textContent).toContain("Voided");
    expect(card.textContent).toContain("Certificate from Zq Institute, number C-77");
    expect(within(card).getByRole("table", { name: "Booked sessions" }).textContent).toContain("Zq Seminar Hall");
    await user.click(within(card).getByRole("button", { name: "Record a certificate" }));
    const dialog = await screen.findByRole("dialog", { name: "Record a certificate" });
    await within(dialog).findByRole("option", { name: "Fire safety" });
    await user.selectOptions(within(dialog).getByLabelText(/^Course/), uuid("c02"));
    await user.type(within(dialog).getByLabelText(/^Completed on/), "2026-12-01");
    await user.type(within(dialog).getByLabelText(/^Issued by/), "Zq Institute");
    await user.type(within(dialog).getByLabelText(/^Certificate number/), "C-99");
    await user.click(within(dialog).getByRole("button", { name: "Record certificate" }));
    await waitFor(() => expect(api.to("POST", "/hr/training/completions")).toHaveLength(1));
    const [post] = api.to("POST", "/hr/training/completions");
    expect(post.body).toEqual({ staffId: record.id, courseId: uuid("c02"), completedOn: "2026-12-01", issuer: "Zq Institute", certificateNo: "C-99" });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(post.path).not.toContain("Zq");
  });

  it("voids a wrong completion with a reason", async () => {
    const api = (await import("../../../test/render.jsx")).mockApi({ ...reads(), [`POST /hr/training/completions/${uuid("d01")}/void`]: answers.completion(completionOf({ voided: true, voidReason: "Wrong person here" })) });
    const { user } = renderApp({ path: `/admin/staff/${record.id}` });
    const card = await screen.findByLabelText("Training");
    await user.click(await within(card).findByRole("button", { name: /^Void Basic life support/ }));
    const dialog = await screen.findByRole("dialog", { name: "Void this completion?" });
    await user.type(within(dialog).getByLabelText(/^Reason/), "Wrong person here");
    await user.click(within(dialog).getByRole("button", { name: "Void completion" }));
    await waitFor(() => expect(api.to("POST", `/hr/training/completions/${uuid("d01")}/void`)[0].body).toEqual({ reason: "Wrong person here" }));
  });

  it("is not shown without hr.training.read, and offers no certificate on the user's own record", async () => {
    const mock = (await import("../../../test/render.jsx")).mockApi;
    const noRead = mock({ ...adminReads({ staffRecord: record }), "GET /auth/me": me(["hr.staff.read"]) });
    const first = renderApp({ path: `/admin/staff/${record.id}` });
    await screen.findByRole("heading", { level: 2, name: record.fullName });
    expect(screen.queryByLabelText("Training")).toBeNull();
    expect(noRead.calls.some((c) => c.path.endsWith("/training"))).toBe(false);
    first.unmount();
    mock({ ...reads(), "GET /auth/me": me(["hr.staff.read", ...MANAGE], { staffId: record.id }) });
    renderApp({ path: `/admin/staff/${record.id}` });
    const card = await screen.findByLabelText("Training");
    await within(card).findByRole("table", { name: "Mandatory courses" });
    expect(within(card).queryByRole("button", { name: "Record a certificate" })).toBeNull();
    expect(within(card).queryByRole("button", { name: /^Void/ })).toBeNull();
  });
});

describe("My training", () => {
  const mine = () => answers.staffTraining({ staff: ANITA, due: [dueCourse(FIRE, "CURRENT")], completions: [completionOf()], sessions: [], youCan: { recordCertificate: false } });

  it("shows my courses, completions and sessions with no action, asked without a staff id", async () => {
    const api = strictApi({ "GET /auth/me": me([], { staffId: ANITA.id }), "GET /hr/me/training": mine() });
    renderApp({ path: "/workforce/my-training" });
    await screen.findByRole("heading", { level: 2, name: "My training" });
    expect((await screen.findByRole("table", { name: "Mandatory courses" })).textContent).toContain("Fire safety");
    expect(screen.queryByRole("button", { name: "Record a certificate" })).toBeNull();
    expect(api.to("GET", "/hr/me/training")).toHaveLength(1);
    api.check();
  });

  it("tells a login with no staff record, and asks for nothing", async () => {
    const api = strictApi({ "GET /auth/me": me([], { staffId: null }) });
    renderApp({ path: "/workforce/my-training" });
    expect(await screen.findByText(/not linked to a staff record/)).toBeTruthy();
    expect(api.calls.some((c) => c.path.includes("training"))).toBe(false);
  });

  it("is in the user menu of a login with a staff record only", async () => {
    strictApi({ "GET /auth/me": me([], { staffId: ANITA.id }) });
    const first = renderApp({ path: "/" });
    await first.user.click(await screen.findByRole("button", { name: /Test Clerk/ }));
    expect(await screen.findByRole("menuitem", { name: "My training" })).toBeTruthy();
    first.unmount();
    strictApi({ "GET /auth/me": me([], { staffId: null }) });
    const second = renderApp({ path: "/" });
    await second.user.click(await screen.findByRole("button", { name: /Test Clerk/ }));
    await screen.findByRole("menuitem", { name: "Security" });
    expect(screen.queryByRole("menuitem", { name: "My training" })).toBeNull();
  });
});

describe("the navbar", () => {
  it("offers the three training places to a reader of training", async () => {
    strictApi({ "GET /auth/me": me(READ) });
    renderApp({ path: "/" });
    const nav = await screen.findByRole("navigation", { name: /main/i }).catch(() => null);
    const root = nav ?? document.body;
    for (const name of ["Training calendar", "Training due", "Courses"]) expect(await within(root).findByRole("link", { name })).toBeTruthy();
    expect(addDays("2026-12-22", 1)).toBe("2026-12-23");
  });
});
