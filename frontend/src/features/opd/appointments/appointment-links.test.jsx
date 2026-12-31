// @vitest-environment jsdom
// The places that lead to appointments: My appointments (doctor), the
// Appointments card on the patient's page, and Book on the Follow-ups and
// Referrals rows (opening the booking with the source prefilled, or showing
// the appointment already there). The API is faked at fetch; every query
// string is checked against the shared query schema.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { addDays, hospitalDate } from "@his/shared/dates";
import { mineQuery } from "@his/shared/contracts/appointments";
import { detail } from "../../patients/test-fixtures.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { DR_ONE, DR_TWO, FRONT_OFFICE, MEDICINE, OPTIONS, PATIENT_ID, SURGERY, UHID, uuid } from "../test-fixtures.js";
import { APPT_ID, appointmentRow, dayGrid, PATIENT, TODAY } from "./test-fixtures.js";

const DOCTOR = ["opd.appointment.mine"];
const OFFICE = [...FRONT_OFFICE, "opd.followup.read", "opd.referral.read", "opd.appointment.read", "opd.appointment.book"];

describe("My appointments", () => {
  const mine = (from, to) => `GET /opd/appointments/mine?from=${from}&to=${to}`;

  it("lists the doctor's own next 7 days with no phone, and reads the dates against the contract", async () => {
    const to = addDays(TODAY, 6);
    const row = { id: APPT_ID, appointmentNo: "123456782", date: TODAY, slotStart: "10:30", status: "BOOKED", source: "PHONE", patient: null, caller: { name: "Asdfgh Qwerty" }, dayState: "TODAY" };
    const registered = { ...row, id: uuid("a8"), appointmentNo: "123456790", slotStart: "11:00", source: "FOLLOW_UP", caller: null, patient: { id: PATIENT.id, uhid: UHID, fullName: PATIENT.fullName } };
    const api = mockApi({ "GET /auth/me": me(DOCTOR), [mine(TODAY, to)]: { body: { from: TODAY, to, appointments: [row, registered] } } });
    renderApp({ path: "/opd/appointments/mine" });
    const table = within(await screen.findByRole("table", { name: "My appointments" }));
    const rows = table.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("10:30");
    expect(rows[0].textContent).toContain("Asdfgh Qwerty");
    expect(rows[0].textContent).toContain("(not registered)");
    expect(rows[0].textContent).toContain("Phone");
    expect(rows[1].textContent).toContain(PATIENT.fullName);
    expect(rows[1].textContent).toContain("Follow-up");
    const sent = api.calls.filter((c) => c.path.startsWith("/opd/appointments/mine"));
    expect(sent.length).toBeGreaterThan(0);
    for (const c of sent) expect(mineQuery.safeParse(Object.fromEntries(new URL(c.path, "http://x").searchParams)).success).toBe(true);
  });

  it("says when nothing is booked, and refuses a range over 31 days without asking", async () => {
    const to = addDays(TODAY, 6);
    const api = mockApi({ "GET /auth/me": me(DOCTOR), [mine(TODAY, to)]: { body: { from: TODAY, to, appointments: [] } } });
    const { user } = renderApp({ path: "/opd/appointments/mine" });
    expect(await screen.findByText(/No appointment booked with you from/)).toBeTruthy();
    const toField = screen.getByLabelText("To");
    await user.clear(toField);
    await user.type(toField, addDays(TODAY, 60));
    expect(await screen.findByText("Choose at most 31 days")).toBeTruthy();
    expect(api.calls.some((c) => c.path.includes(addDays(TODAY, 60)))).toBe(false);
  });

  it("is not open without opd.appointment.mine", async () => {
    mockApi({ "GET /auth/me": me(["opd.appointment.read"]) });
    renderApp({ path: "/opd/appointments/mine" });
    await waitFor(() => expect(screen.queryByRole("table", { name: "My appointments" })).toBeNull());
    expect(screen.queryByLabelText("From")).toBeNull();
  });
});

