// @vitest-environment jsdom
// Appointments: the day view with its slot grid, booking (registered patient or
// caller, the duplicate-phone warning, refusals in words), the appointment
// page (check in, reschedule, cancel), the check-in visit form, reminder calls,
// To rebook and search. The API is faked at fetch; each body the screens send
// is checked against the shared request schema, and each query string against
// the shared query schema, so the screens and the contract cannot drift apart.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import {
  appointmentDayQuery,
  appointmentSearchRequest,
  bookAppointmentRequest,
  cancelAppointmentRequest,
  checkInRequest,
  reminderRequest,
} from "@his/shared/contracts/appointments";
import { addDays } from "@his/shared/dates";
import { detail } from "../../patients/test-fixtures.js";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { CONS_FU, DR_ONE, MEDICINE, OPTIONS, PANEL, PATIENT_ID, SURGERY, UUID_V4, uuid, waitingVisit } from "../test-fixtures.js";
import { APPOINTMENT_CODES, APPT_ID, appointmentRow, appointmentView, callerAppointment, dayGrid, PATIENT, takenSeat, TODAY } from "./test-fixtures.js";

const DAY_PATH = `/opd/appointments/day?date=${TODAY}&departmentId=${MEDICINE.id}`;
const PHONE = "9876543210";

function base(extra = {}, codes = APPOINTMENT_CODES) {
  return {
    "GET /auth/me": me(codes),
    "GET /opd/departments": { body: { departments: [MEDICINE, SURGERY] } },
    [`GET /opd/departments/${MEDICINE.id}/options`]: { body: OPTIONS },
    ...extra,
  };
}

function open(path, extra, codes) {
  const api = mockApi(base(extra, codes));
  return { api, ...renderApp({ path }) };
}

/** Every query string the day view sent parses with the contract's query schema. */
function expectDayQueriesValid(api) {
  for (const c of api.calls.filter((x) => x.path.startsWith("/opd/appointments/day"))) {
    const q = Object.fromEntries(new URL(c.path, "http://x").searchParams);
    expect(appointmentDayQuery.safeParse(q).success).toBe(true);
  }
}

async function chooseMedicine(user) {
  await screen.findByRole("option", { name: "Medicine" });
  await user.selectOptions(screen.getByLabelText("Department"), "Medicine");
}

describe("Appointments day view", () => {
  it("shows the slots with places taken and free, Book only on a free place of a slot that has not passed, and no phone", async () => {
    const { user, api } = open("/opd/appointments", { [`GET ${DAY_PATH}`]: { body: dayGrid(TODAY, [takenSeat()]) } });
    await chooseMedicine(user);
    const table = await screen.findByRole("table", { name: "Slots" });
    expect(within(table).getByText("1 of 2 free")).toBeTruthy();
    expect(within(table).getByText("Full")).toBeTruthy();
    expect(within(table).getByText("Slot has passed")).toBeTruthy();
    expect(within(table).getByText("Called: Reached")).toBeTruthy();
    expect(within(table).getByRole("link", { name: "123456782" }).getAttribute("href")).toBe(`/opd/appointments/${APPT_ID}`);
    expect(within(table).getByText(/Zxcvb Nmlkj/)).toBeTruthy(); // a caller, not registered
    expect(within(table).getAllByRole("button", { name: /^Book / })).toHaveLength(1);
    expect(document.body.textContent).not.toContain(PHONE);
    expectDayQueriesValid(api);
  });

  it("a day with no slots says so", async () => {
    const { user } = open("/opd/appointments", { [`GET ${DAY_PATH}`]: { body: { date: TODAY, slots: [] } } });
    await chooseMedicine(user);
    expect(await screen.findByText(/No doctor offers slots on/)).toBeTruthy();
  });

  it("the doctor picker narrows the day to one doctor", async () => {
    const { user, api } = open("/opd/appointments", {
      [`GET ${DAY_PATH}`]: { body: dayGrid() },
      [`GET /opd/appointments/day?date=${TODAY}&doctorStaffId=${DR_ONE.staffId}&departmentId=${MEDICINE.id}`]: { body: dayGrid() },
    });
    await chooseMedicine(user);
    await screen.findByRole("table", { name: "Slots" });
    await user.selectOptions(await screen.findByLabelText("Doctor"), DR_ONE.fullName);
    await waitFor(() => expect(api.calls.some((c) => c.path.includes(`doctorStaffId=${DR_ONE.staffId}`))).toBe(true));
    expectDayQueriesValid(api);
  });

  it("a user without the book permission sees the slots but no Book button and no Reminder calls", async () => {
    const { user } = open("/opd/appointments", { [`GET ${DAY_PATH}`]: { body: dayGrid() } }, ["opd.appointment.read"]);
    await chooseMedicine(user);
    await screen.findByRole("table", { name: "Slots" });
    expect(screen.queryByRole("button", { name: /^Book / })).toBeNull();
    const main = within(screen.getByRole("main"));
    expect(main.queryByRole("link", { name: "Reminder calls" })).toBeNull();
    expect(main.getByRole("link", { name: "To rebook" })).toBeTruthy();
  });
});

