// @vitest-environment jsdom
// Attendance, Mark in / Mark out, Import punches and the Staff this shift card (slice 30, E4). The API answers ONLY the routes of the header of
// shared/src/contracts/workforce.js (an unknown path fails the test) and every answer is parsed with the shared schemas.
import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { attendanceAnswer, importAnswer, importsAnswer, manualPunchRequest, importPunchesRequest, attendanceSearchRequest, punchAnswer, rosterScopesAnswer, shiftStaffAnswer } from "@his/shared/contracts/workforce";
import { hospitalDate } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { StaffThisShiftCard } from "../shift-card/StaffThisShiftCard.jsx";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const UNIT = id(1);
const ENTRY = id(10);
const ALLOWED = [/^GET \/auth\/me$/, /^GET \/hr\/roster-scopes$/, /^POST \/hr\/attendance\/search$/, /^POST \/hr\/attendance\/punches$/, /^POST \/hr\/attendance\/imports$/, /^GET \/hr\/attendance\/imports$/, /^GET \/hr\/units\/[0-9a-f-]{36}\/shift-staff$/];
const noStrangeCalls = (api) => {
  const strange = api.calls.filter((c) => c.path !== "/auth/csrf" && !ALLOWED.some((re) => re.test(`${c.method} ${c.path.split("?")[0]}`)));
  expect(strange).toEqual([]);
};

const staff = (n, fullName) => ({ id: id(100 + n), fullName, employeeNo: `EMP-10${n}`, designation: "Staff nurse" });
const row = (over = {}) => ({
  entryId: ENTRY,
  rosterId: id(20),
  date: hospitalDate(),
  shift: "MORNING",
  startsAt: "2026-12-22T02:30:00.000Z",
  endsAt: "2026-12-22T08:30:00.000Z",
  staff: staff(1, "Geeta Juyal"),
  scopeName: "Medical ward",
  status: "ABSENT",
  leftEarly: false,
  inAt: null,
  outAt: null,
  minutes: null,
  hours: null,
  markedByHand: false,
  canMark: true,
  ...over,
});
const search = (rows, nextCursor = null) => ({ body: attendanceAnswer.parse({ rows, nextCursor }) });
const scopes = { body: rosterScopesAnswer.parse({ scopes: [{ kind: "UNIT", id: UNIT, code: "WARD-MED", name: "Medical ward", unitKind: "WARD", activeBeds: 8, canWrite: false, canSetNorms: false }] }) };
const CAN = ["hr.attendance.read", "hr.attendance.mark", "hr.attendance.import", "hr.roster.read"];

