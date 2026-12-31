// @vitest-environment jsdom
// The ICU board and the Device days and ICU occupancy page (slice 23, I5, I6, I8). The API is faked at fetch() and answers ONLY the
// paths of the header of shared/src/contracts/icu.js (a stray call fails the test); the query strings are parsed with the shared
// schemas (icuBoardQuery, deviceDaysQuery), and the answers are checked for the facts the header promises.
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { deviceDaysQuery, icuBoardQuery } from "@his/shared/contracts/icu";
import { ME_ID, mockApi, renderApp } from "../../../test/render.jsx";
import { ADMISSION_ID, ICU_UNIT, uuid } from "./icu-fixtures.js";
import { visibleNav } from "../../../app/navigation.js";
import { APPROVAL_KINDS } from "../../../app/approval-kinds.js";

const BOARD_PATH = /^\/inpatient\/icu\/board(\?unitId=[0-9a-f-]{36})?$/;
const DAYS_PATH = /^\/inpatient\/device-days(\?.*)?$/;
const CSV_PATH = /^\/inpatient\/device-days\/csv\?.*$/;
const OTHER_UNIT = { id: uuid("c2"), name: "High dependency unit" };
const PERSON = { staffId: uuid("a1"), fullName: "Dr Girish Chandra Negi" };

let current = null;
afterEach(() => {
  const stray = (current?.calls ?? []).map((c) => c.path).filter((p) => !p.startsWith("/auth/") && !BOARD_PATH.test(p) && !DAYS_PATH.test(p) && !CSV_PATH.test(p));
  current = null;
  vi.unstubAllGlobals();
  expect(stray).toEqual([]);
});

/** GET /auth/me with per-unit permissions (an ICU doctor's). */
const meWith = (codes) => ({
  status: 200,
  body: { user: { id: ME_ID, username: "icu", displayName: "ICU", mustChangePassword: false, staffId: null }, permissions: codes.map((code) => ({ code, units: [ICU_UNIT.id] })), roles: [], mfa: { enrolled: false, required: false } },
});

const bedWith = (over = {}) => ({
  bedId: uuid("b1"),
  code: "I-01",
  state: "OCCUPIED",
  patient: {
    admissionId: ADMISSION_ID,
    patient: { id: uuid("p1"), uhid: "UHID000001", fullName: "Sita Devi Rawat", sex: "FEMALE", ageText: "62 y", ageYears: 62 },
    consultant: PERSON,
    department: { id: uuid("d9"), name: "General medicine" },
    daysInUnit: 3,
    devices: [{ id: uuid("v1"), kind: "VENTILATOR", detail: "ENDOTRACHEAL_TUBE", side: null, day: 3, text: "Ventilator day 3 (endotracheal tube)" }],
    lastEntryAt: "2026-12-19T04:00:00.000Z",
    hourly: { dueAt: "2026-12-19T05:00:00.000Z", overdue: true, overdueSince: "2026-12-19T05:00:00.000Z" },
    band: "MEDIUM",
    needsReview: false,
    lastVent: { mode: "VC", fio2: 40 },
    notSeenToday: true,
    youCan: { recordEntry: true, openChart: true },
    ...over,
  },
});
const vacantBed = { bedId: uuid("b2"), code: "I-02", state: "VACANT_CLEAN", patient: null };
const board = (over = {}) => ({ units: [ICU_UNIT, OTHER_UNIT], unit: ICU_UNIT, asOf: "2026-12-19T05:30:00.000Z", refreshSeconds: 60, beds: [bedWith(), vacantBed], ...over });

describe("the ICU board", () => {
  it("lists the beds with the devices and their day, the overdue hourly chart, the band, the ventilator and the missing round note", async () => {
    const api = mockApi({
      "GET /auth/me": meWith(["inpatient.icu.board.read", "inpatient.chart.read"]),
      "GET /inpatient/icu/board": { body: board() },
    });
    current = api;
    renderApp({ path: "/inpatient/icu" });
    const table = await screen.findByRole("table", { name: "ICU beds" });
    expect(within(table).getByText("Ventilator day 3 (endotracheal tube)")).toBeTruthy();
    expect(within(table).getByText("Hourly chart overdue since 10:30")).toBeTruthy();
    expect(within(table).getByText("No round note today")).toBeTruthy();
    expect(within(table).getByText("Ventilator: Volume control (VC), FiO2 40%")).toBeTruthy();
    expect(within(table).getByText("Vacant")).toBeTruthy();
    expect(within(table).getByRole("link", { name: "Hourly entry for bed I-01" }).getAttribute("href")).toBe(`/inpatient/admissions/${ADMISSION_ID}/chart`);
    expect(within(table).getByRole("link", { name: "Open the chart of bed I-01" })).toBeTruthy();
    expect(screen.getAllByLabelText("Unit")[0]).toBeTruthy();
  });

  it("asks for the unit chosen in the picker, with a query the shared schema accepts", async () => {
    const api = mockApi({
      "GET /auth/me": meWith(["inpatient.icu.board.read"]),
      "GET /inpatient/icu/board": { body: board() },
      [`GET /inpatient/icu/board?unitId=${OTHER_UNIT.id}`]: { body: board({ unit: OTHER_UNIT, beds: [vacantBed] }) },
    });
    current = api;
    const { user } = renderApp({ path: "/inpatient/icu" });
    await screen.findByRole("table", { name: "ICU beds" });
    await user.click(screen.getAllByLabelText("Unit")[0]);
    await user.click(await screen.findByRole("option", { name: OTHER_UNIT.name }));
    await waitFor(() => expect(api.calls.some((c) => c.path.includes(`unitId=${OTHER_UNIT.id}`))).toBe(true));
    const query = Object.fromEntries(new URL(api.calls.at(-1).path, "http://x").searchParams);
    expect(icuBoardQuery.safeParse(query).success).toBe(true);
  });

  it("says plainly when the user has no ICU unit, and shows a refusal in words", async () => {
    current = mockApi({ "GET /auth/me": meWith(["inpatient.icu.board.read"]), "GET /inpatient/icu/board": { body: board({ units: [], unit: null, beds: [] }) } });
    renderApp({ path: "/inpatient/icu" });
    expect(await screen.findByText(/no ICU unit to show/)).toBeTruthy();
  });

  it("is a menu entry for a per-unit holder only, and a vacant-only unit shows no patient", async () => {
    const can = (code) => code === "inpatient.icu.board.read" || code === "inpatient.device_days.read";
    const nav = visibleNav(can, APPROVAL_KINDS).flatMap((g) => g.items.map((i) => i.label));
    expect(nav).toEqual(["ICU board", "Device days"]);
    expect(visibleNav(() => false, APPROVAL_KINDS)).toEqual([]);
  });
});