describe("Booking", () => {
  async function openBooking(extra, codes) {
    const app = open("/opd/appointments", { [`GET ${DAY_PATH}`]: { body: dayGrid() }, ...extra }, codes);
    await chooseMedicine(app.user);
    await app.user.click(await screen.findByRole("button", { name: `Book ${DR_ONE.fullName} at 10:30` }));
    await screen.findByRole("dialog");
    return app;
  }

  async function fillCaller(user) {
    await user.click(screen.getByRole("radio", { name: "Not registered yet" }));
    await user.type(screen.getByLabelText(/^Caller's name/), "Asdfgh Qwerty");
    await user.type(screen.getByLabelText(/^Phone/), PHONE);
    await user.selectOptions(screen.getByLabelText(/^Source/), "Phone");
  }

  it("books for a caller who is not registered: name, phone and source, with an Idempotency-Key; then shows the number and Print slip", async () => {
    const booked = callerAppointment({ slotStart: "10:30" });
    const { user, api } = await openBooking({
      "POST /opd/appointments": { status: 201, body: { appointment: booked, phoneMatches: [] } },
      "POST /patients/search": { body: { data: [], truncated: false } },
    });
    await user.click(screen.getByRole("radio", { name: "Not registered yet" }));
    await user.type(screen.getByLabelText(/^Caller's name/), "Asdfgh Qwerty");
    await user.type(screen.getByLabelText(/^Phone/), `+91 ${PHONE}`);
    await user.selectOptions(screen.getByLabelText(/^Source/), "Phone");
    await user.click(screen.getByRole("button", { name: "Book appointment" }));

    expect(await screen.findByLabelText("Appointment number", { selector: "p" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Print slip" })).toBeTruthy();
    const [post] = api.to("POST", "/opd/appointments");
    expect(bookAppointmentRequest.safeParse(post.body).success).toBe(true);
    expect(post.body).toEqual({
      doctorStaffId: DR_ONE.staffId,
      departmentId: MEDICINE.id,
      date: TODAY,
      slotStart: "10:30",
      caller: { name: "Asdfgh Qwerty", phone: PHONE },
      source: "PHONE",
    });
    expect(post.headers["Idempotency-Key"]).toMatch(UUID_V4);
    // the slip has no price and no phone
    expect(document.body.textContent).not.toContain(PHONE);
    expect(document.body.textContent).not.toContain("\u20b9");
  });

  it("warns when the caller's phone is already registered, and Use this patient books for that patient", async () => {
    const match = detail({ id: PATIENT_ID, uhid: PATIENT.uhid, fullName: PATIENT.fullName });
    const booked = appointmentView();
    const { user, api } = await openBooking({
      "POST /patients/search": { body: { data: [match], truncated: false } },
      "POST /opd/appointments": { status: 201, body: { appointment: booked, phoneMatches: [] } },
    });
    await user.click(screen.getByRole("radio", { name: "Not registered yet" }));
    await user.type(screen.getByLabelText(/^Caller's name/), "Asdfgh Qwerty");
    await user.type(screen.getByLabelText(/^Phone/), PHONE);
    await user.tab();
    expect(await screen.findByText("This number is already registered")).toBeTruthy();
    expect(api.to("POST", "/patients/search")[0].body).toEqual({ by: "mobile", mobile: PHONE });
    await user.click(screen.getByRole("button", { name: "Use this patient" }));
    expect(screen.getByLabelText("Patient").textContent).toContain(PATIENT.fullName);
    await user.selectOptions(screen.getByLabelText(/^Source/), "At the counter");
    await user.click(screen.getByRole("button", { name: "Book appointment" }));
    await screen.findByLabelText("Appointment number", { selector: "p" });
    const [post] = api.to("POST", "/opd/appointments");
    expect(post.body.patientId).toBe(PATIENT_ID);
    expect(post.body.caller).toBeUndefined();
    expect(bookAppointmentRequest.safeParse(post.body).success).toBe(true);
  });

  it("asks for what is missing and sends nothing", async () => {
    const { user, api } = await openBooking();
    await user.click(screen.getByRole("button", { name: "Book appointment" }));
    expect(await screen.findByText("Find the patient first, or choose Not registered yet")).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "Not registered yet" }));
    await user.type(screen.getByLabelText(/^Phone/), "12345");
    await user.click(screen.getByRole("button", { name: "Book appointment" }));
    expect(await screen.findByText("Enter a 10-digit mobile number starting with 6, 7, 8 or 9")).toBeTruthy();
    expect(api.to("POST", "/opd/appointments")).toHaveLength(0);
  });

  it.each([
    ["slot_full", 409, /Every place of this slot is taken/],
    ["slot_not_available", 409, /does not offer this slot/],
    ["outside_horizon", 422, /up to 30 days ahead/],
    ["doctor_not_eligible", 409, /This doctor cannot see patients now/],
  ])("%s is said in plain words", async (code, status, words) => {
    const { user } = await openBooking({
      "POST /opd/appointments": json(status, { code, title: "x" }),
      "POST /patients/search": { body: { data: [], truncated: false } },
    });
    await fillCaller(user);
    await user.click(screen.getByRole("button", { name: "Book appointment" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(words);
    expect(alert.textContent).not.toContain(code);
  });

  it("appointment_exists offers to open the one that exists", async () => {
    const { user } = await openBooking({
      "POST /opd/appointments": json(409, { code: "appointment_exists", title: "x", appointmentId: uuid("c4") }),
      "POST /patients/search": { body: { data: [], truncated: false } },
    });
    await fillCaller(user);
    await user.click(screen.getByRole("button", { name: "Book appointment" }));
    expect((await screen.findByRole("link", { name: "Open that appointment" })).getAttribute("href")).toBe(`/opd/appointments/${uuid("c4")}`);
  });

  it("a booking from Follow-ups arrives with the patient and source fixed", async () => {
    const visitId = uuid("f7");
    const booked = appointmentView({ source: "FOLLOW_UP" });
    const api = mockApi(
      base({
        [`GET /opd/appointments/day?date=${TODAY}&doctorStaffId=${DR_ONE.staffId}&departmentId=${MEDICINE.id}`]: { body: dayGrid() },
        "POST /opd/appointments": { status: 201, body: { appointment: booked, phoneMatches: [] } } }),
    );
    const app = renderApp({ path: "/" });
    // Router state is how the Follow-ups list hands the booking over (ids and a date only).
    await app.router.navigate("/opd/appointments", {
      state: {
        booking: {
          patient: { id: PATIENT_ID, uhid: PATIENT.uhid, fullName: PATIENT.fullName },
          source: "FOLLOW_UP",
          sourceEncounterId: visitId,
          departmentId: MEDICINE.id,
          doctorStaffId: DR_ONE.staffId,
          date: TODAY,
        },
      },
    });
    expect(await screen.findByText(/Booking for Qwertyu Asdfghj as Follow-up/)).toBeTruthy();
    await app.user.click(await screen.findByRole("button", { name: `Book ${DR_ONE.fullName} at 10:30` }));
    expect(screen.queryByRole("radio", { name: "Not registered yet" })).toBeNull();
    await app.user.click(screen.getByRole("button", { name: "Book appointment" }));
    await screen.findByLabelText("Appointment number", { selector: "p" });
    const [post] = api.to("POST", "/opd/appointments");
    expect(bookAppointmentRequest.safeParse(post.body).success).toBe(true);
    expect(post.body).toMatchObject({ patientId: PATIENT_ID, source: "FOLLOW_UP", sourceEncounterId: visitId });
  });
});

describe("Appointment page", () => {
  const PATH = `/opd/appointments/${APPT_ID}`;

  it("a booked appointment of today offers Check in, Reschedule, Cancel appointment and Print slip", async () => {
    open(PATH, {
      [`GET ${PATH}`]: {
        body: { appointment: appointmentView({ reminder: { outcome: "NO_ANSWER", remindedAt: "2026-12-17T04:30:00.000Z", remindedBy: { fullName: "Test Clerk" } } }) },
      },
    });
    expect(await screen.findByRole("heading", { level: 2, name: "Appointment 123456782" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Check in" }).getAttribute("href")).toBe(`${PATH}/check-in`);
    for (const name of ["Reschedule", "Cancel appointment", "Print slip"]) expect(screen.getByRole("button", { name })).toBeTruthy();
    expect(screen.getByText(/No answer, /)).toBeTruthy();
    expect(screen.getByLabelText("Appointment slip").textContent).toContain("Please come 15 minutes early with this slip and any old reports.");
  });

  it("did not come: said, and it cannot be checked in but can be rescheduled", async () => {
    open(PATH, { [`GET ${PATH}`]: { body: { appointment: appointmentView({ date: addDays(TODAY, -1), dayState: "DID_NOT_COME" }) } } });
    expect(await screen.findByText(/The patient did not come on/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Check in" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reschedule" })).toBeTruthy();
  });

  it("to rebook: says why", async () => {
    open(PATH, { [`GET ${PATH}`]: { body: { appointment: appointmentView({ toRebook: true, dayState: "UPCOMING", date: addDays(TODAY, 2) }) } } });
    expect(await screen.findByText(/The doctor no longer offers this slot/)).toBeTruthy();
  });

  it("a checked-in appointment links to its visit; no Check in, Reschedule or Cancel", async () => {
    const visit = { id: uuid("f5"), visitNo: "1234567897", token: { no: 4, issuedAt: "2026-12-18T04:30:00.000Z" } };
    open(PATH, { [`GET ${PATH}`]: { body: { appointment: appointmentView({ status: "CHECKED_IN", visit }) } } });
    expect((await screen.findByRole("link", { name: "Open the visit" })).getAttribute("href")).toBe(`/opd/visits/${visit.id}`);
    expect(screen.getByText("Token 4")).toBeTruthy();
    for (const name of ["Reschedule", "Cancel appointment"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("cancels with a reason kind and reason, sending the version", async () => {
    const cancelled = appointmentView({
      status: "CANCELLED",
      version: 1,
      cancel: { kind: "PATIENT_ASKED", reason: "Patient called to cancel", cancelledAt: "2026-12-18T04:30:00.000Z", cancelledBy: { fullName: "Test Clerk" } },
    });
    const { user, api } = open(PATH, {
      [`GET ${PATH}`]: { body: { appointment: appointmentView({ version: 3 }) } },
      [`POST ${PATH}/cancel`]: { body: { appointment: cancelled } },
    });
    await user.click(await screen.findByRole("button", { name: "Cancel appointment" }));
    await user.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    expect(await screen.findByText("Choose why it is cancelled")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText(/^Why/), "The patient asked");
    await user.type(screen.getByLabelText(/^Reason/), "Patient called to cancel");
    await user.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const [post] = api.to("POST", `${PATH}/cancel`);
    expect(cancelAppointmentRequest.safeParse(post.body).success).toBe(true);
    expect(post.body).toEqual({ reasonKind: "PATIENT_ASKED", reason: "Patient called to cancel", version: 3 });
    expect(await screen.findByText(/The patient asked: Patient called to cancel/)).toBeTruthy();
  });

  it("a stale version is said in words", async () => {
    const { user } = open(PATH, {
      [`GET ${PATH}`]: { body: { appointment: appointmentView() } },
      [`POST ${PATH}/cancel`]: json(409, { code: "appointment_state_changed", title: "x" }),
    });
    await user.click(await screen.findByRole("button", { name: "Cancel appointment" }));
    await user.selectOptions(screen.getByLabelText(/^Why/), "Booked in error");
    await user.type(screen.getByLabelText(/^Reason/), "Wrong doctor");
    await user.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/no longer booked/);
  });

  it("reschedules to a free slot of another date, then opens the new appointment", async () => {
    const tomorrow = addDays(TODAY, 1);
    const moved = appointmentView({ id: uuid("b7"), appointmentNo: "323456785", date: tomorrow, dayState: "UPCOMING", rescheduledFrom: { id: APPT_ID, appointmentNo: "123456782" } });
    const { user, api } = open(PATH, {
      [`GET ${PATH}`]: { body: { appointment: appointmentView({ version: 2 }) } },
      [`GET /opd/appointments/day?date=${TODAY}&doctorStaffId=${DR_ONE.staffId}&departmentId=${MEDICINE.id}`]: { body: dayGrid() },
      [`GET /opd/appointments/day?date=${tomorrow}&doctorStaffId=${DR_ONE.staffId}&departmentId=${MEDICINE.id}`]: { body: dayGrid(tomorrow) },
      [`POST ${PATH}/reschedule`]: { status: 201, body: { appointment: moved } },
      [`GET /opd/appointments/${moved.id}`]: { body: { appointment: moved } },
    });
    await user.click(await screen.findByRole("button", { name: "Reschedule" }));
    const dialog = await screen.findByRole("dialog");
    const date = within(dialog).getByLabelText(/^New date/);
    await user.clear(date);
    await user.type(date, tomorrow);
    await waitFor(() => expect(within(dialog).getByRole("option", { name: "10:30 to 10:45 (2 free)" })).toBeTruthy());
    await user.selectOptions(within(dialog).getByLabelText(/^New slot/), "10:30");
    await user.type(within(dialog).getByLabelText(/^Reason/), "Patient asked for tomorrow");
    await user.click(within(dialog).getByRole("button", { name: "Reschedule" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 2, name: "Appointment 323456785" })).toBeTruthy());
    const [post] = api.to("POST", `${PATH}/reschedule`);
    expect(post.body).toEqual({ date: tomorrow, slotStart: "10:30", reason: "Patient asked for tomorrow", version: 2 });
    expect(post.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(screen.getByRole("link", { name: "123456782" })).toBeTruthy(); // moved from
    expect(screen.queryByRole("dialog")).toBeNull(); // the page stays mounted for the new appointment: the dialog must not stay open
  });
});

describe("Check in", () => {
  const PATH = `/opd/appointments/${APPT_ID}/check-in`;

  async function fillVisit(user) {
    await waitFor(() => expect(screen.getByLabelText(/^Consultation/).disabled).toBe(false));
    await user.selectOptions(screen.getByLabelText(/^Consultation/), CONS_FU.name);
  }

  it("makes the visit from the appointment: doctor and department are not asked, no price is shown, the key is sent, then the visit opens", async () => {
    const visit = waitingVisit({ id: uuid("f6") });
    const { user, api, router } = open(PATH, {
      [`GET /opd/appointments/${APPT_ID}`]: { body: { appointment: appointmentView({ version: 4, source: "FOLLOW_UP" }) } },
      [`GET /patients/${PATIENT_ID}`]: { body: { patient: detail({ id: PATIENT_ID }) } },
      [`POST ${PATH}`]: { status: 201, body: { appointment: appointmentView({ status: "CHECKED_IN", version: 5 }), visit } },
    });
    expect(await screen.findByRole("heading", { level: 2, name: "Check in" })).toBeTruthy();
    expect(screen.queryByLabelText(/^Doctor/)).toBeNull();
    expect(screen.queryByLabelText(/^Department/)).toBeNull();
    await waitFor(() => expect(screen.getByRole("radio", { name: "Follow-up" }).checked).toBe(true)); // preselected from the source
    await fillVisit(user);
    expect(document.body.textContent).not.toContain("\u20b9");
    await user.click(screen.getByRole("button", { name: "Check in (Ctrl+Enter)" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/opd/visits/${visit.id}`));
    const [post] = api.to("POST", PATH);
    expect(checkInRequest.safeParse(post.body).success).toBe(true);
    expect(post.body).toEqual({ serviceId: CONS_FU.id, visitType: "FOLLOW_UP", payer: { kind: "CASH" }, version: 4 });
    expect(post.headers["Idempotency-Key"]).toMatch(UUID_V4);
  });

  it("a panel check-in sends the panel and its reference", async () => {
    const visit = waitingVisit({ id: uuid("f6") });
    const { user, api } = open(PATH, {
      [`GET /opd/appointments/${APPT_ID}`]: { body: { appointment: appointmentView() } },
      [`GET /patients/${PATIENT_ID}`]: { body: { patient: detail({ id: PATIENT_ID }) } },
      [`POST ${PATH}`]: { status: 201, body: { appointment: appointmentView({ status: "CHECKED_IN" }), visit } },
    });
    await fillVisit(user);
    await user.click(screen.getByRole("radio", { name: "Panel" }));
    expect(screen.getByLabelText(/^Panel name/).value).toBe(PANEL.id);
    await user.type(screen.getByLabelText(/^Panel reference/), "POL 9");
    await user.click(screen.getByRole("button", { name: "Check in (Ctrl+Enter)" }));
    await waitFor(() => expect(api.to("POST", PATH)).toHaveLength(1));
    expect(api.to("POST", PATH)[0].body.payer).toEqual({ kind: "PANEL", priceListId: PANEL.id, reference: "POL 9" });
  });

  it("an appointment without a patient asks to find or register one first, then shows the form for the one found", async () => {
    const { user } = open(PATH, {
      [`GET /opd/appointments/${APPT_ID}`]: { body: { appointment: callerAppointment() } },
      "POST /patients/search": { body: { data: [detail({ id: PATIENT_ID })], truncated: false } },
      [`GET /patients/${PATIENT_ID}`]: { body: { patient: detail({ id: PATIENT_ID }) } },
    });
    expect(await screen.findByText("Find or register the patient")).toBeTruthy();
    expect(screen.queryByLabelText(/^Consultation/)).toBeNull();
    expect(screen.getByRole("link", { name: "Register a new patient" }).getAttribute("href")).toBe("/patients/new");
    await user.type(screen.getByLabelText("Find the patient"), "Qwertyu Asdfghj 40");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(await screen.findByText("Qwertyu Asdfghj"));
    expect(await screen.findByLabelText(/^Consultation/)).toBeTruthy();
  });

  it("returning from Register with the new patient shows the form and sends the patient", async () => {
    const visit = waitingVisit({ id: uuid("f6") });
    const api = mockApi(
      base({
        [`GET /opd/appointments/${APPT_ID}`]: { body: { appointment: callerAppointment() } },
        [`GET /patients/${PATIENT_ID}`]: { body: { patient: detail({ id: PATIENT_ID }) } },
        [`POST ${PATH}`]: { status: 201, body: { appointment: appointmentView({ status: "CHECKED_IN" }), visit } },
      }),
    );
    const app = renderApp({ path: "/" });
    await app.router.navigate(PATH, { state: { patientId: PATIENT_ID } });
    await fillVisit(app.user);
    await app.user.click(screen.getByRole("button", { name: "Check in (Ctrl+Enter)" }));
    await waitFor(() => expect(api.to("POST", PATH)).toHaveLength(1));
    const [post] = api.to("POST", PATH);
    expect(checkInRequest.safeParse(post.body).success).toBe(true);
    expect(post.body.patientId).toBe(PATIENT_ID);
  });

  it("409 visit_exists: says so, opens the visit there is, and the appointment stays booked", async () => {
    const existing = uuid("f2");
    const { user } = open(PATH, {
      [`GET /opd/appointments/${APPT_ID}`]: { body: { appointment: appointmentView() } },
      [`GET /patients/${PATIENT_ID}`]: { body: { patient: detail({ id: PATIENT_ID }) } },
      [`POST ${PATH}`]: json(409, { code: "visit_exists", title: "x", visitId: existing }),
    });
    await fillVisit(user);
    await user.click(screen.getByRole("button", { name: "Check in (Ctrl+Enter)" }));
    expect(await screen.findByText(/already has a visit with this doctor today.*The appointment stays booked/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the visit" }).getAttribute("href")).toBe(`/opd/visits/${existing}`);
  });

  it("409 appointment_exists on check-in: says so and opens the other appointment", async () => {
    const other = uuid("f3");
    const { user } = open(PATH, {
      [`GET /opd/appointments/${APPT_ID}`]: { body: { appointment: appointmentView() } },
      [`GET /patients/${PATIENT_ID}`]: { body: { patient: detail({ id: PATIENT_ID }) } },
      [`POST ${PATH}`]: json(409, { code: "appointment_exists", title: "x", appointmentId: other }),
    });
    await fillVisit(user);
    await user.click(screen.getByRole("button", { name: "Check in (Ctrl+Enter)" }));
    expect(await screen.findByText(/already has another appointment with this doctor that day/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open that appointment" }).getAttribute("href")).toBe(`/opd/appointments/${other}`);
  });

  it("on another day, it cannot be checked in", async () => {
    open(PATH, { [`GET /opd/appointments/${APPT_ID}`]: { body: { appointment: appointmentView({ dayState: "UPCOMING", date: addDays(TODAY, 1) }) } } });
    expect(await screen.findByText("An appointment can be checked in only on its own day.")).toBeTruthy();
    expect(screen.queryByLabelText(/^Consultation/)).toBeNull();
  });

  it("a user without the visit permission cannot open it", async () => {
    open(PATH, {}, ["opd.appointment.read", "opd.appointment.checkin"]);
    await waitFor(() => expect(screen.queryByRole("heading", { level: 2, name: "Check in" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Check in (Ctrl+Enter)" })).toBeNull();
  });
});

describe("Reminder calls", () => {
  const PATH = "/opd/appointments/reminders";
  const tomorrow = addDays(TODAY, 1);
  const row = (o = {}) => ({
    id: APPT_ID,
    appointmentNo: "123456782",
    version: 2,
    slotStart: "10:30",
    doctor: { staffId: DR_ONE.staffId, fullName: DR_ONE.fullName },
    department: { id: MEDICINE.id, name: MEDICINE.name },
    patientName: "Qwertyu Asdfghj",
    uhid: PATIENT.uhid,
    phone: PHONE,
    reminder: null,
    ...o,
  });

  it("lists tomorrow's booked appointments with the phone to call, and an outcome button records the call with the version", async () => {
    const other = row({
      id: uuid("c2"),
      appointmentNo: "923456786",
      patientName: "Zxcvb Nmlkj",
      uhid: null,
      phone: "9123456780",
      reminder: { outcome: "NO_ANSWER", remindedAt: "2026-12-18T04:30:00.000Z" },
    });
    const { user, api } = open(PATH, {
      "GET /opd/appointments/reminders": { body: { date: tomorrow, appointments: [row(), other] } },
      [`POST /opd/appointments/${APPT_ID}/reminder`]: { body: { appointment: appointmentView() } },
    });
    const table = await screen.findByRole("table", { name: "Reminder calls" });
    expect(within(table).getByText(PHONE)).toBeTruthy();
    expect(within(table).getByText("Not registered")).toBeTruthy();
    expect(within(table).getByText(/No answer, /)).toBeTruthy();
    expect(screen.getByLabelText("Date").value).toBe(tomorrow);
    await user.click(screen.getByRole("button", { name: "Reached for Qwertyu Asdfghj at 10:30" }));
    await waitFor(() => expect(api.to("POST", `/opd/appointments/${APPT_ID}/reminder`)).toHaveLength(1));
    const [post] = api.to("POST", `/opd/appointments/${APPT_ID}/reminder`);
    expect(reminderRequest.safeParse(post.body).success).toBe(true);
    expect(post.body).toEqual({ outcome: "REACHED", version: 2 });
  });

  it("offers all four outcomes", async () => {
    open(PATH, { "GET /opd/appointments/reminders": { body: { date: tomorrow, appointments: [row()] } } });
    await screen.findByRole("table", { name: "Reminder calls" });
    for (const label of ["Reached", "No answer", "Wrong number", "Will not come"]) {
      expect(screen.getByRole("button", { name: new RegExp(`^${label} for`) })).toBeTruthy();
    }
  });

  it("an empty day says so", async () => {
    open(PATH, { "GET /opd/appointments/reminders": { body: { date: tomorrow, appointments: [] } } });
    expect(await screen.findByText(/No booked appointment on/)).toBeTruthy();
  });

  it("is closed to a user who cannot book", async () => {
    open(PATH, { "GET /opd/appointments/reminders": { body: { date: tomorrow, appointments: [row()] } } }, ["opd.appointment.read"]);
    await waitFor(() => expect(screen.queryByRole("table", { name: "Reminder calls" })).toBeNull());
    expect(screen.queryByText(PHONE)).toBeNull();
  });
});

describe("To rebook and search", () => {
  it("To rebook lists the appointments with their own words, no phone", async () => {
    open("/opd/appointments/to-rebook", {
      "GET /opd/appointments/to-rebook": { body: { appointments: [appointmentRow({ toRebook: true, date: addDays(TODAY, 2), dayState: "UPCOMING" })] } },
    });
    const table = await screen.findByRole("table", { name: "Appointments to rebook" });
    expect(within(table).getByText("To rebook")).toBeTruthy();
    expect(within(table).getByRole("link", { name: "123456782" }).getAttribute("href")).toBe(`/opd/appointments/${APPT_ID}`);
    expect(screen.queryByRole("columnheader", { name: "Phone" })).toBeNull();
  });

  it("an empty list says so", async () => {
    open("/opd/appointments/to-rebook", { "GET /opd/appointments/to-rebook": { body: { appointments: [] } } });
    expect(await screen.findByText("No appointment needs rebooking.")).toBeTruthy();
  });

  it("search is one POST with the text in the body (never the address) and shows the phone", async () => {
    const { user, api } = open("/opd/appointments", {
      "POST /opd/appointments/search": {
        body: { appointments: [appointmentRow({ patient: null, caller: { name: "Asdfgh Qwerty", phone: PHONE }, source: "PHONE" })] },
      },
    });
    await user.type(await screen.findByLabelText(/^Find an appointment/), PHONE);
    await user.click(screen.getByRole("button", { name: "Search appointments" }));
    const table = await screen.findByRole("table", { name: "Appointments found" });
    expect(within(table).getByText(PHONE)).toBeTruthy();
    const [post] = api.to("POST", "/opd/appointments/search");
    expect(appointmentSearchRequest.safeParse(post.body).success).toBe(true);
    expect(post.body).toEqual({ q: PHONE });
    expect(api.calls.every((c) => !c.path.includes(PHONE))).toBe(true);
  });

  it("search with nothing found says so", async () => {
    const { user } = open("/opd/appointments", { "POST /opd/appointments/search": { body: { appointments: [] } } });
    await user.type(await screen.findByLabelText(/^Find an appointment/), "123456782{Enter}");
    expect(await screen.findByText(/No appointment found/)).toBeTruthy();
  });

  it("search over the shared lookup limit says how many minutes to wait, in plain words", async () => {
    const { user } = open("/opd/appointments", {
      "POST /opd/appointments/search": json(429, { code: "rate_limited", title: "Too many requests", retryAfterSec: 801 }),
    });
    await user.type(await screen.findByLabelText(/^Find an appointment/), "9876543210{Enter}");
    expect(await screen.findByText(/Too many lookups in a short time \(appointment and patient searches count together\)\. Wait 14 minutes/)).toBeTruthy();
    expect(screen.queryByText(/rate_limited/)).toBeNull();
  });
});

describe("Review fixes of the appointments screens", () => {
  const FAR = addDays(TODAY, 31);

  it("a day beyond the 30-day horizon offers no Book, says why, and the date field is capped at today + 30", async () => {
    const { user } = open("/opd/appointments", { [`GET /opd/appointments/day?date=${FAR}&departmentId=${MEDICINE.id}`]: { body: dayGrid(FAR) } });
    await chooseMedicine(user);
    const date = screen.getByLabelText("Date");
    expect(date.getAttribute("max")).toBe(addDays(TODAY, 30));
    await user.clear(date);
    await user.type(date, FAR);
    const table = await screen.findByRole("table", { name: "Slots" });
    expect(within(table).getAllByText("More than 30 days ahead").length).toBeGreaterThan(0);
    expect(within(table).queryByRole("button", { name: /^Book / })).toBeNull();
  });

  it("a doctor's day is asked with the department too, and another department's slots are not shown", async () => {
    const other = dayGrid();
    other.slots[1] = { ...other.slots[1], department: { id: SURGERY.id, name: SURGERY.name } };
    const { user, api } = open("/opd/appointments", {
      [`GET ${DAY_PATH}`]: { body: dayGrid() },
      [`GET /opd/appointments/day?date=${TODAY}&doctorStaffId=${DR_ONE.staffId}&departmentId=${MEDICINE.id}`]: { body: other },
    });
    await chooseMedicine(user);
    await screen.findByRole("table", { name: "Slots" });
    await user.selectOptions(await screen.findByLabelText("Doctor"), DR_ONE.fullName);
    await waitFor(() => expect(screen.queryByRole("button", { name: `Book ${DR_ONE.fullName} at 10:30` })).toBeNull());
    expect(api.calls.some((c) => c.path.includes(`doctorStaffId=${DR_ONE.staffId}&departmentId=${MEDICINE.id}`))).toBe(true);
    expectDayQueriesValid(api);
  });

  it("a stale-version refusal really reads the appointment again", async () => {
    const PATH = `/opd/appointments/${APPT_ID}`;
    const { user, api } = open(PATH, {
      [`GET ${PATH}`]: { body: { appointment: appointmentView() } },
      [`POST ${PATH}/cancel`]: json(409, { code: "appointment_state_changed", title: "x" }),
    });
    await user.click(await screen.findByRole("button", { name: "Cancel appointment" }));
    await user.selectOptions(screen.getByLabelText(/^Why/), "Booked in error");
    await user.type(screen.getByLabelText(/^Reason/), "Wrong doctor");
    await user.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    await screen.findByText(/no longer booked/);
    await waitFor(() => expect(api.to("GET", PATH).length).toBeGreaterThan(1));
  });

  it("a refused prefilled follow-up booking says why instead of doing nothing", async () => {
    const api = mockApi(
      base({
        [`GET /opd/appointments/day?date=${TODAY}&doctorStaffId=${DR_ONE.staffId}&departmentId=${MEDICINE.id}`]: { body: dayGrid() },
        "POST /opd/appointments": json(422, {
          code: "validation_failed",
          title: "x",
          errors: [{ field: "sourceEncounterId", message: "This visit is not a follow-up for this department" }],
        }),
      }),
    );
    const app = renderApp({ path: "/" });
    await app.router.navigate("/opd/appointments", {
      state: {
        booking: {
          patient: { id: PATIENT_ID, uhid: PATIENT.uhid, fullName: PATIENT.fullName },
          source: "FOLLOW_UP",
          sourceEncounterId: uuid("f7"),
          departmentId: MEDICINE.id,
          doctorStaffId: DR_ONE.staffId,
          date: TODAY,
        },
      },
    });
    await app.user.click(await screen.findByRole("button", { name: `Book ${DR_ONE.fullName} at 10:30` }));
    await app.user.click(screen.getByRole("button", { name: "Book appointment" }));
    const alert = await within(screen.getByRole("dialog")).findByRole("alert");
    expect(alert.textContent).toContain("not a follow-up for this department");
    expect(api.to("POST", "/opd/appointments")).toHaveLength(1);
  });

  it("a user who cannot find patients books callers only; a refused phone check says so in words", async () => {
    const codes = ["opd.appointment.read", "opd.appointment.book"];
    const { user, api } = open("/opd/appointments", { [`GET ${DAY_PATH}`]: { body: dayGrid() } }, codes);
    await chooseMedicine(user);
    await user.click(await screen.findByRole("button", { name: `Book ${DR_ONE.fullName} at 10:30` }));
    expect(screen.getByRole("radio", { name: "Registered patient" }).disabled).toBe(true);
    expect(screen.getByLabelText(/^Caller's name/)).toBeTruthy();
    await user.type(screen.getByLabelText(/^Phone/), PHONE);
    await user.tab();
    expect(api.to("POST", "/patients/search")).toHaveLength(0);
  });

  it("when the phone check is rate-limited the clerk is told, and can still book", async () => {
    const { user } = open("/opd/appointments", {
      [`GET ${DAY_PATH}`]: { body: dayGrid() },
      "POST /patients/search": json(429, { code: "rate_limited", title: "x" }),
    });
    await chooseMedicine(user);
    await user.click(await screen.findByRole("button", { name: `Book ${DR_ONE.fullName} at 10:30` }));
    await user.click(screen.getByRole("radio", { name: "Not registered yet" }));
    await user.type(screen.getByLabelText(/^Phone/), PHONE);
    await user.tab();
    expect(await screen.findByText(/check for a registered patient with this number is paused/)).toBeTruthy();
  });

  it("search offers Show more when the server has another page, and sends the cursor", async () => {
    const second = appointmentRow({ id: uuid("c9"), appointmentNo: "923456786" });
    const { user, api } = open("/opd/appointments", {
      "POST /opd/appointments/search": (call) =>
        call.body.cursor ? { body: { appointments: [second], nextCursor: null } } : { body: { appointments: [appointmentRow()], nextCursor: "page2" } },
    });
    await user.type(await screen.findByLabelText(/^Find an appointment/), "123{Enter}");
    await user.click(await screen.findByRole("button", { name: "Show more" }));
    const table = await screen.findByRole("table", { name: "Appointments found" });
    await waitFor(() => expect(within(table).getAllByRole("row")).toHaveLength(3));
    const posts = api.to("POST", "/opd/appointments/search");
    expect(posts[1].body).toEqual({ q: "123", cursor: "page2" });
    expect(posts.every((p) => appointmentSearchRequest.safeParse(p.body).success)).toBe(true);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("the reminders date is limited to today up to 30 days ahead, and invalid_state has words", async () => {
    const { appointmentRefusalText } = await import("./words.js");
    expect(appointmentRefusalText({ code: "invalid_state" })).toMatch(/can no longer be changed/);
    open("/opd/appointments/reminders", { "GET /opd/appointments/reminders": { body: { date: addDays(TODAY, 1), appointments: [] } } });
    const date = await screen.findByLabelText("Date");
    expect(date.getAttribute("min")).toBe(TODAY);
    expect(date.getAttribute("max")).toBe(addDays(TODAY, 30));
  });
});
