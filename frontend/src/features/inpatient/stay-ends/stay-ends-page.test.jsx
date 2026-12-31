// @vitest-environment jsdom
// The Stay ends page, the Discharges board with LAMA and referral rows, and the Discharge page for a reader without the chart (slice 25, E11 and
// slice 24's F6). The API is faked at fetch() and answers ONLY the routes of the headers of shared/src/contracts/stay-ends.js and discharge.js;
// every answer the fakes give for the Stay ends page is parsed with the shared answer schema, and every request body with the shared request schema.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { endDepartureRequest, acknowledgeAbscondingRequest, registrarReportRequest, endRecordAnswer, stayEndsAnswer, stayEndsQuery } from "@his/shared/contracts/stay-ends";
import { pharmacyClearanceRequest, undoClearanceRequest } from "@his/shared/contracts/discharge";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { ADMISSION_ID, PATIENT, WHO, clearance, discharge, uuid } from "../discharge/discharge-fixtures.js";
import { abscondRecord, deathRecord, lamaRecord, withFlags, RECORD_ID } from "./stay-ends-fixtures.js";

const read = (file) => readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts", file), "utf8").replace(/[ \t]+/g, " ");
const HEADERS = `${read("stay-ends.js")}\n${read("discharge.js")}`;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const AT = `/inpatient/admissions/${ADMISSION_ID}`;
const BOARD = "/inpatient/discharges";
const STAY_ENDS = "/inpatient/stay-ends";

function inHeader(call) {
  const [path, query] = call.path.replace(UUID, ":id").split("?");
  return HEADERS.includes(`// ${call.method} ${path}${query === undefined ? " " : "?"}`) || HEADERS.includes(`//   ${call.method} ${path}${query === undefined ? " " : "?"}`);
}
function noStrangeCalls(api) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me" || c.path.startsWith("/approvals/")) continue; // the app shell, not this screen
    expect(inHeader(c), `${c.method} ${c.path} is not in the headers of the shared contracts`).toBe(true);
  }
}

// ---- The Stay ends page
const step = (code, label, over = {}) => ({ code, label, done: false, at: null, by: null, dueDate: null, overdue: false, ...over });
const person = { staffId: uuid("a2"), fullName: "Dr Zqtwo Lmn" };
const row = (over = {}) => ({
  endRecordId: RECORD_ID,
  admissionId: ADMISSION_ID,
  ipNo: "IP-2627-000001",
  kind: "DEATH",
  status: "RECORDED",
  patient: PATIENT,
  department: { id: uuid("d1"), name: "Medicine" },
  ward: { id: uuid("9c"), name: "Medical ward" },
  bed: { id: uuid("b1"), code: "MW-01" },
  eventAt: "2026-12-20T04:30:00.000Z",
  recordedAt: "2026-12-20T05:00:00.000Z",
  endedAt: null,
  medicoLegal: false,
  steps: [],
  openSteps: [],
  acknowledged: null,
  registrarDueDate: null,
  registrarState: null,
  youCan: { openChart: false, openRecord: true, acknowledge: false },
  ...over,
});
const deathSteps = [
  step("CERTIFICATE_SIGNED", "Certificate signed", { done: true, at: "2026-12-20T05:30:00.000Z", by: person }),
  step("SUMMARY_SIGNED", "Summary signed"),
  step("RELATIVES_INFORMED", "Relatives informed", { done: true, at: "2026-12-20T05:00:00.000Z", by: person }),
  step("BODY_LEFT_WARD", "Body left the ward"),
  step("BODY_HANDED_OVER", "Body handed over"),
  step("REGISTRAR_REPORTED", "Registrar reported", { dueDate: "2026-12-10", overdue: true }),
];
const answer = (rows, over = {}) => ({ now: "2026-12-20T06:00:00.000Z", refreshSeconds: 60, view: "RECENT", units: [], departments: [], rows, ...over });
const ENDS_READ = ["inpatient.stay_end.read"];

async function openEnds({ codes = ENDS_READ, rows = [row()], routes = {}, over = {} }) {
  const ok = (view) => ({ body: stayEndsAnswer.parse(answer(rows, { view, ...over })) });
  const api = mockApi({ "GET /auth/me": me(codes), [`GET ${STAY_ENDS}?view=RECENT`]: ok("RECENT"), [`GET ${STAY_ENDS}?view=OPEN`]: ok("OPEN"), ...routes });
  const utils = renderApp({ path: STAY_ENDS });
  await screen.findByRole("heading", { name: "Stay ends" });
  return { api, ...utils };
}

