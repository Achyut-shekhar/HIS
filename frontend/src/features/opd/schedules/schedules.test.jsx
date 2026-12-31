// @vitest-environment jsdom
// Doctor schedules: the read-only view for readers, and the coordinator's
// changes (add a session, end a session, add and withdraw unavailability) each
// with the impact warning before anything is sent. The API is faked at fetch;
// every body sent is checked against the shared request schema.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { addSessionRequest, addUnavailableRequest, endSessionRequest, impactRequest, withdrawUnavailableRequest } from "@his/shared/contracts/appointments";
import { addDays, hospitalDate } from "@his/shared/dates";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { DR_ONE, DR_TWO, MEDICINE, OPTIONS, SURGERY, UUID_V4, uuid } from "../test-fixtures.js";
import { impactWords } from "./words.js";

const TODAY = hospitalDate();
const READ = ["opd.schedule.read"];
const MANAGE = ["opd.schedule.read", "opd.schedule.manage", "opd.appointment.read"];

const SESSION = {
  id: uuid("51"),
  doctor: { staffId: DR_ONE.staffId, fullName: DR_ONE.fullName },
  department: { id: MEDICINE.id, name: MEDICINE.name },
  weekday: 1,
  start: "09:00",
  end: "13:00",
  slotMinutes: 15,
  perSlot: 2,
  slotCount: 16,
  validFrom: "2026-12-01",
  validTo: null,
  version: 3,
};
const OTHER_SESSION = { ...SESSION, id: uuid("52"), doctor: { staffId: DR_TWO.staffId, fullName: DR_TWO.fullName }, department: { id: SURGERY.id, name: SURGERY.name }, weekday: 3, start: "15:00", end: "17:00", perSlot: 1, slotCount: 8 };
const UNAVAILABLE = { id: uuid("61"), doctor: { staffId: DR_ONE.staffId, fullName: DR_ONE.fullName }, date: addDays(TODAY, 2), from: null, to: null, reason: "Conference", version: 1, withdrawnAt: null };
const PART_DAY = { ...UNAVAILABLE, id: uuid("62"), doctor: { staffId: DR_TWO.staffId, fullName: DR_TWO.fullName }, from: "14:00", to: "16:00", reason: "Operation list" };

function open(extra = {}, codes = MANAGE) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    "GET /opd/schedules": { body: { sessions: [SESSION, OTHER_SESSION], unavailable: [UNAVAILABLE, PART_DAY] } },
    "GET /opd/departments": { body: { departments: [MEDICINE, SURGERY] } },
    [`GET /opd/departments/${MEDICINE.id}/options`]: { body: OPTIONS },
    ...extra,
  });
  return { api, ...renderApp({ path: "/opd/schedules" }) };
}

describe("impactWords", () => {
  it("says how many booked appointments will need rebooking", () => {
    expect(impactWords(0)).toBe("No booked appointment is affected.");
    expect(impactWords(1)).toBe("1 booked appointment will need rebooking.");
    expect(impactWords(2)).toBe("2 booked appointments will need rebooking.");
    expect(impactWords(undefined)).toMatch(/could not be read/);
  });
});

describe("Doctor schedules (reader)", () => {
  it("lists the sessions and the unavailability, with no change buttons", async () => {
    const { api } = open({}, READ);
    const sessions = await screen.findByRole("table", { name: "Sessions" });
    const rows = within(sessions).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain(DR_ONE.fullName);
    expect(rows[0].textContent).toContain("Monday");
    expect(rows[0].textContent).toContain("09:00 to 13:00");
    expect(rows[0].textContent).toContain("16 of 15 minutes");
    expect(rows[0].textContent).toContain("2 patients per slot");
    expect(rows[0].textContent).toContain("No end date");
    expect(rows[1].textContent).toContain("1 patient per slot");
    const away = within(screen.getByRole("table", { name: "Not available" }));
    expect(away.getByText("Whole day")).toBeTruthy();
    expect(away.getByText("14:00 to 16:00")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a session" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add unavailability" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^End session/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Withdraw/ })).toBeNull();
    expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("narrows the lists by department and doctor from what was read", async () => {
    const { user } = open({}, READ);
    await screen.findByRole("table", { name: "Sessions" });
    await user.selectOptions(screen.getByLabelText("Department"), "Surgery");
    const rows = within(screen.getByRole("table", { name: "Sessions" })).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain(DR_TWO.fullName);
    expect(within(screen.getByRole("table", { name: "Not available" })).getAllByRole("row").slice(1)).toHaveLength(1);
  });

  it("is not open to a user without opd.schedule.read", async () => {
    open({}, ["opd.appointment.read"]);
    await waitFor(() => expect(screen.queryByRole("table", { name: "Sessions" })).toBeNull());
  });
});

