// @vitest-environment jsdom
// Follow-ups and Referrals (front office): the lists, the date picker, and
// Start visit opening New OPD visit with the referral's department and doctor
// filled in and referralId sent on creation.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { hospitalDate } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { detail } from "../../patients/test-fixtures.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { CONS_NEW, DR_ONE, DR_TWO, FRONT_OFFICE, MEDICINE, SURGERY, UHID, VISIT_ID, uuid, visitView } from "../test-fixtures.js";

const CODES = [...FRONT_OFFICE, "opd.outcome.read", "opd.followup.read", "opd.referral.read"];
const PATIENT_ID = uuid(61);
const patient = { id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj", sex: "FEMALE", ageText: "40 y" };

describe("Follow-ups", () => {
  it("lists today's follow-ups by default and another date when chosen", async () => {
    const today = hospitalDate();
    const api = mockApi({
      "GET /auth/me": me(CODES),
      [`GET /opd/follow-ups?date=${today}`]: {
        body: {
          date: today,
          followUps: [
            { visitId: uuid("f1"), patient, department: { name: "Medicine" }, doctor: { fullName: "Dr Zqone Kxw" }, hasVisitOnDate: true },
            { visitId: uuid("f2"), patient: { ...patient, id: uuid(62), fullName: "Zzsecond Patient" }, department: { name: "Surgery" }, doctor: { fullName: "Dr Zqtwo Pvb" }, hasVisitOnDate: false },
          ],
        },
      },
      "GET /opd/follow-ups?date=2027-01-05": { body: { date: "2027-01-05", followUps: [] } },
    });
    const { user } = renderApp({ path: "/opd/follow-ups" });
    const table = await screen.findByRole("table", { name: "Follow-ups" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Qwertyu Asdfghj");
    expect(rows[0].textContent).toContain(formatUhid(UHID));
    expect(rows[0].textContent).toContain("Has a visit");
    expect(rows[1].textContent).toContain("No visit yet");
    expect(within(rows[0]).getByRole("link", { name: "Qwertyu Asdfghj" }).getAttribute("href")).toBe(`/patients/${PATIENT_ID}`);
    const date = screen.getByLabelText("Date");
    await user.clear(date);
    await user.type(date, "2027-01-05");
    expect(await screen.findByText("No follow-up is due on 5 Jan 2027.")).toBeTruthy();
    expect(api.to("GET", "/opd/follow-ups?date=2027-01-05")).toHaveLength(1);
  });

  it("is not open to a user without the permission", async () => {
    mockApi({ "GET /auth/me": me(FRONT_OFFICE) });
    renderApp({ path: "/opd/follow-ups" });
    await waitFor(() => expect(screen.queryByRole("table", { name: "Follow-ups" })).toBeNull());
    expect(screen.queryByText("Date")).toBeNull();
  });
});

describe("Referrals and Start visit", () => {
  const referral = {
    id: uuid("c1"),
    version: 0,
    patient,
    toDepartment: { id: SURGERY.id, name: "Surgery" },
    toDoctor: { staffId: DR_TWO.staffId, fullName: DR_TWO.fullName },
    fromDoctor: { fullName: DR_ONE.fullName },
    referredOn: "2026-12-15",
  };

  it("lists open referrals (no reason) and Start visit opens the form filled in, sending referralId", async () => {
    const api = mockApi({
      "GET /auth/me": me(CODES),
      "GET /opd/referrals?status=OPEN": { body: { referrals: [referral] } },
      [`GET /patients/${PATIENT_ID}`]: { body: { patient: detail({ id: PATIENT_ID }) } },
      "GET /opd/departments": { body: { departments: [MEDICINE, SURGERY] } },
      [`GET /opd/patients/${PATIENT_ID}/visits`]: { body: { visits: [], lastVisits: [] } },
      [`GET /opd/departments/${SURGERY.id}/options`]: { body: { doctors: [DR_ONE, DR_TWO], services: [CONS_NEW], panels: [] } },
      [`POST /opd/patients/${PATIENT_ID}/visits`]: { status: 201, body: { visit: visitView({ id: VISIT_ID }) } },
      [`GET /opd/visits/${VISIT_ID}`]: { body: { visit: visitView() } },
    });
    const { user, router } = renderApp({ path: "/opd/referrals" });
    const table = await screen.findByRole("table", { name: "Open referrals" });
    const row = within(table).getAllByRole("row")[1];
    expect(row.textContent).toContain("Surgery");
    expect(row.textContent).toContain(DR_TWO.fullName);
    expect(row.textContent).toContain("15 Dec 2026");
    await user.click(within(row).getByRole("link", { name: "Start visit for Qwertyu Asdfghj" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${PATIENT_ID}/visits/new`));
    expect(router.state.location.search).toBe(""); // nothing about the patient in the address
    await waitFor(() => expect(screen.getByLabelText(/Department/).value).toBe(SURGERY.id));
    expect(screen.getByText(/made from a referral/)).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText(/^Doctor/).value).toBe(DR_TWO.staffId));
    await user.click(screen.getByRole("radio", { name: "New" }));
    await user.click(screen.getByRole("button", { name: /Create visit/ }));
    await waitFor(() => expect(api.to("POST", `/opd/patients/${PATIENT_ID}/visits`)).toHaveLength(1));
    const call = api.to("POST", `/opd/patients/${PATIENT_ID}/visits`)[0];
    expect(call.body).toMatchObject({ departmentId: SURGERY.id, doctorStaffId: DR_TWO.staffId, referralId: referral.id });
  });

  it("says when there is no open referral", async () => {
    mockApi({ "GET /auth/me": me(CODES), "GET /opd/referrals?status=OPEN": { body: { referrals: [] } } });
    renderApp({ path: "/opd/referrals" });
    expect(await screen.findByText("No open referral.")).toBeTruthy();
  });
});