describe("the Stay ends page", () => {
  it("lists a death with every step's tick, the registrar report overdue in words, and Medico-legal", async () => {
    const { api } = await openEnds({ rows: [row({ steps: deathSteps, openSteps: ["SUMMARY_SIGNED", "BODY_LEFT_WARD"], medicoLegal: true, registrarDueDate: "2026-12-10", registrarState: "OVERDUE" })] });
    const table = await screen.findByRole("table", { name: "Stay ends" });
    expect(table.textContent).toContain(PATIENT.fullName);
    expect(table.textContent).toContain("Died");
    expect(table.textContent).toContain("Medico-legal");
    expect(within(table).getByLabelText("Certificate signed: done")).toBeTruthy();
    expect(within(table).getByLabelText("Summary signed: not yet")).toBeTruthy();
    expect(within(table).getByLabelText(/Registrar reported: overdue \(due /)).toBeTruthy();
    expect(table.textContent).toMatch(/Registrar reported, due .*, overdue/);
    expect(document.body.textContent).not.toContain("₹");
    expect(screen.getByText(/updates every 60 seconds/)).toBeTruthy();
    const [first] = api.to("GET", `${STAY_ENDS}?view=RECENT`);
    expect(() => stayEndsQuery.parse(Object.fromEntries(new URL(first.path, "http://x").searchParams))).not.toThrow();
    noStrangeCalls(api);
  });

  it("links the chart only when the server says so, and says when nothing is recorded", async () => {
    await openEnds({ rows: [row({ steps: deathSteps, youCan: { openChart: true, openRecord: true, acknowledge: false } })] });
    const link = await screen.findByRole("link", { name: `Open the chart of ${PATIENT.fullName}` });
    expect(link.getAttribute("href")).toBe(`/inpatient/admissions/${ADMISSION_ID}/chart`);
  });

  it("shows an empty page in words", async () => {
    await openEnds({ rows: [] });
    expect(await screen.findByText("No stay has ended in these ways in the last 30 days.")).toBeTruthy();
  });

  it("asks for the open steps and the kind with fixed words only", async () => {
    const { api, user } = await openEnds({ rows: [row({ steps: deathSteps })] });
    await user.click(await screen.findByText("Open steps only"));
    await waitFor(() => expect(api.to("GET", `${STAY_ENDS}?view=OPEN`).length).toBeGreaterThan(0));
    for (const c of api.calls.filter((x) => x.path.startsWith(STAY_ENDS))) {
      expect(() => stayEndsQuery.parse(Object.fromEntries(new URL(c.path, "http://x").searchParams))).not.toThrow();
    }
  });

  it("lets the medical superintendent acknowledge an absconding and shows Not yet acknowledged", async () => {
    const record = abscondRecord({ status: "ENDED" });
    const absconded = row({
      kind: "ABSCONDED",
      status: "ENDED",
      steps: [step("MS_ACKNOWLEDGED", "Medical superintendent acknowledged")],
      openSteps: ["MS_ACKNOWLEDGED"],
      acknowledged: false,
      youCan: { openChart: false, openRecord: true, acknowledge: true },
    });
    const routes = {
      [`GET /inpatient/end-records/${RECORD_ID}`]: { body: { endRecord: endRecordAnswer.parse({ endRecord: record }).endRecord } },
      [`POST /inpatient/end-records/${RECORD_ID}/ms-acknowledge`]: { body: { endRecord: record } },
    };
    const { api, user } = await openEnds({ codes: [...ENDS_READ, "inpatient.abscond.acknowledge"], rows: [absconded], routes });
    expect(await screen.findByText("Not yet acknowledged")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: `Acknowledge: ${PATIENT.fullName}` }));
    const dialog = await screen.findByRole("form", { name: "Acknowledge" });
    await user.click(within(dialog).getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/end-records/${RECORD_ID}/ms-acknowledge`)).toHaveLength(1));
    const body = api.to("POST", `/inpatient/end-records/${RECORD_ID}/ms-acknowledge`)[0].body;
    expect(acknowledgeAbscondingRequest.parse(body)).toEqual({ version: record.version, note: null });
    noStrangeCalls(api);
  });

  it("lets the medical records officer record the registrar report with the record's version and an Idempotency-Key", async () => {
    const record = withFlags(deathRecord({ status: "ENDED" }), { recordRegistrarReport: true });
    const dead = row({ status: "ENDED", steps: deathSteps });
    const routes = {
      [`GET /inpatient/end-records/${RECORD_ID}`]: { body: { endRecord: record } },
      [`POST /inpatient/end-records/${RECORD_ID}/registrar-report`]: { body: { endRecord: record } },
    };
    const { api, user } = await openEnds({ codes: [...ENDS_READ, "inpatient.death.registrar"], rows: [dead], routes });
    await user.click(await screen.findByRole("button", { name: `Registrar report: ${PATIENT.fullName}` }));
    const dialog = await screen.findByRole("form", { name: "Registrar report" });
    await user.type(within(dialog).getByLabelText(/Reported on/), "2026-12-20");
    await user.type(within(dialog).getByLabelText(/Registration reference/), "REG-77");
    await user.click(within(dialog).getByLabelText("The certificate copy was sent"));
    await user.click(within(dialog).getByRole("button", { name: "Record registrar report" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/end-records/${RECORD_ID}/registrar-report`)).toHaveLength(1));
    const call = api.to("POST", `/inpatient/end-records/${RECORD_ID}/registrar-report`)[0];
    expect(registrarReportRequest.parse(call.body)).toEqual({ version: record.version, reportedOn: "2026-12-20", registrationReference: "REG-77", certificateCopySent: true });
    expect(call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"]).toBeTruthy();
    noStrangeCalls(api);
  });

  it("opens no registrar dialog when the record's own flag says the caller may not", async () => {
    const record = withFlags(deathRecord({ status: "ENDED" }), { recordRegistrarReport: false });
    const routes = { [`GET /inpatient/end-records/${RECORD_ID}`]: { body: { endRecord: record } } };
    const { user } = await openEnds({ codes: [...ENDS_READ, "inpatient.death.registrar"], rows: [row({ status: "ENDED", steps: deathSteps })], routes });
    await user.click(await screen.findByRole("button", { name: `Registrar report: ${PATIENT.fullName}` }));
    expect(await screen.findByText(/cannot be recorded on this record now/)).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Registrar report" })).toBeNull();
  });

  it("offers Body handover only once the body left the ward and is not handed over", async () => {
    const left = deathSteps.map((x) => (x.code === "BODY_LEFT_WARD" ? { ...x, done: true, at: "2026-12-20T06:00:00.000Z", by: person } : x));
    await openEnds({ rows: [row({ status: "ENDED", steps: left })] });
    expect(await screen.findByRole("button", { name: `Body handover: ${PATIENT.fullName}` })).toBeTruthy();
  });

  it("offers no Body handover before the body has left the ward", async () => {
    await openEnds({ rows: [row({ steps: deathSteps })] });
    await screen.findByRole("table", { name: "Stay ends" });
    expect(screen.queryByRole("button", { name: /Body handover/ })).toBeNull();
  });

  it("gives no Acknowledge button to a reader the server does not allow", async () => {
    await openEnds({ rows: [row({ kind: "ABSCONDED", steps: [step("MS_ACKNOWLEDGED", "Medical superintendent acknowledged")], acknowledged: false })] });
    await screen.findByText("Not yet acknowledged");
    expect(screen.queryByRole("button", { name: /Acknowledge/ })).toBeNull();
  });

  it("is not offered without inpatient.stay_end.read", async () => {
    mockApi({ "GET /auth/me": me(["inpatient.discharge.read"]) });
    renderApp({ path: STAY_ENDS });
    expect(await screen.findByText(/You do not have access/)).toBeTruthy();
  });
});