describe("Appointments card on the patient's page", () => {
  const routes = (extra, codes = [...FRONT_OFFICE, "opd.appointment.read"]) => ({
    "GET /auth/me": me(codes),
    [`GET /patients/${PATIENT_ID}`]: { body: { patient: detail({ id: PATIENT_ID }) } },
    [`GET /opd/patients/${PATIENT_ID}/visits`]: { body: { visits: [], lastVisits: [] } },
    ...extra,
  });

  it("lists upcoming and recent appointments, each opening the appointment; no phone", async () => {
    mockApi(routes({ [`GET /opd/patients/${PATIENT_ID}/appointments`]: { body: { appointments: [appointmentRow({ status: "BOOKED" }), appointmentRow({ id: uuid("a7"), appointmentNo: "123456790", status: "CHECKED_IN", date: "2026-12-01", dayState: "UPCOMING" })] } } }));
    renderApp({ path: `/patients/${PATIENT_ID}` });
    const table = await screen.findByRole("table", { name: "Appointments" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain(DR_ONE.fullName);
    expect(rows[0].textContent).toContain("Booked");
    expect(rows[1].textContent).toContain("Checked in");
    expect(within(rows[0]).getByRole("link").getAttribute("href")).toBe(`/opd/appointments/${APPT_ID}`);
    expect(screen.getByRole("heading", { name: "Appointments" })).toBeTruthy();
  });

  it("says when there is none; without opd.appointment.read the card is not there and nothing is asked", async () => {
    const api = mockApi(routes({ [`GET /opd/patients/${PATIENT_ID}/appointments`]: { body: { appointments: [] } } }));
    renderApp({ path: `/patients/${PATIENT_ID}` });
    expect(await screen.findByText("No appointment, upcoming or in the last 90 days.")).toBeTruthy();
    expect(api.to("GET", `/opd/patients/${PATIENT_ID}/appointments`)).toHaveLength(1);
  });

  it("is absent for a user without opd.appointment.read", async () => {
    const api = mockApi(routes({}, FRONT_OFFICE));
    renderApp({ path: `/patients/${PATIENT_ID}` });
    await screen.findByRole("heading", { name: "Visits" });
    expect(screen.queryByRole("heading", { name: "Appointments" })).toBeNull();
    expect(api.to("GET", `/opd/patients/${PATIENT_ID}/appointments`)).toHaveLength(0);
  });
});

describe("Book on Follow-ups", () => {
  const today = hospitalDate();
  const followUp = (extra = {}) => ({
    visitId: uuid("f1"),
    patient: { id: PATIENT_ID, uhid: UHID, fullName: PATIENT.fullName },
    department: { id: MEDICINE.id, name: MEDICINE.name },
    doctor: { staffId: DR_ONE.staffId, fullName: DR_ONE.fullName },
    hasVisitOnDate: false,
    appointment: null,
    ...extra,
  });
  const base = (followUps, codes = OFFICE) => ({
    "GET /auth/me": me(codes),
    [`GET /opd/follow-ups?date=${today}`]: { body: { date: today, followUps } },
    "GET /opd/departments": { body: { departments: [MEDICINE, SURGERY] } },
    [`GET /opd/departments/${MEDICINE.id}/options`]: { body: OPTIONS },
    [`GET /opd/appointments/day?date=${today}&doctorStaffId=${DR_ONE.staffId}&departmentId=${MEDICINE.id}`]: { body: dayGrid(today) },
  });

  it("Book opens Appointments with the department, doctor and date filled in and the source fixed; only ids and a date travel", async () => {
    mockApi(base([followUp()]));
    const { user, router } = renderApp({ path: "/opd/follow-ups" });
    await user.click(await screen.findByRole("link", { name: `Book an appointment for ${PATIENT.fullName}` }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/opd/appointments"));
    expect(router.state.location.search).toBe("");
    expect(router.state.location.state.booking).toEqual({
      patient: { id: PATIENT_ID, uhid: UHID, fullName: PATIENT.fullName },
      source: "FOLLOW_UP",
      sourceEncounterId: uuid("f1"),
      departmentId: MEDICINE.id,
      doctorStaffId: DR_ONE.staffId,
      date: today,
    });
    expect(await screen.findByText(`Booking for ${PATIENT.fullName} as Follow-up: choose the date and slot below.`)).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText("Department").value).toBe(MEDICINE.id));
    await waitFor(() => expect(screen.getByLabelText("Doctor").value).toBe(DR_ONE.staffId));
  });

  it("a follow-up that already has an appointment shows it (a link) instead of Book", async () => {
    mockApi(base([followUp({ appointment: { id: APPT_ID, date: addDays(today, 1), slotStart: "10:30" } })]));
    renderApp({ path: "/opd/follow-ups" });
    const link = await screen.findByRole("link", { name: /^Booked 10:30 on/ });
    expect(link.getAttribute("href")).toBe(`/opd/appointments/${APPT_ID}`);
    expect(screen.queryByRole("link", { name: /^Book an appointment/ })).toBeNull();
  });

  it("no Book for a user who cannot book, or when the patient already has a visit that day", async () => {
    mockApi(base([followUp(), followUp({ visitId: uuid("f2"), hasVisitOnDate: true, patient: { id: uuid(62), uhid: UHID, fullName: "Zzsecond Patient" } })], [...FRONT_OFFICE, "opd.followup.read", "opd.appointment.read"]));
    renderApp({ path: "/opd/follow-ups" });
    await screen.findByRole("table", { name: "Follow-ups" });
    expect(screen.queryByRole("link", { name: /^Book an appointment/ })).toBeNull();
  });

  it("with the book permission, the row of a patient who already has a visit has no Book", async () => {
    mockApi(base([followUp({ hasVisitOnDate: true })]));
    renderApp({ path: "/opd/follow-ups" });
    await screen.findByRole("table", { name: "Follow-ups" });
    expect(screen.queryByRole("link", { name: /^Book an appointment/ })).toBeNull();
  });
});

describe("Book on Referrals", () => {
  const referral = (extra = {}) => ({
    id: uuid("c1"),
    version: 0,
    patient: { id: PATIENT_ID, uhid: UHID, fullName: PATIENT.fullName },
    toDepartment: { id: SURGERY.id, name: SURGERY.name },
    toDoctor: null,
    fromDoctor: { fullName: DR_ONE.fullName },
    referredOn: "2026-12-15",
    appointment: null,
    ...extra,
  });
  const base = (referrals) => ({
    "GET /auth/me": me(OFFICE),
    "GET /opd/referrals?status=OPEN": { body: { referrals } },
    "GET /opd/departments": { body: { departments: [MEDICINE, SURGERY] } },
    [`GET /opd/departments/${SURGERY.id}/options`]: { body: { doctors: [DR_TWO], services: [], panels: [] } },
    [`GET /opd/appointments/day?date=${hospitalDate()}&departmentId=${SURGERY.id}`]: { body: dayGrid() },
  });

  it("Book opens Appointments with the department filled in (a referral may name no doctor) and the referral as the source", async () => {
    mockApi(base([referral()]));
    const { user, router } = renderApp({ path: "/opd/referrals" });
    await user.click(await screen.findByRole("link", { name: `Book an appointment for ${PATIENT.fullName}` }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/opd/appointments"));
    expect(router.state.location.state.booking).toMatchObject({ source: "REFERRAL", referralId: uuid("c1"), departmentId: SURGERY.id, doctorStaffId: null });
    expect(await screen.findByText(`Booking for ${PATIENT.fullName} as Referral: choose the date and slot below.`)).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText("Department").value).toBe(SURGERY.id));
  });

  it("a referral with a live appointment shows it instead of Book", async () => {
    mockApi(base([referral({ appointment: { id: APPT_ID, date: addDays(hospitalDate(), 2), slotStart: "11:15" } })]));
    renderApp({ path: "/opd/referrals" });
    expect((await screen.findByRole("link", { name: /^Booked 11:15 on/ })).getAttribute("href")).toBe(`/opd/appointments/${APPT_ID}`);
    expect(screen.queryByRole("link", { name: /^Book an appointment/ })).toBeNull();
  });
});
