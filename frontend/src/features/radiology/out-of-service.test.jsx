// @vitest-environment jsdom
// A radiology machine out of service for a breakdown (slice 32): the calendar and the Machines page say so, mark the bookings still on the machine that must be
// moved to another, and offer no Book on it; the machine is not offered in the booking dialog; the server's machine_out_of_service refusal has words.
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { PROBLEM } from "@his/shared/problems";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { bookingsToMove } from "./calendar/CalendarPage.jsx";
import { machinesFor } from "./calendar/booking-form.js";
import { DESK, bookingCell, calendarAnswer, machine, uuid } from "./test-fixtures.js";
import { radiologyRefusalText } from "./words.js";

const SINCE = "2026-12-17T03:00:00.000Z";
const down = machine({ outOfServiceSince: SINCE });
const entry = (over = {}) => ({ ...calendarAnswer().machines[0], machine: down, ...over });

describe("bookingsToMove", () => {
  it("is every booked or checked-in study not over before the machine went out of service, and nothing for a machine in service", () => {
    const booked = bookingCell({ id: uuid("a1"), status: "BOOKED" });
    const checkedIn = bookingCell({ id: uuid("a2"), status: "CHECKED_IN" });
    const finished = bookingCell({ id: uuid("a3"), status: "FINISHED" });
    const cancelled = bookingCell({ id: uuid("a4"), status: "CANCELLED" });
    const earlier = bookingCell({ id: uuid("a5"), status: "BOOKED", startsAt: "2026-12-17T01:00:00.000Z", endsAt: "2026-12-17T01:20:00.000Z" });
    expect(bookingsToMove(entry({ bookings: [booked, checkedIn, finished, cancelled, earlier] })).map((b) => b.id)).toEqual([uuid("a1"), uuid("a2")]);
    expect(bookingsToMove({ ...entry({ bookings: [booked] }), machine: machine() })).toEqual([]);
  });
});

describe("the booking dialog's machines", () => {
  it("leaves out a machine that is out of service", () => {
    expect(machinesFor([down, machine({ id: uuid("d2"), code: "CT-2", name: "Zq CT two" })], "CT").map((m) => m.code)).toEqual(["CT-2"]);
  });
});

describe("Machine calendar, out of service", () => {
  it("marks the column, counts the bookings to move, flags each, and offers no Book", async () => {
    mockApi({
      "GET /auth/me": me(DESK),
      "POST /radiology/calendar": () => ({ body: calendarAnswer({ machines: [entry()] }) }),
      "GET /radiology/machines": { body: { machines: [down] } },
      "POST /radiology/to-book/search": { body: { items: [], nextCursor: null } },
    });
    renderApp({ path: "/radiology/calendar" });
    const column = await screen.findByLabelText("Zq CT scanner calendar");
    const alert = within(column).getByRole("status", { name: "Out of service" });
    expect(alert.textContent).toContain("Out of service since");
    expect(alert.textContent).toContain("1 booking on this day to move to another machine.");
    expect(within(column).getByRole("button", { name: /RD-2627-000001/ }).textContent).toContain("Move to another machine");
    expect(within(column).queryByRole("button", { name: /^Book / })).toBeNull();
  });
});

describe("Machines, out of service", () => {
  it("shows the Out of service badge and what to do", async () => {
    mockApi({
      "GET /auth/me": me(DESK),
      "GET /radiology/machines": { body: { machines: [down, machine({ id: uuid("d2"), code: "MRI-1", name: "Zq MRI", modality: "MRI" })] } },
      "POST /radiology/calendar": () => ({ body: calendarAnswer({ machines: [] }) }),
    });
    renderApp({ path: "/radiology/machines" });
    const card = await screen.findByLabelText("Zq CT scanner");
    expect(within(card).getByText("Out of service")).toBeTruthy();
    expect(within(card).getByRole("status", { name: "Zq CT scanner out of service" }).textContent).toContain("move each to another machine");
    expect(within(await screen.findByLabelText("Zq MRI")).queryByText("Out of service")).toBeNull();
  });
});

describe("words", () => {
  it("machine_out_of_service has words", () => {
    expect(radiologyRefusalText({ name: "ApiError", code: PROBLEM.MACHINE_OUT_OF_SERVICE, status: 409, message: "x" })).toContain("out of service");
  });
});