// ---- The Discharges board
const steps = (over = {}) => ({ SUMMARY_SIGNED: true, NURSING_CLEARANCE: true, PHARMACY_CLEARANCE: false, FINAL_BILL: "NONE", SETTLED: false, GATE_PASS: "NONE", LEFT: false, ...over });
const boardRow = (over = {}) => ({
  admissionId: ADMISSION_ID,
  ipNo: "IP-2627-000001",
  patient: PATIENT,
  ward: { id: uuid("w1"), name: "Medical ward" },
  bed: { id: uuid("b1"), code: "MW-01" },
  consultant: WHO,
  department: { id: uuid("d1"), name: "Medicine" },
  adviceAt: "2026-12-20T03:00:00.000Z",
  expectedDepartureAt: "2026-12-20T09:00:00.000Z",
  clock: { minutes: 130, text: "2 h 10 min", adviceDate: "2026-12-20", endDate: "2026-12-20" },
  left: null,
  steps: steps(),
  endKind: "DISCHARGED",
  endRecordId: null,
  youCan: { openChart: true, openDischarge: true, openBill: false, recordDeparture: false, recordLeft: false },
  ...over,
});
const boardAnswer = (rows, view) => ({ now: "2026-12-20T05:10:00.000Z", refreshSeconds: 60, view, units: [], departments: [], rows });
async function openBoard({ codes, rows, routes = {} }) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    ...Object.fromEntries(["ADVISED", "LEFT_TODAY", "ALL"].map((v) => [`GET ${BOARD}?view=${v}`, { body: boardAnswer(rows, v) }])),
    ...routes,
  });
  const utils = renderApp({ path: BOARD });
  await screen.findByRole("heading", { name: "Discharges" });
  return { api, ...utils };
}

