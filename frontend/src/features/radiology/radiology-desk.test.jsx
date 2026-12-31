// @vitest-environment jsdom
// The radiology desk's screens: To book, the booking dialog (slot checks before
// sending, one Idempotency-Key, the slip), the machine calendar (columns, free
// time, downtime, machine hours, booking actions) and Machines. The fakes answer
// in the API's shapes (shared/src/contracts/radiology.js header comment).
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { addDays, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { DESK, ITEM_ID, MACHINE_ID, SLIP, UUID_V4, booking, bookingCell, calendarAnswer, downtime, machine, toBookItem, uuid } from "./test-fixtures.js";

const TOMORROW = addDays(hospitalDate(), 1);
const at = (date, hh, mm) => new Date(startOfHospitalDay(date).getTime() + (hh * 60 + mm) * 60_000).toISOString();
const TO_BOOK = "POST /radiology/to-book/search";

describe("To book", () => {
  const rows = [
    toBookItem({ priority: "URGENT" }),
    toBookItem({ orderItemId: uuid("e2"), serviceName: "Zq CT abdomen with contrast", usesContrast: true, state: "CONTRAST_CHECK", contrast: { status: "OK", creatinine: { value: 1, at: "2026-12-16T05:00:00.000Z" } } }),
    toBookItem({ orderItemId: uuid("e3"), serviceName: "Zq MRI brain", modality: "MRI", state: "WAITING_FOR_PAYMENT" }),
    toBookItem({ orderItemId: uuid("e4"), serviceName: "Zq X-ray knee", modality: "XRAY", cancelledBooking: { cancelledAt: "2026-12-17T05:00:00.000Z", reason: "Machine down" } }),
    toBookItem({ orderItemId: uuid("e5"), serviceName: "Zq USG abdomen", modality: "ULTRASOUND", missedBooking: { missedAt: "2026-12-16T05:00:00.000Z" } }),
  ];

  it("lists studies with the question, status words, contrast status, an earlier cancelled booking and a missed one; Book for every study that is paid, contrast studies included", async () => {
    mockApi({ "GET /auth/me": me(DESK), [TO_BOOK]: { body: { items: rows, nextCursor: null } } });
    renderApp({ path: "/radiology/to-book" });
    const table = await screen.findByRole("table", { name: "Studies to book" });
    expect(within(table).getByText("Urgent")).toBeTruthy();
    expect(within(table).getByText("Waiting for payment")).toBeTruthy();
    expect(within(table).getByText("Contrast: checked at Start")).toBeTruthy();
    expect(within(table).getByText(/Contrast: .*creatinine 1 mg\/dL/)).toBeTruthy();
    expect(within(table).getByText(/An earlier booking was cancelled: Machine down/)).toBeTruthy();
    expect(within(table).getByText("Did not come on 16 Dec 2026: book again")).toBeTruthy();
    expect(within(table).getAllByText("Headache for two weeks, rule out a mass").length).toBeGreaterThan(0);
    expect(within(table).getAllByRole("button", { name: /^Book / })).toHaveLength(4);
  });

  it("books: checks the hours before sending, sends the instant with one Idempotency-Key, then shows the accession number and the slip", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [TO_BOOK]: { body: { items: [toBookItem()], nextCursor: null } },
      "GET /radiology/machines": { body: { machines: [machine(), machine({ id: uuid("d2"), code: "MRI-1", name: "Zq MRI", modality: "MRI" }), machine({ id: uuid("d3"), code: "CT-2", name: "Zq old CT", active: false })] } },
      "POST /radiology/bookings": { status: 201, body: { booking: booking(), slip: SLIP } },
    });
    const { user } = renderApp({ path: "/radiology/to-book" });
    await user.click(await screen.findByRole("button", { name: /^Book Zq CT head/ }));
    const dialog = await screen.findByRole("dialog");
    // Only active machines of the study's kind are offered.
    await user.click(within(dialog).getByRole("combobox", { name: "Machine" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Zq CT scanner"]);
    await user.click(screen.getByRole("option", { name: "Zq CT scanner" }));
    fireEvent.change(within(dialog).getByLabelText("Date"), { target: { value: TOMORROW } });
    fireEvent.change(within(dialog).getByLabelText(/^Time/), { target: { value: "07:59" } });
    await user.click(within(dialog).getByRole("button", { name: "Book" }));
    expect(await within(dialog).findByText(/Studies start between 08:00 and 20:00/)).toBeTruthy();
    expect(api.to("POST", "/radiology/bookings")).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText(/^Time/), { target: { value: "10:20" } });
    await user.click(within(dialog).getByRole("button", { name: "Book" }));
    await waitFor(() => expect(api.to("POST", "/radiology/bookings")).toHaveLength(1));
    const req = api.to("POST", "/radiology/bookings")[0];
    expect(req.body).toEqual({ orderItemId: ITEM_ID, machineId: MACHINE_ID, startsAt: at(TOMORROW, 10, 20) });
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await within(dialog).findByText(/Booked:/)).toBeTruthy();
    expect(within(dialog).getAllByText("RD-2627-000001").length).toBeGreaterThan(0);
    expect(within(dialog).getByText(/Fast for 6 hours before the scan/)).toBeTruthy();
  });

  it("says in words that the slot was just taken", async () => {
    mockApi({
      "GET /auth/me": me(DESK),
      [TO_BOOK]: { body: { items: [toBookItem()], nextCursor: null } },
      "GET /radiology/machines": { body: { machines: [machine()] } },
      "POST /radiology/bookings": { status: 409, body: { code: "slot_taken", title: "Slot taken" } },
    });
    const { user } = renderApp({ path: "/radiology/to-book" });
    await user.click(await screen.findByRole("button", { name: /^Book Zq CT head/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: "Machine" }));
    await user.click(await screen.findByRole("option", { name: "Zq CT scanner" }));
    fireEvent.change(within(dialog).getByLabelText("Date"), { target: { value: TOMORROW } });
    fireEvent.change(within(dialog).getByLabelText(/^Time/), { target: { value: "10:20" } });
    await user.click(within(dialog).getByRole("button", { name: "Book" }));
    expect(await within(dialog).findByText("That time was just taken or is not free. Choose another time.")).toBeTruthy();
  });

  it("front office and the radiographer have no access to To book", async () => {
    mockApi({ "GET /auth/me": me(["radiology.study.perform"]) });
    renderApp({ path: "/radiology/to-book" });
    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
  });
});

