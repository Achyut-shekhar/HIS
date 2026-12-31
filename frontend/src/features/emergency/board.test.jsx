// @vitest-environment jsdom
// The Emergency board: category colour and name, the waiting time against the target (red when overdue), the arrival-to-triage
// and arrival-to-doctor times, the badges, the state words and today's counts. The API is faked at fetch().
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { uuid } from "../opd/test-fixtures.js";
import { BOARD, boardRow, CASE_ID, DOCTOR, EDPATIENT, TODAY, UNKNOWN_PATIENT } from "./test-fixtures.js";

const READER = ["patients.patient.read", "ed.case.read"];
const rowOf = (name) => screen.getByRole("link", { name: `Open the case of ${name}` }).closest("tr");

describe("Emergency board", () => {
  it("shows each case with its timings, the overdue one in red, the badges and the states", async () => {
    const rows = [
      boardRow({ encounterId: uuid("e1"), isMlc: true }), // RED, waiting 12 min, target 0: overdue
      boardRow({ encounterId: uuid("e2"), patient: { ...EDPATIENT, id: uuid(71), fullName: "Yellowq Patient" }, category: "YELLOW", categoryName: "Urgent", targetMinutes: 30, minutesSinceArrival: 10, overdue: false, arrivalToTriageMinutes: 3 }),
      boardRow({ encounterId: uuid("e3"), patient: { ...EDPATIENT, id: uuid(72), fullName: "Greenq Patient" }, category: "GREEN", categoryName: "Standard", targetMinutes: 120, minutesSinceArrival: 70, overdue: false, state: "WITH_DOCTOR", doctor: DOCTOR, doctorFirstSeenAt: "2026-12-17T04:40:00.000Z", arrivalToDoctorMinutes: 40 }),
      boardRow({ encounterId: uuid("e4"), patient: UNKNOWN_PATIENT, category: null, categoryName: null, firstTriagedAt: null, arrivalToTriageMinutes: null, targetMinutes: null, overdue: false, minutesSinceArrival: 4, state: "WAITING_FOR_TRIAGE" }),
      boardRow({ encounterId: uuid("e5"), patient: { ...EDPATIENT, id: uuid(73), fullName: "Disposedq Patient" }, category: "YELLOW", categoryName: "Urgent", overdue: false, state: "DISPOSED", dispositionKind: "ADMIT", doctor: DOCTOR, arrivalToDoctorMinutes: 15, doctorFirstSeenAt: "2026-12-17T04:15:00.000Z" }),
    ];
    mockApi({ "GET /auth/me": me(READER), "POST /ed/board": BOARD(rows), "GET /ed/today": { body: TODAY } });
    renderApp({ path: "/ed/board" });
    const table = await screen.findByRole("table", { name: "Emergency cases" });

    const red = rowOf("Qwertyu Asdfghj");
    expect(within(red).getByText("Red: Immediate")).toBeTruthy();
    expect(within(red).getByText("MLC")).toBeTruthy();
    expect(within(red).getByText("waiting 12 min (target 0 min)")).toBeTruthy();
    expect(within(red).getByText("Overdue")).toBeTruthy();
    expect(within(red).getByText("No doctor yet")).toBeTruthy();
    expect(within(red).getByText("Waiting for doctor")).toBeTruthy();
    expect(red.getAttribute("data-overdue")).toBe("true");
    expect(red.querySelector('[data-overdue="true"]').textContent).toContain("waiting 12 min");

    const yellow = rowOf("Yellowq Patient");
    expect(within(yellow).getByText("Yellow: Urgent")).toBeTruthy();
    expect(within(yellow).getByText("waiting 10 min (target 30 min)")).toBeTruthy();
    expect(yellow.getAttribute("data-overdue")).toBeNull();
    expect(yellow.querySelector("[data-overdue]")).toBeNull();
    expect(within(yellow).getByText("3 min")).toBeTruthy(); // arrival to triage

    const green = rowOf("Greenq Patient");
    expect(within(green).getByText("Green: Standard")).toBeTruthy();
    expect(within(green).getByText("40 min")).toBeTruthy(); // arrival to doctor
    expect(within(green).getByText("Dr Zqone Kxw")).toBeTruthy();
    expect(within(green).getByText("With doctor")).toBeTruthy();

    const unknown = rowOf("Unknown male, about 35");
    expect(within(unknown).getByText("Not triaged")).toBeTruthy();
    expect(within(unknown).getByText("Unknown patient")).toBeTruthy();
    expect(within(unknown).getByText("Waiting for triage")).toBeTruthy();

    expect(within(rowOf("Disposedq Patient")).getByText("Disposed: Admit")).toBeTruthy();
    expect(within(table).getAllByRole("row")).toHaveLength(6);
  });

  it("shows today's counts and the conversion rate, and what the rate means", async () => {
    mockApi({ "GET /auth/me": me(READER), "POST /ed/board": BOARD([boardRow()]), "GET /ed/today": { body: TODAY } });
    renderApp({ path: "/ed/board" });
    const card = await screen.findByLabelText("Today's counts");
    expect(card.textContent).toContain("Arrivals today: 4");
    expect(card.textContent).toContain("Open now: 2");
    expect(card.textContent).toContain("Conversion rate: 50%");
    expect(card.textContent).toContain("Admit: 1");
    expect(card.textContent).toContain("Home: 1");
    expect(card.textContent).toContain("The conversion rate is the patients admitted, sent home or sent to OPD, out of all arrivals today.");
  });

  it("the switch asks for the cases handed over in the last 24 hours; the first read is not passive", async () => {
    const api = mockApi({ "GET /auth/me": me(READER), "POST /ed/board": BOARD([]), "GET /ed/today": { body: TODAY } });
    const { user } = renderApp({ path: "/ed/board" });
    await screen.findByText("No emergency case is open.");
    expect(api.to("POST", "/ed/board")[0].body).toEqual({ includeHandedOver: false });
    expect(api.to("POST", "/ed/board")[0].headers["X-HIS-Passive"]).toBeUndefined();
    await user.click(screen.getByLabelText("Also show the cases handed over in the last 24 hours"));
    await waitFor(() => expect(api.to("POST", "/ed/board").some((c) => c.body.includeHandedOver === true)).toBe(true));
    expect(screen.getByText(/The board updates every 30 seconds/)).toBeTruthy();
  });

  it("a case links to its page, and the New arrival button needs ed.case.register", async () => {
    mockApi({ "GET /auth/me": me(READER), "POST /ed/board": BOARD([boardRow()]), "GET /ed/today": { body: TODAY } });
    renderApp({ path: "/ed/board" });
    expect((await screen.findByRole("link", { name: "Open the case of Qwertyu Asdfghj" })).getAttribute("href")).toBe(`/ed/cases/${CASE_ID}`);
    expect(screen.queryByRole("link", { name: "New arrival" })).toBeNull();
  });
});