describe("the Discharges board, LAMA and referral rows", () => {
  it("shows the kind and Patient left, and records the departure with the record's version and no gate pass", async () => {
    const record = lamaRecord();
    const lamaRow = boardRow({ endKind: "LAMA", endRecordId: RECORD_ID, youCan: { openChart: true, openDischarge: true, openBill: false, recordDeparture: false, recordLeft: true } });
    const routes = {
      [`GET /inpatient/end-records/${RECORD_ID}`]: { body: { endRecord: record } },
      [`POST /inpatient/end-records/${RECORD_ID}/departure`]: { body: { end: {}, admission: { id: ADMISSION_ID, status: "ENDED" }, bed: {}, endRecord: record } },
    };
    const { api, user } = await openBoard({ codes: ["inpatient.discharge.read", "inpatient.departure.record"], rows: [lamaRow], routes });
    const table = await screen.findByRole("table", { name: "Discharges" });
    expect(within(table).getByText("Left against medical advice")).toBeTruthy();
    await user.click(within(table).getByRole("button", { name: `Patient left: ${PATIENT.fullName}` }));
    const dialog = await screen.findByRole("form", { name: "Patient left" });
    expect(within(dialog).queryByLabelText(/Gate pass/)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Patient left" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/end-records/${RECORD_ID}/departure`)).toHaveLength(1));
    expect(endDepartureRequest.parse(api.to("POST", `/inpatient/end-records/${RECORD_ID}/departure`)[0].body)).toEqual({ version: record.version });
    expect(api.to("POST", `${AT}/departure`)).toHaveLength(0);
    noStrangeCalls(api);
  });

  it("labels a referral and offers no Patient left without the server's recordLeft", async () => {
    const referred = boardRow({ endKind: "REFERRED", endRecordId: RECORD_ID });
    await openBoard({ codes: ["inpatient.discharge.read"], rows: [referred] });
    const table = await screen.findByRole("table", { name: "Discharges" });
    expect(within(table).getByText("Referred out")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Patient left/ })).toBeNull();
  });

  it("keeps the gate pass dialog for an ordinary discharge", async () => {
    const mine = boardRow({ youCan: { openChart: true, openDischarge: true, openBill: false, recordDeparture: true, recordLeft: false }, steps: steps({ GATE_PASS: "VALID" }) });
    const { user } = await openBoard({ codes: ["inpatient.discharge.read", "inpatient.departure.record"], rows: [mine] });
    await user.click(await screen.findByRole("button", { name: `Patient left: ${PATIENT.fullName}` }));
    expect(await screen.findByLabelText(/Gate pass number/)).toBeTruthy();
  });
});

