// @vitest-environment jsdom
// The emergency screens, with the API faked at fetch() in the shapes of shared/src/contracts/emergency.js.
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { PATIENT_ID, UHID, uuid } from "../opd/test-fixtures.js";

const CASE_ID = uuid("e1");
const DOCTOR = { staffId: uuid("a1"), fullName: "Dr Zqone Kxw" };
const EDPATIENT = { id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj", sex: "FEMALE", ageText: "40 y", ageYears: 40, ageEstimated: false, isUnknown: false };

function boardRow(over = {}) {
  return {
    encounterId: CASE_ID,
    visitNo: "1234567897",
    version: 0,
    patient: EDPATIENT,
    arrivalMode: "AMBULANCE",
    category: "RED",
    categoryName: "Immediate",
    isMlc: true,
    arrivedAt: "2026-12-17T04:00:00.000Z",
    firstTriagedAt: "2026-12-17T04:02:00.000Z",
    doctorFirstSeenAt: null,
    disposedAt: null,
    departedAt: null,
    minutesSinceArrival: 12,
    arrivalToTriageMinutes: 2,
    arrivalToDoctorMinutes: null,
    targetMinutes: 0,
    overdue: true,
    doctor: null,
    state: "WAITING_FOR_DOCTOR",
    dispositionKind: null,
    ...over,
  };
}

const TODAY = {
  today: "2026-12-17",
  arrivals: 4,
  open: 2,
  byDisposition: { ADMIT: 1, HOME: 1, OPD: 0, LAMA: 0, DEATH: 0, REFERRED_OUT: 0 },
  conversionRatePercent: 50,
};

function caseDetail(over = {}) {
  return {
    ...boardRow({ state: "WAITING_FOR_TRIAGE", category: null, categoryName: null, firstTriagedAt: null, overdue: false, targetMinutes: null, isMlc: false }),
    unitId: uuid("u1"),
    broughtBy: null,
    chiefComplaint: null,
    triage: [],
    lastVitalsId: null,
    noteSigned: false,
    youAreCurrentDoctor: false,
    mlcId: null,
    notedUhid: null,
    dues: { duesPaise: 0, status: "SETTLED", payerKind: "CASH" },
    medication: { lines: [], entries: [] },
    disposition: null,
    handover: null,
    ...over,
  };
}

const NURSE = ["patients.patient.read", "ed.case.read", "ed.case.register", "ed.triage.record"];

describe("Emergency screens", () => {
  it("the board shows the red overdue wait, the MLC badge and today's conversion rate", async () => {
    mockApi({
      "GET /auth/me": me(NURSE),
      "POST /ed/board": { body: { now: "2026-12-17T04:12:00.000Z", refreshSeconds: 30, cases: [boardRow()] } },
      "GET /ed/today": { body: TODAY },
    });
    renderApp({ path: "/ed/board" });
    expect(await screen.findByText("Qwertyu Asdfghj")).toBeTruthy();
    const overdue = document.querySelector('[data-overdue="true"]');
    expect(overdue).toBeTruthy();
    expect(overdue.textContent).toMatch(/12 min/);
    expect(screen.getByText("MLC")).toBeTruthy();
    expect(await screen.findByText("50%")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "New arrival" }).length).toBe(2);
  });

  it("the board without any case says so", async () => {
    mockApi({
      "GET /auth/me": me(NURSE),
      "POST /ed/board": { body: { now: "2026-12-17T04:12:00.000Z", refreshSeconds: 30, cases: [] } },
      "GET /ed/today": { body: { ...TODAY, arrivals: 0, open: 0, conversionRatePercent: null } },
    });
    renderApp({ path: "/ed/board" });
    expect(await screen.findByText("No emergency case is open.")).toBeTruthy();
    expect(await screen.findByText("no arrivals yet")).toBeTruthy();
  });

  it("a user without ed.case.read is refused the board", async () => {
    mockApi({ "GET /auth/me": me(["patients.patient.read"]) });
    renderApp({ path: "/ed/board" });
    expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
  });

  it("the case page offers triage to a nurse and no doctor or disposition cards", async () => {
    mockApi({
      "GET /auth/me": me(NURSE),
      ["GET /ed/cases/" + CASE_ID]: { body: { case: caseDetail() } },
      "GET /ed/triage-scale": { body: { scale: { versionId: uuid("s1"), versionNo: 1, status: "APPROVED", categories: [{ category: "RED", name: "Immediate", targetMinutes: 0, rank: 0 }, { category: "YELLOW", name: "Urgent", targetMinutes: 30, rank: 1 }, { category: "GREEN", name: "Standard", targetMinutes: 120, rank: 2 }] } } },
    });
    renderApp({ path: `/ed/cases/${CASE_ID}` });
    expect(await screen.findByRole("heading", { name: "Triage" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take this case" })).toBeNull();
    expect(screen.queryByLabelText("Disposition")).toBeNull();
  });

  it("a doctor sees Take this case on an untaken case and posts the case version", async () => {
    const api = mockApi({
      "GET /auth/me": me(["patients.patient.read", "ed.case.read", "ed.treatment.take"]),
      ["GET /ed/cases/" + CASE_ID]: { body: { case: caseDetail({ state: "WAITING_FOR_DOCTOR", version: 3 }) } },
      ["POST /ed/cases/" + CASE_ID + "/take"]: { body: { case: caseDetail({ state: "WITH_DOCTOR", version: 4, doctor: DOCTOR, youAreCurrentDoctor: true }) } },
    });
    const { user } = renderApp({ path: `/ed/cases/${CASE_ID}` });
    await user.click(await screen.findByRole("button", { name: "Take this case" }));
    expect(await screen.findByText("You are treating this patient.")).toBeTruthy();
    expect(api.to("POST", `/ed/cases/${CASE_ID}/take`)[0].body).toEqual({ version: 3, reason: null });
  });

  it("the MLC card shows the badge only to a user who cannot read MLC, and the MLC register needs ed.mlc.read", async () => {
    mockApi({
      "GET /auth/me": me(["patients.patient.read", "ed.case.read"]),
      ["GET /ed/cases/" + CASE_ID]: { body: { case: caseDetail({ isMlc: true, mlcId: null }) } },
    });
    renderApp({ path: `/ed/cases/${CASE_ID}` });
    expect((await screen.findAllByText("MLC")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Mark as MLC/i })).toBeNull();

    mockApi({ "GET /auth/me": me(["patients.patient.read", "ed.case.read"]) });
    renderApp({ path: "/ed/mlc" });
    expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
  });

  it("the Emergency menu shows its places by permission", async () => {
    mockApi({
      "GET /auth/me": me(NURSE),
      "POST /ed/board": { body: { now: "2026-12-17T04:12:00.000Z", refreshSeconds: 30, cases: [] } },
      "GET /ed/today": { body: TODAY },
    });
    renderApp({ path: "/ed/board" });
    await screen.findByText("No emergency case is open.");
    const nav = screen.getAllByRole("navigation")[0];
    expect(within(nav).getByText("Emergency board")).toBeTruthy();
    expect(within(nav).getByText("New arrival")).toBeTruthy();
    expect(within(nav).queryByText("MLC register")).toBeNull();
  });
});