describe("Machine calendar", () => {
  const routes = (extra = {}) => ({
    "GET /auth/me": me(DESK),
    "POST /radiology/calendar": () => ({ body: calendarAnswer() }),
    "GET /radiology/machines": { body: { machines: [machine()] } },
    [TO_BOOK]: { body: { items: [toBookItem()], nextCursor: null } },
    ...extra,
  });

  it("shows a column per machine in time order: free time, the booking with its accession number, downtime, machine hours", async () => {
    mockApi(routes());
    renderApp({ path: "/radiology/calendar" });
    const column = await screen.findByLabelText("Zq CT scanner calendar");
    expect(within(column).getByText("Machine hours: 1 h 20 min")).toBeTruthy();
    const day = within(column).getByRole("list", { name: "Zq CT scanner day" });
    const items = within(day).getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toHaveLength(4);
    expect(items[0]).toContain("Free 08:00 to 10:00");
    expect(items[1]).toContain("RD-2627-000001");
    expect(items[1]).toContain("Booked");
    expect(items[2]).toContain("Free 10:20 to 14:00");
    expect(items[3]).toContain("Down 14:00 to 18:00: Tube replacement");
  });

  it("selecting a free time opens the booking dialog at that time", async () => {
    // The free times are in the future (a past free time offers no Book); the past one below is hidden.
    const future = { ...calendarAnswer().machines[0], free: [{ startsAt: at(TOMORROW, 10, 20), endsAt: at(TOMORROW, 14, 0) }, { startsAt: at(addDays(hospitalDate(), -1), 8, 0), endsAt: at(addDays(hospitalDate(), -1), 10, 0) }] };
    mockApi(routes({ "POST /radiology/calendar": () => ({ body: calendarAnswer({ machines: [future] }) }) }));
    const { user } = renderApp({ path: "/radiology/calendar" });
    await screen.findByLabelText("Zq CT scanner calendar");
    expect(screen.queryByRole("button", { name: "Book Zq CT scanner from 08:00" })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Book Zq CT scanner from 10:20" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/^Time/).value).toBe("10:20");
  });

  it("a booking can be cancelled only with a reason, and sends the version", async () => {
    const api = mockApi(
      routes({ [`POST /radiology/bookings/${bookingCell().id}/cancel`]: { body: { booking: booking({ status: "CANCELLED", version: 2 }) } } }),
    );
    const { user } = renderApp({ path: "/radiology/calendar" });
    await user.click(await screen.findByRole("button", { name: /RD-2627-000001/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel booking" }));
    const form = within(dialog).getByRole("group", { name: "Cancel booking" });
    await user.click(within(form).getByRole("button", { name: "Cancel booking" }));
    expect(await within(dialog).findByText(/Write the reason \(at least 5 characters\)/)).toBeTruthy();
    expect(api.to("POST", `/radiology/bookings/${bookingCell().id}/cancel`)).toHaveLength(0);
    await user.type(within(form).getByLabelText("Reason for cancelling"), "Patient is unwell");
    await user.click(within(form).getByRole("button", { name: "Cancel booking" }));
    await waitFor(() => expect(api.to("POST", `/radiology/bookings/${bookingCell().id}/cancel`)).toHaveLength(1));
    expect(api.to("POST", `/radiology/bookings/${bookingCell().id}/cancel`)[0].body).toEqual({ version: 1, reason: "Patient is unwell" });
  });

  it("a booking whose order was cancelled says so and asks the desk to cancel it, with no Reschedule", async () => {
    mockApi(
      routes({
        "POST /radiology/calendar": () => ({ body: calendarAnswer({ machines: [{ ...calendarAnswer().machines[0], bookings: [bookingCell({ orderCancelled: true })] }] }) }),
      }),
    );
    const { user } = renderApp({ path: "/radiology/calendar" });
    await user.click(await screen.findByRole("button", { name: /RD-2627-000001/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/The order for this study was cancelled. Cancel the booking/)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Reschedule" })).toBeNull();
  });

  it("Did not come is offered after the booked time has ended (a booking long past), and not before", async () => {
    const past = { startsAt: "2020-01-01T04:30:00.000Z", endsAt: "2020-01-01T04:50:00.000Z" };
    const calendar = (cell) => ({ "POST /radiology/calendar": () => ({ body: calendarAnswer({ machines: [{ ...calendarAnswer().machines[0], bookings: [cell] }] }) }) });
    const api = mockApi(routes({ ...calendar(bookingCell(past)), [`POST /radiology/bookings/${bookingCell().id}/no-show`]: { body: { booking: booking({ status: "NO_SHOW", version: 2 }) } } }));
    const { user } = renderApp({ path: "/radiology/calendar" });
    await user.click(await screen.findByRole("button", { name: /RD-2627-000001/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Did not come" }));
    await waitFor(() => expect(api.to("POST", `/radiology/bookings/${bookingCell().id}/no-show`)).toHaveLength(1));
    expect(api.to("POST", `/radiology/bookings/${bookingCell().id}/no-show`)[0].body).toEqual({ version: 1 });
  });

  it("no Did not come for a booking that has not ended", async () => {
    const soon = { startsAt: new Date(Date.now() + 86_400_000).toISOString(), endsAt: new Date(Date.now() + 87_000_000).toISOString() };
    mockApi(routes({ "POST /radiology/calendar": () => ({ body: calendarAnswer({ machines: [{ ...calendarAnswer().machines[0], bookings: [bookingCell(soon)] }] }) }) }));
    const { user } = renderApp({ path: "/radiology/calendar" });
    await user.click(await screen.findByRole("button", { name: /RD-2627-000001/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Reschedule" })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Did not come" })).toBeNull();
  });

  it("Print slip reads the slip and prints it", async () => {
    const printed = [];
    vi.stubGlobal("print", vi.fn(() => printed.push(document.querySelector("body > .his-print-root")?.textContent ?? null)));
    mockApi(routes({ [`GET /radiology/bookings/${bookingCell().id}/slip`]: { body: { slip: SLIP } } }));
    const { user } = renderApp({ path: "/radiology/calendar" });
    await user.click(await screen.findByRole("button", { name: /RD-2627-000001/ }));
    await user.click(await within(await screen.findByRole("dialog")).findByRole("button", { name: "Print slip" }));
    await waitFor(() => expect(printed).toHaveLength(1));
    expect(printed[0]).toContain("RD-2627-000001");
    expect(printed[0]).toContain("Fast for 6 hours before the scan");
  });

  it("the radiographer reads the calendar but has no Book button", async () => {
    mockApi(routes({ "GET /auth/me": me(["radiology.calendar.read"]) }));
    renderApp({ path: "/radiology/calendar" });
    await screen.findByLabelText("Zq CT scanner calendar");
    expect(screen.queryByRole("button", { name: /^Book Zq CT scanner/ })).toBeNull();
  });
});

describe("Machines", () => {
  const MACHINES = "GET /radiology/machines";

  it("adds a machine (code upper-cased, one Idempotency-Key) and refuses a bad code before sending", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [MACHINES]: { body: { machines: [machine()] } },
      "POST /radiology/calendar": () => ({ body: calendarAnswer({ machines: [] }) }),
      "POST /radiology/machines": { status: 201, body: { machine: machine({ id: uuid("d4"), code: "USG-2", name: "Zq Ultrasound 2", modality: "ULTRASOUND" }) } },
    });
    const { user } = renderApp({ path: "/radiology/machines" });
    await user.click(await screen.findByRole("button", { name: "Add machine" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Code/), "2usg");
    await user.type(within(dialog).getByLabelText("Name"), "Zq Ultrasound 2");
    await user.click(within(dialog).getByRole("button", { name: "Add machine" }));
    expect(await within(dialog).findByText(/Use 2 to 12 letters, digits or dashes/)).toBeTruthy();
    expect(api.to("POST", "/radiology/machines")).toHaveLength(0);
    await user.clear(within(dialog).getByLabelText(/^Code/));
    await user.type(within(dialog).getByLabelText(/^Code/), "usg-2");
    await user.click(within(dialog).getByRole("combobox", { name: "Kind of machine" }));
    await user.click(await screen.findByRole("option", { name: "Ultrasound" }));
    await user.click(within(dialog).getByRole("button", { name: "Add machine" }));
    await waitFor(() => expect(api.to("POST", "/radiology/machines")).toHaveLength(1));
    const req = api.to("POST", "/radiology/machines")[0];
    expect(req.body).toEqual({ code: "USG-2", name: "Zq Ultrasound 2", modality: "ULTRASOUND" });
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
  });

  it("an edit sends the version, name and active only", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [MACHINES]: { body: { machines: [machine({ version: 4 })] } },
      "POST /radiology/calendar": () => ({ body: calendarAnswer({ machines: [] }) }),
      [`PUT /radiology/machines/${MACHINE_ID}`]: { body: { machine: machine({ version: 5, active: false }) } },
    });
    const { user } = renderApp({ path: "/radiology/machines" });
    await user.click(await screen.findByRole("button", { name: "Edit Zq CT scanner" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("checkbox", { name: /In use/ }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.to("PUT", `/radiology/machines/${MACHINE_ID}`)).toHaveLength(1));
    expect(api.to("PUT", `/radiology/machines/${MACHINE_ID}`)[0].body).toEqual({ version: 4, name: "Zq CT scanner", active: false });
  });

  it("adds downtime as instants, says so when bookings are in the way, and ends an active downtime", async () => {
    const future = downtime({ to: new Date(Date.now() + 3_600_000).toISOString(), from: new Date(Date.now() - 3_600_000).toISOString(), version: 2 });
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [MACHINES]: { body: { machines: [machine()] } },
      "POST /radiology/calendar": () => ({ body: calendarAnswer({ machines: [{ ...calendarAnswer().machines[0], downtime: [future] }] }) }),
      [`POST /radiology/machines/${MACHINE_ID}/downtime`]: { status: 409, body: { code: "downtime_over_booking", title: "Over booking", bookingIds: [uuid("b1")] } },
      [`POST /radiology/machines/${MACHINE_ID}/downtime/${future.id}/end`]: { body: { downtime: { ...future, endedAt: "2026-12-17T07:00:00.000Z", version: 3 } } },
    });
    const { user } = renderApp({ path: "/radiology/machines" });
    await user.click(await screen.findByRole("button", { name: "Add downtime for Zq CT scanner" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("From date"), { target: { value: "2026-12-18" } });
    fireEvent.change(within(dialog).getByLabelText("From time"), { target: { value: "14:00" } });
    fireEvent.change(within(dialog).getByLabelText("To date"), { target: { value: "2026-12-18" } });
    fireEvent.change(within(dialog).getByLabelText("To time"), { target: { value: "18:00" } });
    await user.type(within(dialog).getByLabelText("Reason"), "Tube replacement");
    await user.click(within(dialog).getByRole("button", { name: "Add downtime" }));
    await waitFor(() => expect(api.to("POST", `/radiology/machines/${MACHINE_ID}/downtime`)).toHaveLength(1));
    const req = api.to("POST", `/radiology/machines/${MACHINE_ID}/downtime`)[0];
    expect(req.body).toEqual({ from: at("2026-12-18", 14, 0), to: at("2026-12-18", 18, 0), reason: "Tube replacement" });
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await within(dialog).findByText("Some bookings fall in that period. Move or cancel them first.")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "End downtime of Tube replacement" }));
    await waitFor(() => expect(api.to("POST", `/radiology/machines/${MACHINE_ID}/downtime/${future.id}/end`)).toHaveLength(1));
    expect(api.to("POST", `/radiology/machines/${MACHINE_ID}/downtime/${future.id}/end`)[0].body).toEqual({ version: 2 });
  });
});