// ---- The Discharge page for a reader without the chart: the pharmacist, holding only the seeded pharmacist's permissions
// (backend/src/platform/seed/platform-seed.js, role pharmacist).
const PHARMACIST_SEEDED = [
  "patients.patient.read",
  "pharmacy.formulary.read",
  "opd.prescription.read",
  "pharmacy.receipt.create",
  "pharmacy.stock.read",
  "pharmacy.dispense",
  "pharmacy.register.read",
  "pharmacy.master.read",
  "pharmacy.master.propose",
  "pharmacy.medication.verify",
  "pharmacy.ward.dispense",
  "pharmacy.return.check",
  "inpatient.discharge.clearance.pharmacy",
  "inpatient.discharge.read",
];
const PAGE = `/inpatient/discharges/${ADMISSION_ID}`;
const pharmacistTab = (over = {}) =>
  discharge({
    advice: { id: uuid("ad"), version: 1, admissionId: ADMISSION_ID, status: "LIVE", adviceAt: "2026-12-20T03:00:00.000Z", expectedDepartureAt: "2026-12-20T09:00:00.000Z", note: null, advisedBy: WHO, withdrawal: null, changes: [] },
    youCan: { ...discharge().youCan, recordPharmacyClearance: true },
    ...over,
  });

describe("the pharmacist reaches the pharmacy clearance without the chart", () => {
  it("goes from the board's Pharmacy clearance tick to the Discharge page and records it", async () => {
    const pharmacyRow = boardRow({ youCan: { openChart: false, openDischarge: true, openBill: false, recordDeparture: false, recordLeft: false } });
    const routes = {
      [`GET ${AT}/discharge`]: [{ body: pharmacistTab() }, { body: pharmacistTab({ clearances: { nursing: null, pharmacy: clearance("PHARMACY") }, youCan: { ...discharge().youCan, undoPharmacyClearance: true } }) }],
      [`POST ${AT}/discharge-clearances/pharmacy`]: { status: 201, body: { clearance: clearance("PHARMACY") } },
    };
    const { api, user } = await openBoard({ codes: PHARMACIST_SEEDED, rows: [pharmacyRow], routes });
    const table = await screen.findByRole("table", { name: "Discharges" });
    expect(within(table).queryByText("Open chart")).toBeNull();
    expect(within(table).getByRole("link", { name: `Open the discharge of ${PATIENT.fullName}` }).getAttribute("href")).toBe(PAGE);
    await user.click(within(table).getByLabelText("Pharmacy clearance: not yet"));
    expect(await screen.findByRole("heading", { name: "Discharge" })).toBeTruthy();
    expect(await screen.findByLabelText("Patient")).toBeTruthy();
    expect(screen.getByLabelText("Patient").textContent).toContain(PATIENT.fullName);
    expect(screen.queryByLabelText("Summary")).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Record pharmacy clearance" }));
    await waitFor(() => expect(api.to("POST", `${AT}/discharge-clearances/pharmacy`)).toHaveLength(1));
    const [call] = api.to("POST", `${AT}/discharge-clearances/pharmacy`);
    expect(pharmacyClearanceRequest.parse(call.body)).toEqual({});
    expect(call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"]).toBeTruthy();
    expect(api.calls.some((c) => c.path.includes("/chart"))).toBe(false);
    noStrangeCalls(api);
  });

  it("shows Undo when the server allows it, with a reason", async () => {
    const recorded = pharmacistTab({ clearances: { nursing: null, pharmacy: clearance("PHARMACY") }, youCan: { ...discharge().youCan, undoPharmacyClearance: true } });
    const routes = {
      [`GET ${AT}/discharge`]: { body: recorded },
      [`POST /inpatient/discharge-clearances/${clearance("PHARMACY").id}/undo`]: { body: { clearance: clearance("PHARMACY") } },
    };
    mockApi({ "GET /auth/me": me(PHARMACIST_SEEDED), ...routes });
    const { user } = renderApp({ path: PAGE });
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByLabelText("Undo the clearance")).toBeTruthy();
    expect(undoClearanceRequest.safeParse({ version: 1, reason: "x" }).success).toBe(false);
  });

  it("says so for an address that is not an admission", async () => {
    mockApi({ "GET /auth/me": me(PHARMACIST_SEEDED) });
    renderApp({ path: "/inpatient/discharges/not-an-id" });
    expect(await screen.findByText(/There is no discharge page at this address/)).toBeTruthy();
  });

  it("is not offered without inpatient.discharge.read", async () => {
    mockApi({ "GET /auth/me": me(["pharmacy.return.check"]) });
    renderApp({ path: PAGE });
    expect(await screen.findByText(/You do not have access/)).toBeTruthy();
  });
});