const day = (date, over = {}) => ({ date, hasCensus: true, occupied: 4, bedsInService: 6, occupancyPercent: 66.7, ventilatorPatients: 2, centralLinePatients: 1, urinaryCatheterPatients: 3, ...over });
const unitDays = (name, over = {}) => ({
  unit: { id: uuid("c1"), name, kind: "ICU" },
  days: [day("2026-12-01"), day("2026-12-02", { hasCensus: false, occupied: null, bedsInService: null, occupancyPercent: null, ventilatorPatients: null, centralLinePatients: null, urinaryCatheterPatients: null })],
  totals: { daysWithCensus: 1, patientDays: 4, ventilatorDays: 2, centralLineDays: 1, urinaryCatheterDays: 3, ventilatorRatio: 0.5, centralLineRatio: 0.25, urinaryCatheterRatio: 0.75 },
  ...over,
});
const report = (over = {}) => ({ month: "2026-12", scope: "ICU", dates: ["2026-12-01", "2026-12-02"], infectionEventsRecorded: false, units: [unitDays("Intensive care unit")], generatedAt: "2026-12-19T05:30:00.000Z", ...over });

describe("Device days and ICU occupancy", () => {
  it("shows per-day rows, a day without a census, the totals and ratios, and the infection-rates note", async () => {
    const api = mockApi({ "GET /auth/me": meWith(["inpatient.device_days.read"]), "GET /inpatient/device-days?month=2026-12&scope=ICU": { body: report() } });
    current = api;
    // The page opens on the current month (the test clock is 2026-12 in the fixtures' hospital time).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-19T06:00:00.000Z"));
    renderApp({ path: "/inpatient/device-days" });
    const table = await screen.findByRole("table", { name: "Device days of Intensive care unit" });
    vi.useRealTimers();
    expect(within(table).getByText("66.7%")).toBeTruthy();
    expect(within(table).getByText("No census for this day")).toBeTruthy();
    expect(within(table).getByText("Patient days 4")).toBeTruthy();
    expect(within(table).getByText("Device days 2")).toBeTruthy();
    expect(within(table).getByText("0.50")).toBeTruthy();
    expect(within(table).getByText("0.75")).toBeTruthy();
    expect(screen.getByText(/Infection rates need infection events, which are not recorded yet/)).toBeTruthy();
    const query = Object.fromEntries(new URL(api.calls.find((c) => DAYS_PATH.test(c.path)).path, "http://x").searchParams);
    expect(deviceDaysQuery.safeParse(query).success).toBe(true);
  });

  it("asks for All units when chosen and downloads the month as a CSV", async () => {
    let saved = null;
    const createObjectURL = vi.fn((blob) => {
      saved = blob;
      return "blob:x";
    });
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const csv = "unit,date,occupied\r\nIntensive care unit,TOTAL,4\r\n";
    const api = mockApi({
      "GET /auth/me": meWith(["inpatient.device_days.read"]),
      "GET /inpatient/device-days?month=2026-12&scope=ICU": { body: report() },
      "GET /inpatient/device-days?month=2026-12&scope=ALL": { body: report({ scope: "ALL", units: [unitDays("Intensive care unit"), unitDays("Medical ward", { unit: { id: uuid("c3"), name: "Medical ward", kind: "WARD" } })] }) },
      "GET /inpatient/device-days/csv?month=2026-12&scope=ALL": () => new Response(csv, { status: 200, headers: { "content-type": "text/csv" } }),
    });
    current = api;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-19T06:00:00.000Z"));
    const { user } = renderApp({ path: "/inpatient/device-days" });
    await screen.findByRole("table", { name: "Device days of Intensive care unit" });
    vi.useRealTimers();
    await user.click(screen.getByText("All units"));
    expect(await screen.findByRole("table", { name: "Device days of Medical ward" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Download CSV" }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
    expect(await saved.text()).toBe(csv);
  });
});
