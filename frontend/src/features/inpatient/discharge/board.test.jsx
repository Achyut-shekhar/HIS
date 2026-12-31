// @vitest-environment jsdom
// The Discharges board (slice 24, D11): rows scoped by the server, the clock, the step ticks with their links, Patient left with the gate pass
// number, and the 60-second read. The API is faked at fetch() and answers ONLY the routes of the header of shared/src/contracts/discharge.js.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { DISCHARGE_BOARD_REFRESH_SECONDS, departureRequest, dischargeBoardQuery } from "@his/shared/contracts/discharge";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { stepState } from "./DischargesPage.jsx";
import { ADMISSION_ID, PATIENT, WHO, uuid } from "./discharge-fixtures.js";
const CONSULTANT = WHO;

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/discharge.js"), "utf8").replace(/[ \t]+/g, " ");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const BOARD = "/inpatient/discharges";
const DEPARTURE = `/inpatient/admissions/${ADMISSION_ID}/departure`;
const GATE = "GP-2627-000003";

function inHeader(call) {
  const [path, query] = call.path.replace(UUID, ":id").split("?");
  return HEADER.includes(`// ${call.method} ${path}${query === undefined ? " " : "?"}`);
}
function noStrangeCalls(api) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me") continue;
    expect(inHeader(c), `${c.method} ${c.path} is not in the header of shared/src/contracts/discharge.js`).toBe(true);
  }
}

const steps = (over = {}) => ({ SUMMARY_SIGNED: true, NURSING_CLEARANCE: true, PHARMACY_CLEARANCE: false, FINAL_BILL: "NONE", SETTLED: false, GATE_PASS: "NONE", LEFT: false, ...over });
const row = (over = {}) => ({
  admissionId: ADMISSION_ID,
  ipNo: "IP-2627-000001",
  patient: PATIENT,
  ward: { id: uuid("w1"), name: "Medical ward" },
  bed: { id: uuid("b1"), code: "MW-01" },
  consultant: CONSULTANT,
  department: { id: uuid("d1"), name: "Medicine" },
  adviceAt: "2026-12-20T03:00:00.000Z",
  expectedDepartureAt: "2026-12-20T09:00:00.000Z",
  clock: { minutes: 130, text: "2 h 10 min", adviceDate: "2026-12-20", endDate: "2026-12-20" },
  left: null,
  steps: steps(),
  youCan: { openChart: true, openDischarge: true, openBill: false, recordDeparture: false },
  ...over,
});
const board = (rows, over = {}) => ({ now: "2026-12-20T05:10:00.000Z", refreshSeconds: DISCHARGE_BOARD_REFRESH_SECONDS, view: "ADVISED", units: [], departments: [], rows, ...over });
const READ = ["inpatient.discharge.read"];

async function open({ codes = READ, rows = [row()], routes = {}, extra = {} }) {
  const api = mockApi({ "GET /auth/me": me(codes), ...Object.fromEntries(["ADVISED", "LEFT_TODAY", "ALL"].map((view) => [`GET ${BOARD}?view=${view}`, { body: board(rows, { view, ...extra }) }])), ...routes });
  const utils = renderApp({ path: BOARD });
  await screen.findByRole("heading", { name: "Discharges" });
  return { api, ...utils };
}

describe("step ticks", () => {
  it("reads the final bill and the gate pass states", () => {
    expect(stepState("FINAL_BILL", "CURRENT")).toEqual({ done: true, text: "current" });
    expect(stepState("FINAL_BILL", "NOT_CURRENT")).toEqual({ done: false, text: "not current" });
    expect(stepState("GATE_PASS", "VALID").done).toBe(true);
    expect(stepState("GATE_PASS", "VOID").done).toBe(false);
    expect(stepState("GATE_PASS", "USED").done).toBe(true);
    expect(stepState("SUMMARY_SIGNED", false)).toEqual({ done: false, text: "not yet" });
  });
});