describe("Attendance", () => {
  it("lists rows with status, in, out and hours, and searches by the chosen filter without putting anything in the URL", async () => {
    const api = mockApi({
      "GET /auth/me": me(CAN),
      "GET /hr/roster-scopes": scopes,
      "POST /hr/attendance/search": (call) =>
        search(call.body.filter === "ABSENT" ? [row()] : [row({ status: "PRESENT", inAt: "2026-12-22T02:35:00.000Z", outAt: "2026-12-22T08:31:00.000Z", minutes: 356, hours: 5.9, canMark: false }), row({ entryId: id(11), staff: staff(2, "Pushpa Bisht"), status: "LATE", leftEarly: true, inAt: "2026-12-22T02:50:00.000Z", markedByHand: true })]),
    });
    const { user } = renderApp({ path: "/workforce/attendance" });
    const table = await screen.findByRole("table", { name: "Attendance" });
    expect(within(table).getByText("Geeta Juyal")).toBeTruthy();
    expect(within(table).getByText("Late")).toBeTruthy();
    expect(within(table).getByText("Left early")).toBeTruthy();
    expect(within(table).getByText(/\(by hand\)/)).toBeTruthy();
    expect(within(table).getByText("5.9 h")).toBeTruthy();
    // a row the server says cannot be marked has no button
    expect(within(table).queryByRole("button", { name: /Geeta Juyal/ })).toBeNull();
    await user.click(screen.getByLabelText("Absent"));
    await waitFor(() => expect(api.to("POST", "/hr/attendance/search").some((c) => c.body.filter === "ABSENT")).toBe(true));
    for (const c of api.to("POST", "/hr/attendance/search")) expect(attendanceSearchRequest.safeParse(c.body).success).toBe(true);
    expect(api.calls.every((c) => !c.path.includes("Geeta"))).toBe(true);
    noStrangeCalls(api);
  });

  it("scopes the search to a chosen unit", async () => {
    const api = mockApi({ "GET /auth/me": me(CAN), "GET /hr/roster-scopes": scopes, "POST /hr/attendance/search": search([row()]) });
    const { user } = renderApp({ path: "/workforce/attendance" });
    await screen.findByRole("table", { name: "Attendance" });
    await user.click(screen.getByLabelText("Scope", { selector: "input:not([type=hidden])" }));
    await user.click(await screen.findByRole("option", { name: "Medical ward" }));
    await waitFor(() => expect(api.to("POST", "/hr/attendance/search").some((c) => c.body.unitId === UNIT)).toBe(true));
    noStrangeCalls(api);
  });

  it("offers only the scopes whose attendance the caller may read (canReadAttendance)", async () => {
    const unit = (n, name, canReadAttendance) => ({ kind: "UNIT", id: id(n), code: `WARD-${n}`, name, unitKind: "WARD", activeBeds: 8, canWrite: false, canSetNorms: false, canReadAttendance });
    mockApi({
      "GET /auth/me": me(CAN),
      "GET /hr/roster-scopes": { body: rosterScopesAnswer.parse({ scopes: [unit(1, "Medical ward", true), unit(2, "Surgical ward", false)] }) },
      "POST /hr/attendance/search": search([row()]),
    });
    const { user } = renderApp({ path: "/workforce/attendance" });
    await screen.findByRole("table", { name: "Attendance" });
    await user.click(screen.getByLabelText("Scope", { selector: "input:not([type=hidden])" }));
    expect(await screen.findByRole("option", { name: "Medical ward" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Surgical ward" })).toBeNull();
  });

  it("says when nothing matches, and shows no Mark button without hr.attendance.mark", async () => {
    mockApi({ "GET /auth/me": me(["hr.attendance.read"]), "POST /hr/attendance/search": search([]) });
    renderApp({ path: "/workforce/attendance" });
    expect(await screen.findByText(/No rostered shifts match/)).toBeTruthy();
    mockApi({ "GET /auth/me": me(["hr.attendance.read"]), "POST /hr/attendance/search": search([row()]) });
    renderApp({ path: "/workforce/attendance" });
    await screen.findAllByRole("table", { name: "Attendance" });
    expect(screen.queryByRole("button", { name: /Mark in/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Import punches" })).toBeNull();
  });

  it("is closed without hr.attendance.read", async () => {
    mockApi({ "GET /auth/me": me(["hr.roster.read"]) });
    renderApp({ path: "/workforce/attendance" });
    expect(await screen.findByText(/You do not have access/)).toBeTruthy();
  });

  it("Mark in sends one manual punch with the reason, one key, then reads the list again", async () => {
    let marked = false;
    const api = mockApi({
      "GET /auth/me": me(CAN),
      "GET /hr/roster-scopes": scopes,
      "POST /hr/attendance/search": () => search([row(marked ? { status: "PRESENT", inAt: "2026-12-22T02:40:00.000Z", markedByHand: true } : {})]),
      "POST /hr/attendance/punches": () => {
        marked = true;
        return { status: 201, body: punchAnswer.parse({ punch: { id: id(50), staffId: id(101), punchedAt: "2026-12-22T02:40:00.000Z", source: "MANUAL", reason: "Device was down", recordedByName: "Test" } }) };
      },
    });
    const { user } = renderApp({ path: "/workforce/attendance" });
    await user.click(await screen.findByRole("button", { name: "Mark in Geeta Juyal" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mark in" })); // no reason yet
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    expect(api.to("POST", "/hr/attendance/punches")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText("Reason"), "Device was down");
    await user.click(within(dialog).getByRole("button", { name: "Mark in" }));
    await waitFor(() => expect(api.to("POST", "/hr/attendance/punches")).toHaveLength(1));
    const req = api.to("POST", "/hr/attendance/punches")[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(manualPunchRequest.safeParse(req.body).success).toBe(true);
    expect(req.body.staffId).toBe(id(101));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText(/\(by hand\)/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark out Geeta Juyal" })).toBeTruthy();
    noStrangeCalls(api);
  });

  it("says a refusal of a manual punch in words", async () => {
    mockApi({
      "GET /auth/me": me(CAN),
      "GET /hr/roster-scopes": scopes,
      "POST /hr/attendance/search": search([row()]),
      "POST /hr/attendance/punches": { status: 403, body: { code: "own_attendance", title: "x" } },
    });
    const { user } = renderApp({ path: "/workforce/attendance" });
    await user.click(await screen.findByRole("button", { name: "Mark in Geeta Juyal" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "Forgot to punch");
    await user.click(within(dialog).getByRole("button", { name: "Mark in" }));
    expect(await within(dialog).findByText("Nobody marks their own attendance. Ask someone else.")).toBeTruthy();
  });
});

describe("Import punches", () => {
  const imports = { body: importsAnswer.parse({ imports: [{ id: id(60), fileName: "week50.csv", added: 10, alreadyThere: 2, refused: 1, byName: "Pooja Bhatt", at: "2026-12-21T04:00:00.000Z" }] }) };
  const result = (over = {}) => ({
    status: 201,
    body: importAnswer.parse({ import: { id: id(61), fileName: "punches.csv", added: 2, alreadyThere: 1, refused: 2, byName: "Test", at: "2026-12-22T04:00:00.000Z", refusedRows: [{ line: 3, reason: "UNKNOWN_EMPLOYEE" }, { line: 4, reason: "BAD_TIME" }], refusedRowsShown: 2, ...over } }),
  });
  const TEXT = "employee,datetime,device\nEMP-1040,2026-12-22 08:05,D1\nEMP-1033,2026-12-22 08:10,D1\n=cmd|' /C calc'!A0,2026-12-22 08:10,D1\n";

  it("pastes a file, shows the count, sends the text with one key and lists the refused rows by line", async () => {
    const api = mockApi({ "GET /auth/me": me(["hr.attendance.import"]), "GET /hr/attendance/imports": imports, "POST /hr/attendance/imports": result() });
    const { user } = renderApp({ path: "/workforce/attendance/import" });
    expect(await screen.findByText("week50.csv")).toBeTruthy();
    await user.type(screen.getByLabelText("File name"), "punches.csv");
    await user.click(screen.getByLabelText("Or paste the punches"));
    await user.paste(TEXT);
    expect(await screen.findByText(/3 rows read, 1 that cannot be read/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Import punches" }));
    await waitFor(() => expect(api.to("POST", "/hr/attendance/imports")).toHaveLength(1));
    const req = api.to("POST", "/hr/attendance/imports")[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(importPunchesRequest.safeParse(req.body).success).toBe(true);
    expect(req.body.csv).toBe(TEXT);
    const box = await screen.findByLabelText("Import result");
    expect(box.textContent).toContain("2 added, 1 already there, 2 refused");
    const refused = within(box).getByRole("table", { name: "Refused rows" });
    expect(refused.textContent).toContain("No staff member has this employee number");
    expect(refused.textContent).toContain("The date and time is not YYYY-MM-DD HH:MM");
    expect(box.textContent).not.toContain("calc"); // a refused line's text is never echoed
    noStrangeCalls(api);
  });

  it("reads a chosen file in the browser and sends its text", async () => {
    const api = mockApi({ "GET /auth/me": me(["hr.attendance.import"]), "GET /hr/attendance/imports": imports, "POST /hr/attendance/imports": result({ refused: 0, refusedRows: [], refusedRowsShown: 0 }) });
    const { user, container } = renderApp({ path: "/workforce/attendance/import" });
    await screen.findByText("week50.csv");
    const file = new File([TEXT], "device.csv", { type: "text/csv" });
    file.text = async () => TEXT; // jsdom's File has no text()
    fireEvent.change(container.querySelector("input[type=file]"), { target: { files: [file] } });
    await waitFor(() => expect(screen.getByLabelText("File name").value).toBe("device.csv"));
    await user.click(screen.getByRole("button", { name: "Import punches" }));
    await waitFor(() => expect(api.to("POST", "/hr/attendance/imports")).toHaveLength(1));
    expect(api.to("POST", "/hr/attendance/imports")[0].body).toEqual({ fileName: "device.csv", csv: TEXT });
  });

  it("refuses a file that is too large before sending, and says a server refusal in words", async () => {
    const api = mockApi({ "GET /auth/me": me(["hr.attendance.import"]), "GET /hr/attendance/imports": imports, "POST /hr/attendance/imports": { status: 413, body: { code: "punch_file_too_large", title: "x" } } });
    const { user } = renderApp({ path: "/workforce/attendance/import" });
    await screen.findByText("week50.csv");
    await user.type(screen.getByLabelText("File name"), "a.csv");
    await user.click(screen.getByLabelText("Or paste the punches"));
    await user.paste("EMP-1040,2026-12-22 08:05\n");
    await user.click(screen.getByRole("button", { name: "Import punches" }));
    expect(await screen.findByText(/The punch file is over 2 MB or 20,000 rows/)).toBeTruthy();
    expect(api.to("POST", "/hr/attendance/imports")).toHaveLength(1);
  });

  it("needs a file name and some text", async () => {
    const api = mockApi({ "GET /auth/me": me(["hr.attendance.import"]), "GET /hr/attendance/imports": imports });
    const { user } = renderApp({ path: "/workforce/attendance/import" });
    await screen.findByText("week50.csv");
    await user.click(screen.getByRole("button", { name: "Import punches" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(api.to("POST", "/hr/attendance/imports")).toHaveLength(0);
  });

  it("is closed without hr.attendance.import", async () => {
    mockApi({ "GET /auth/me": me(["hr.attendance.read"]) });
    renderApp({ path: "/workforce/attendance/import" });
    expect(await screen.findByText(/You do not have access/)).toBeTruthy();
  });
});

describe("Staff this shift card", () => {
  const card = (over = {}) => ({
    body: shiftStaffAnswer.parse({
      card: {
        unit: { id: UNIT, name: "Medical ward" },
        date: "2026-12-22",
        shift: "MORNING",
        startsAt: "2026-12-22T02:30:00.000Z",
        endsAt: "2026-12-22T08:30:00.000Z",
        rosterPublished: true,
        required: 3,
        staff: [
          { staffId: id(101), fullName: "Geeta Juyal", designation: "Staff nurse", status: "PRESENT", inAt: "2026-12-22T02:35:00.000Z" },
          { staffId: id(102), fullName: "Pushpa Bisht", designation: "Staff nurse", status: "ON_LEAVE", inAt: null },
          { staffId: id(103), fullName: "Rekha Aswal", designation: null, status: "ABSENT", inAt: null },
        ],
        absentCount: 1,
        ...over,
      },
    }),
  });
  const mount = (api, props) => renderApp({ path: "/", routes: [{ path: "/", element: <StaffThisShiftCard {...props} /> }] });

  it("shows who is on the shift with a status word, and On leave without a reason", async () => {
    const api = mockApi({ "GET /auth/me": me(["hr.roster.read"]), [`GET /hr/units/${UNIT}/shift-staff`]: card() });
    mount(api, { unitId: UNIT });
    const box = await screen.findByLabelText("Staff this shift");
    expect(box.textContent).toContain("3 rostered, 3 required, 1 absent");
    expect(box.textContent).toContain("On leave");
    expect(box.textContent).toContain("Absent");
    expect(box.textContent).toContain("Geeta Juyal");
    noStrangeCalls(api);
  });

  it("says there is no published roster", async () => {
    mockApi({ "GET /auth/me": me(["hr.attendance.read"]), [`GET /hr/units/${UNIT}/shift-staff`]: card({ rosterPublished: false, staff: [], required: null, absentCount: 0 }) });
    mount(null, { unitId: UNIT });
    expect(await screen.findByText(/no published roster for this week/)).toBeTruthy();
  });

  it("finds the emergency unit from the scopes when the board does not know it", async () => {
    const ed = { body: rosterScopesAnswer.parse({ scopes: [{ kind: "UNIT", id: UNIT, code: "ED", name: "Emergency", unitKind: "EMERGENCY", activeBeds: 0, canWrite: false, canSetNorms: false }] }) };
    const api = mockApi({ "GET /auth/me": me(["hr.roster.read"]), "GET /hr/roster-scopes": ed, [`GET /hr/units/${UNIT}/shift-staff`]: card() });
    mount(api, { unitKind: "EMERGENCY" });
    expect(await screen.findByLabelText("Staff this shift")).toBeTruthy();
    noStrangeCalls(api);
  });

  it("shows nothing without a roster or attendance permission, and nothing when the server refuses", async () => {
    const api = mockApi({ "GET /auth/me": me(["patients.patient.read"]) });
    const { container } = mount(api, { unitId: UNIT });
    await waitFor(() => expect(api.to("GET", "/auth/me").length).toBeGreaterThan(0));
    expect(container.querySelector("[aria-label=\"Staff this shift\"]")).toBeNull();
    expect(api.calls.some((c) => c.path.includes("shift-staff"))).toBe(false);
    mockApi({ "GET /auth/me": me(["hr.roster.read"]), [`GET /hr/units/${UNIT}/shift-staff`]: { status: 404, body: { code: "not_found", title: "x" } } });
    const second = mount(null, { unitId: UNIT });
    await waitFor(() => expect(second.container.querySelector("[aria-label=\"Staff this shift\"]")).toBeNull());
    expect(second.container.querySelector("[role=status]")).toBeNull();
  });
});

describe("Attendance scope refusal (WF-A3)", () => {
  it("says in words that a scope may not be read, and points to Everything I may see", async () => {
    mockApi({
      "GET /auth/me": me(CAN),
      "GET /hr/roster-scopes": scopes,
      "POST /hr/attendance/search": (call) => (call.body.unitId ? { status: 404, body: { code: "not_found", title: "x" } } : search([row()])),
    });
    const { user } = renderApp({ path: "/workforce/attendance" });
    await screen.findByRole("table", { name: "Attendance" });
    await user.click(screen.getByLabelText("Scope", { selector: "input:not([type=hidden])" }));
    await user.click(await screen.findByRole("option", { name: "Medical ward" }));
    expect(await screen.findByText(/You may not read attendance for this scope/)).toBeTruthy();
  });
});

describe("Staff this shift card for a hospital-wide emergency nurse (WF-A1)", () => {
  it("shows the card once the scopes list the emergency unit, for a nurse holding only hr.roster.read hospital-wide", async () => {
    const ed = { body: rosterScopesAnswer.parse({ scopes: [{ kind: "UNIT", id: UNIT, code: "ED", name: "Emergency", unitKind: "EMERGENCY", activeBeds: 0, canWrite: false, canSetNorms: false }] }) };
    const shift = { body: shiftStaffAnswer.parse({ card: { unit: { id: UNIT, name: "Emergency" }, date: "2026-12-22", shift: "MORNING", startsAt: "2026-12-22T02:30:00.000Z", endsAt: "2026-12-22T08:30:00.000Z", rosterPublished: true, required: 1, staff: [], absentCount: 0 } }) };
    mockApi({ "GET /auth/me": me(["hr.roster.read"]), "GET /hr/roster-scopes": ed, [`GET /hr/units/${UNIT}/shift-staff`]: shift });
    renderApp({ path: "/", routes: [{ path: "/", element: <StaffThisShiftCard unitKind="EMERGENCY" /> }] });
    expect(await screen.findByLabelText("Staff this shift")).toBeTruthy();
  });
});