describe("Doctor schedules (coordinator)", () => {
  it("ends a session: asks the impact first, shows the warning, then sends the end with the version", async () => {
    const { user, api } = open({
      "POST /opd/schedules/impact": { body: { affected: 2 } },
      [`POST /opd/schedules/sessions/${SESSION.id}/end`]: { body: { session: { ...SESSION, validTo: TODAY }, affected: 2 } },
    });
    await user.click(await screen.findByRole("button", { name: /^End session of Dr Zqone Kxw on Monday/ }));
    const dialog = await screen.findByRole("dialog");
    const last = addDays(TODAY, 3);
    await user.type(within(dialog).getByLabelText(/^Last day of the session/), last);
    await user.click(within(dialog).getByRole("button", { name: "Check and continue" }));
    expect(await within(dialog).findByText("2 booked appointments will need rebooking.", { exact: false })).toBeTruthy();
    // Nothing was ended yet: only the dry run was sent.
    expect(api.calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual(["/opd/schedules/impact"]);
    expect(impactRequest.safeParse(api.to("POST", "/opd/schedules/impact")[0].body).success).toBe(true);
    expect(api.to("POST", "/opd/schedules/impact")[0].body).toEqual({ kind: "END_SESSION", sessionId: SESSION.id, lastDate: last });
    await user.click(within(dialog).getByRole("button", { name: "End session" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const [end] = api.to("POST", `/opd/schedules/sessions/${SESSION.id}/end`);
    expect(endSessionRequest.safeParse(end.body).success).toBe(true);
    expect(end.body).toEqual({ lastDate: last, version: 3 });
  });

  it("going back from the warning sends nothing; a refused end says why in words", async () => {
    const { user, api } = open({
      "POST /opd/schedules/impact": { body: { affected: 0 } },
      [`POST /opd/schedules/sessions/${SESSION.id}/end`]: json(409, { code: "schedule_stale", title: "Stale" }),
    });
    await user.click(await screen.findByRole("button", { name: /^End session of Dr Zqone Kxw/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Last day of the session/), addDays(TODAY, 1));
    await user.click(within(dialog).getByRole("button", { name: "Check and continue" }));
    expect(await within(dialog).findByText("No booked appointment is affected.", { exact: false })).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Back" }));
    expect(within(dialog).getByLabelText(/^Last day of the session/)).toBeTruthy();
    expect(api.to("POST", `/opd/schedules/sessions/${SESSION.id}/end`)).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Check and continue" }));
    await user.click(await within(dialog).findByRole("button", { name: "End session" }));
    expect(await within(dialog).findByText(/already ended, was withdrawn or changed meanwhile/)).toBeTruthy();
  });

  it("an end date left empty is refused on the form before anything is sent", async () => {
    const { user, api } = open();
    await user.click(await screen.findByRole("button", { name: /^End session of Dr Zqone Kxw/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Check and continue" }));
    expect(await within(dialog).findByText("Enter a real date")).toBeTruthy();
    expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("adds unavailability for a whole day: impact warning first, then one POST with an Idempotency-Key and no times", async () => {
    const date = addDays(TODAY, 4);
    const { user, api } = open({
      "POST /opd/schedules/impact": { body: { affected: 1 } },
      "POST /opd/schedules/unavailable": { status: 201, body: { unavailable: { ...UNAVAILABLE, date }, affected: 1 } },
    });
    await user.click(await screen.findByRole("button", { name: "Add unavailability" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "Medicine" });
    await user.selectOptions(within(dialog).getByLabelText(/^Department/), "Medicine");
    await user.selectOptions(await within(dialog).findByLabelText(/^Doctor/), DR_ONE.fullName);
    await user.type(within(dialog).getByLabelText(/^Date/), date);
    await user.type(within(dialog).getByLabelText(/^Reason/), "Medical camp");
    await user.click(within(dialog).getByRole("button", { name: "Check and continue" }));
    expect(await within(dialog).findByText("1 booked appointment will need rebooking.", { exact: false })).toBeTruthy();
    expect(api.to("POST", "/opd/schedules/unavailable")).toHaveLength(0);
    const [dry] = api.to("POST", "/opd/schedules/impact");
    expect(impactRequest.safeParse(dry.body).success).toBe(true);
    expect(dry.body).toEqual({ kind: "UNAVAILABLE", doctorStaffId: DR_ONE.staffId, date });
    await user.click(within(dialog).getByRole("button", { name: "Add unavailability" }));
    await waitFor(() => expect(api.to("POST", "/opd/schedules/unavailable")).toHaveLength(1));
    const [post] = api.to("POST", "/opd/schedules/unavailable");
    expect(addUnavailableRequest.safeParse(post.body).success).toBe(true);
    expect(post.body).toEqual({ doctorStaffId: DR_ONE.staffId, date, reason: "Medical camp" });
    expect(post.headers["Idempotency-Key"]).toMatch(UUID_V4);
  });

  it("adds a session: validated against the contract, sent with an Idempotency-Key; an overlap is refused in words", async () => {
    const { user, api } = open({
      "POST /opd/schedules/sessions": [json(409, { code: "session_overlap", title: "Overlap" }), { status: 201, body: { session: SESSION } }],
    });
    await user.click(await screen.findByRole("button", { name: "Add a session" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "Medicine" });
    // Empty form: refused on the form.
    await user.click(within(dialog).getByRole("button", { name: "Add session" }));
    await waitFor(() => expect(within(dialog).getAllByText("Choose a weekday")).toHaveLength(2)); // the option and the error
    expect(api.to("POST", "/opd/schedules/sessions")).toHaveLength(0);

    await user.selectOptions(within(dialog).getByLabelText(/^Department/), "Medicine");
    await user.selectOptions(await within(dialog).findByLabelText(/^Doctor/), DR_ONE.fullName);
    await user.selectOptions(within(dialog).getByLabelText(/^Weekday/), "Tuesday");
    await user.type(within(dialog).getByLabelText(/^First day/), TODAY);
    await user.click(within(dialog).getByRole("button", { name: "Add session" }));
    expect(await within(dialog).findByText(/already has a session on that weekday/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Add session" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const posts = api.to("POST", "/opd/schedules/sessions");
    expect(posts).toHaveLength(2);
    expect(addSessionRequest.safeParse(posts[1].body).success).toBe(true);
    expect(posts[1].body).toEqual({ doctorStaffId: DR_ONE.staffId, departmentId: MEDICINE.id, weekday: 2, start: "09:00", end: "13:00", slotMinutes: 15, perSlot: 1, validFrom: TODAY });
    // The same attempt (same body) sent again carries the same key.
    expect(posts[1].headers["Idempotency-Key"]).toBe(posts[0].headers["Idempotency-Key"]);
    expect(posts[0].headers["Idempotency-Key"]).toMatch(UUID_V4);
  });

  it("a slot length that does not divide the session is refused on the form", async () => {
    const { user, api } = open();
    await user.click(await screen.findByRole("button", { name: "Add a session" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "Medicine" });
    await user.selectOptions(within(dialog).getByLabelText(/^Department/), "Medicine");
    await user.selectOptions(await within(dialog).findByLabelText(/^Doctor/), DR_ONE.fullName);
    await user.selectOptions(within(dialog).getByLabelText(/^Weekday/), "Monday");
    await user.type(within(dialog).getByLabelText(/^First day/), TODAY);
    const length = within(dialog).getByLabelText(/^Slot length/);
    await user.clear(length);
    await user.type(length, "25");
    await user.click(within(dialog).getByRole("button", { name: "Add session" }));
    expect(await within(dialog).findByText("The slot length must divide the session exactly")).toBeTruthy();
    expect(api.to("POST", "/opd/schedules/sessions")).toHaveLength(0);
  });

  it("withdraws an unavailability with its version", async () => {
    const { user, api } = open({ [`POST /opd/schedules/unavailable/${UNAVAILABLE.id}/withdraw`]: { body: { unavailable: { ...UNAVAILABLE, withdrawnAt: "2026-12-18T04:00:00.000Z" } } } });
    await user.click(await screen.findByRole("button", { name: /^Withdraw unavailability of Dr Zqone Kxw/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const [post] = api.to("POST", `/opd/schedules/unavailable/${UNAVAILABLE.id}/withdraw`);
    expect(withdrawUnavailableRequest.safeParse(post.body).success).toBe(true);
    expect(post.body).toEqual({ version: 1 });
  });
});

describe("Review fixes of the schedules screens", () => {
  it("End session is offered only on a session with no end date", async () => {
    const ending = { ...OTHER_SESSION, validTo: addDays(TODAY, 7) };
    open({ "GET /opd/schedules": { body: { sessions: [SESSION, ending], unavailable: [] } } });
    await screen.findByRole("table", { name: "Sessions" });
    expect(screen.getAllByRole("button", { name: /^End session of/ })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^End session of Dr Zqtwo/ })).toBeNull();
  });

  it("changing the doctor or department after a failed attempt sends a new Idempotency-Key", async () => {
    const { user, api } = open({
      "POST /opd/schedules/sessions": json(409, { code: "session_overlap", title: "Overlap" }),
    });
    await user.click(await screen.findByRole("button", { name: "Add a session" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "Medicine" });
    await user.selectOptions(within(dialog).getByLabelText(/^Department/), "Medicine");
    await user.selectOptions(await within(dialog).findByLabelText(/^Doctor/), DR_ONE.fullName);
    await user.selectOptions(within(dialog).getByLabelText(/^Weekday/), "Tuesday");
    await user.type(within(dialog).getByLabelText(/^First day/), TODAY);
    await user.click(within(dialog).getByRole("button", { name: "Add session" }));
    await within(dialog).findByText(/already has a session on that weekday/);
    await user.selectOptions(within(dialog).getByLabelText(/^Doctor/), "Choose a doctor");
    await user.selectOptions(within(dialog).getByLabelText(/^Doctor/), DR_ONE.fullName);
    await user.click(within(dialog).getByRole("button", { name: "Add session" }));
    await waitFor(() => expect(api.to("POST", "/opd/schedules/sessions")).toHaveLength(2));
    const posts = api.to("POST", "/opd/schedules/sessions");
    expect(posts[1].headers["Idempotency-Key"]).not.toBe(posts[0].headers["Idempotency-Key"]);
  });

  it("a schedule_stale refusal reads the schedules again", async () => {
    const { user, api } = open({
      "POST /opd/schedules/impact": { body: { affected: 0 } },
      [`POST /opd/schedules/sessions/${SESSION.id}/end`]: json(409, { code: "schedule_stale", title: "Stale" }),
    });
    await user.click(await screen.findByRole("button", { name: /^End session of Dr Zqone Kxw/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Last day of the session/), addDays(TODAY, 1));
    await user.click(within(dialog).getByRole("button", { name: "Check and continue" }));
    await user.click(await within(dialog).findByRole("button", { name: "End session" }));
    await within(dialog).findByText(/already ended, was withdrawn or changed meanwhile/);
    await waitFor(() => expect(api.to("GET", "/opd/schedules").length).toBeGreaterThan(1));
  });
});