describe("the Discharges board", () => {
  it("lists the advised patients with the clock and a tick or a cross for every step, and no money", async () => {
    const { api } = await open({});
    const table = await screen.findByRole("table", { name: "Discharges" });
    expect(table.textContent).toContain(PATIENT.fullName);
    expect(table.textContent).toContain("Medical ward, MW-01");
    expect(table.textContent).toContain("Advice to now: 2 h 10 min");
    expect(within(table).getByLabelText("Summary signed: done")).toBeTruthy();
    expect(within(table).getByLabelText("Pharmacy clearance: not yet")).toBeTruthy();
    expect(within(table).getByLabelText("Gate pass: not yet")).toBeTruthy();
    expect(document.body.textContent).not.toContain("₹");
    const [first] = api.to("GET", `${BOARD}?view=ADVISED`);
    expect(() => dischargeBoardQuery.parse({ view: "ADVISED" })).not.toThrow();
    expect(first).toBeTruthy();
    expect(screen.getByText(new RegExp(`updates every ${DISCHARGE_BOARD_REFRESH_SECONDS} seconds`))).toBeTruthy();
    noStrangeCalls(api);
  });

  it("links the clinical steps to the chart and the money steps to the bill only for those allowed", async () => {
    await open({ rows: [row({ youCan: { openChart: true, openDischarge: true, openBill: true, recordDeparture: false }, steps: steps({ FINAL_BILL: "NOT_CURRENT" }) })] });
    const table = await screen.findByRole("table", { name: "Discharges" });
    const summary = within(table).getByLabelText("Summary signed: done").closest("a");
    expect(summary.getAttribute("href")).toBe(`/inpatient/admissions/${ADMISSION_ID}/chart`);
    const bill = within(table).getByLabelText("Final bill: not current").closest("a");
    expect(bill.getAttribute("href")).toBe(`/billing/inpatient-bills/${ADMISSION_ID}`);
    expect(within(table).getByLabelText("Left: not yet").closest("a")).toBeNull();
  });

  it("shows no chart link or chart step links to a reader who may not open the chart", async () => {
    await open({ rows: [row({ youCan: { openChart: false, openDischarge: true, openBill: false, recordDeparture: false } })] });
    const table = await screen.findByRole("table", { name: "Discharges" });
    expect(within(table).queryByText("Open chart")).toBeNull();
    expect(within(table).getByLabelText("Summary signed: done").closest("a")).toBeNull();
  });

  it("gives no bill link and no Patient left button to a reader who may not", async () => {
    await open({});
    const table = await screen.findByRole("table", { name: "Discharges" });
    expect(within(table).getByLabelText("Final bill: not yet").closest("a")).toBeNull();
    expect(screen.queryByRole("link", { name: /Open the bill/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Patient left/ })).toBeNull();
  });

  it("shows who left today with the departure time and the advice-to-departure time", async () => {
    await open({ rows: [row({ left: { at: "2026-12-20T08:30:00.000Z", adviceToDepartureMinutes: 330 }, clock: { minutes: 330, text: "5 h 30 min", adviceDate: "2026-12-20", endDate: "2026-12-20" }, steps: steps({ LEFT: true, GATE_PASS: "USED" }) })] });
    const table = await screen.findByRole("table", { name: "Discharges" });
    expect(table.textContent).toContain("Advice to departure: 5 h 30 min");
    expect(table.textContent).toMatch(/Left .*20|Left /);
    expect(within(table).getByLabelText("Gate pass: used: the patient left")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Patient left/ })).toBeNull();
  });

  it("asks for the view, the ward and the department with ids and fixed words only", async () => {
    const units = [{ id: uuid("a1"), name: "Medical ward" }];
    const { api, user } = await open({ extra: { units } });
    await user.click(screen.getByText("Left today"));
    await waitFor(() => expect(api.to("GET", `${BOARD}?view=LEFT_TODAY`).length).toBeGreaterThan(0));
    for (const c of api.calls.filter((x) => x.path.startsWith(BOARD))) {
      const q = Object.fromEntries(new URL(c.path, "http://x").searchParams);
      expect(() => dischargeBoardQuery.parse(q)).not.toThrow();
    }
  });

  it("records Patient left with the gate pass number, refuses a wrong number in words, and refreshes", async () => {
    const mine = row({ youCan: { openChart: true, openDischarge: true, openBill: false, recordDeparture: true }, steps: steps({ GATE_PASS: "VALID" }) });
    const answers = [
      { status: 409, body: { code: "gate_pass_mismatch", title: "x", reason: "NOT_THIS_ADMISSION" } },
      { body: { end: { kind: "DISCHARGED", endedAt: "2026-12-20T08:30:00.000Z", recordedBy: WHO }, admission: { id: ADMISSION_ID, status: "ENDED" }, bed: { id: uuid("b1"), code: "MW-01", state: "VACANT_DIRTY" }, gatePass: {} } },
    ];
    const { api, user } = await open({ codes: [...READ, "inpatient.departure.record"], rows: [mine], routes: { [`POST ${DEPARTURE}`]: answers } });
    await user.click(await screen.findByRole("button", { name: `Patient left: ${PATIENT.fullName}` }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Gate pass number/), "not a number");
    await user.click(within(dialog).getByRole("button", { name: "Patient left" }));
    expect(await within(dialog).findByText(/Enter the gate pass number as printed/)).toBeTruthy();
    expect(api.to("POST", DEPARTURE)).toHaveLength(0);
    await user.clear(within(dialog).getByLabelText(/Gate pass number/));
    await user.type(within(dialog).getByLabelText(/Gate pass number/), ` ${GATE.toLowerCase()} `);
    await user.click(within(dialog).getByRole("button", { name: "Patient left" }));
    expect(await within(dialog).findByText("This gate pass belongs to another patient")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Patient left" }));
    await waitFor(() => expect(api.to("POST", DEPARTURE)).toHaveLength(2));
    for (const c of api.to("POST", DEPARTURE)) {
      expect(() => departureRequest.parse(c.body)).not.toThrow();
      expect(c.body).toEqual({ gatePassNumber: GATE });
    }
    expect(await screen.findByText(/has left. The bed goes to cleaning/)).toBeTruthy();
    noStrangeCalls(api);
  });

  it("is not offered without inpatient.discharge.read", async () => {
    mockApi({ "GET /auth/me": me(["inpatient.chart.read"]) });
    renderApp({ path: BOARD });
    expect(await screen.findByText(/You do not have access/)).toBeTruthy();
  });
});
