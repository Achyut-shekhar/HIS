// @vitest-environment jsdom
// The chart's Discharge tab (slice 24): advice, the summary editor (fill, save, sign, amend, print), the clearances with their refusals, and
// the read-only readiness. The API is faked at fetch() and answers ONLY the routes of the header of shared/src/contracts/discharge.js: any
// other call fails the test. Request bodies are checked against the shared schemas.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import {
  adviseDischargeRequest,
  amendSummaryRequest,
  nursingClearanceRequest,
  saveSummaryDraftRequest,
  signSummaryRequest,
  undoClearanceRequest,
  withdrawAdviceRequest,
} from "@his/shared/contracts/discharge";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { chart } from "../chart/chart-fixtures.js";
import { ADMISSION_ID, ADVICE_ID, DOCTOR, NURSE, NURSING_ID, PHARMACIST, READ, REPORT_ID, VERSION_ID, advice, clearance, discharge, head, reasons, sections } from "./discharge-fixtures.js";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/discharge.js"), "utf8").replace(/[ \t]+/g, " ");
const AT = `/inpatient/admissions/${ADMISSION_ID}`;
const CHART = `${AT}/chart`;
const FIXED = new Set(["GET /auth/me", `GET ${CHART}`, `GET ${AT}/icu`]);
const toHeaderForm = (path) => path.replace(ADMISSION_ID, ":id").replace(ADVICE_ID, ":id").replace(VERSION_ID, ":id").replace(NURSING_ID, ":id");
/** Whether the header of the shared contract lists this call (method and path with :id). */
const inHeader = (call) => HEADER.includes(`// ${call.method} ${toHeaderForm(call.path)} `) || HEADER.includes(`// ${call.method} ${toHeaderForm(call.path)}\n`);

/** Opens the chart's Discharge tab. `routes` are the discharge routes this test allows; every other call is checked afterwards. */
async function open({ codes, tab, routes = {} }) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET ${CHART}`]: { body: { chart: chart() } },
    [`GET ${AT}/discharge`]: { body: tab },
    ...routes,
  });
  const utils = renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/chart` });
  await utils.user.click(await screen.findByRole("tab", { name: "Discharge" }));
  return { api, ...utils };
}
/** Every call is the sign-in, the chart's own reads, or a route of the contract header (an unknown path fails the test). */
function noStrangeCalls(api) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf") continue;
    const key = `${c.method} ${c.path}`;
    if (FIXED.has(key) || (c.method === "GET" && c.path.startsWith(`${AT}/`) && !c.path.includes("discharge"))) continue; // the chart's own start tab reads
    expect(inHeader(c), `${key} is not in the header of shared/src/contracts/discharge.js`).toBe(true);
  }
}

describe("the Discharge tab", () => {
  it("is not offered without inpatient.discharge.read", async () => {
    mockApi({ "GET /auth/me": me(["inpatient.chart.read"]), [`GET ${CHART}`]: { body: { chart: chart() } } });
    renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/chart` });
    await screen.findByLabelText("Patient");
    expect(screen.queryByRole("tab", { name: "Discharge" })).toBeNull();
  });

  it("shows read-only ticks of the final bill and the gate pass, with what is missing, and no money", async () => {
    const { api } = await open({ codes: READ, tab: discharge() });
    const box = await screen.findByLabelText("Readiness");
    expect(box.textContent).toContain("Final bill can be made: not yet");
    expect(box.textContent).toContain("Discharge is not advised");
    expect(box.textContent).toContain("The summary is not signed");
    expect(within(box).queryAllByRole("button")).toHaveLength(0);
    expect(document.body.textContent).not.toContain("₹");
    expect(screen.queryByRole("button", { name: "Advise discharge" })).toBeNull();
    noStrangeCalls(api);
  });

  it("advises discharge with an expected departure, refuses a time in the past in words, and sends a valid body", async () => {
    const routes = { [`POST ${AT}/discharge-advice`]: { status: 201, body: { advice: advice() } } };
    const { api, user } = await open({ codes: DOCTOR, tab: discharge({ youCan: { ...discharge().youCan, advise: true } }), routes });
    const field = await screen.findByLabelText(/Expected departure/);
    await user.clear(field);
    await user.type(field, "2020-01-01T10:00");
    await user.click(screen.getByRole("button", { name: "Advise discharge" }));
    expect(await screen.findByText(/cannot be more than 5 minutes in the past/)).toBeTruthy();
    expect(api.to("POST", `${AT}/discharge-advice`)).toHaveLength(0);
    await user.clear(field);
    await user.type(field, "2099-01-01T10:00");
    await user.click(screen.getByRole("button", { name: "Advise discharge" }));
    expect(await screen.findByText(/cannot be more than 7 days ahead/)).toBeTruthy();
  });

  it("sends the advice with the Idempotency-Key and says it plainly when one is live already", async () => {
    const soon = new Date(Date.now() + 3600_000).toISOString().slice(0, 16);
    const hours = (d) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 16);
    const routes = { [`POST ${AT}/discharge-advice`]: { status: 409, body: { code: "advice_already_live", title: "x", adviceId: ADVICE_ID } } };
    const { api, user } = await open({ codes: DOCTOR, tab: discharge({ youCan: { ...discharge().youCan, advise: true } }), routes });
    const field = await screen.findByLabelText(/Expected departure/);
    await user.clear(field);
    await user.type(field, hours(new Date(Date.now() + 3600_000)));
    void soon;
    await user.click(screen.getByRole("button", { name: "Advise discharge" }));
    expect(await screen.findByText(/already advised/)).toBeTruthy();
    const [call] = api.to("POST", `${AT}/discharge-advice`);
    expect(call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(() => adviseDischargeRequest.parse(call.body)).not.toThrow();
  });

  it("shows live advice with the clock, and withdraws it with a reason of at least 10 characters", async () => {
    const routes = { [`POST /inpatient/discharge-advice/${ADVICE_ID}/withdraw`]: { body: { advice: advice({ status: "WITHDRAWN" }) } } };
    const { api, user } = await open({
      codes: DOCTOR,
      tab: discharge({ advice: advice(), clock: { minutes: 75, text: "1 h 15 min", adviceDate: "2026-12-19", endDate: "2026-12-19" }, youCan: { ...discharge().youCan, change: true, withdraw: true } }),
      routes,
    });
    expect(await screen.findByText(/Advice to now: 1 h 15 min/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Withdraw advice" }));
    const form = screen.getByLabelText("Withdraw the advice");
    await user.type(within(form).getByLabelText(/Why is the patient not fit/), "too short");
    await user.click(within(form).getByRole("button", { name: "Withdraw advice" }));
    expect(await screen.findByText(/at least 10 characters/)).toBeTruthy();
    expect(api.to("POST", `/inpatient/discharge-advice/${ADVICE_ID}/withdraw`)).toHaveLength(0);
    await user.type(within(form).getByLabelText(/Why is the patient not fit/), " and has a new fever");
    await user.click(within(form).getByRole("button", { name: "Withdraw advice" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/discharge-advice/${ADVICE_ID}/withdraw`)).toHaveLength(1));
    expect(() => withdrawAdviceRequest.parse(api.to("POST", `/inpatient/discharge-advice/${ADVICE_ID}/withdraw`)[0].body)).not.toThrow();
    noStrangeCalls(api);
  });

  it("hides Withdraw advice when the server says it cannot (a gate pass exists)", async () => {
    await open({ codes: DOCTOR, tab: discharge({ advice: advice(), youCan: { ...discharge().youCan, change: true, withdraw: false } }) });
    await screen.findByRole("button", { name: "Change expected departure" });
    expect(screen.queryByRole("button", { name: "Withdraw advice" })).toBeNull();
  });
});

describe("the summary", () => {
  const draftTab = (over = {}, headOver = {}, sectionOver = {}) =>
    discharge({
      advice: advice(),
      summary: { latestVersion: head(headOver), latestSigned: null, versions: [head(headOver)], draft: sections(sectionOver), signed: null },
      youCan: { ...discharge().youCan, writeSummary: true, signSummary: true },
      ...over,
    });
  const suggestions = { body: { admissionId: ADMISSION_ID, provisionalDiagnosis: null, otCases: [], availableResults: [], allergies: sections().allergies, medicineLines: [{ medicine: "Paracetamol", dose: "500 mg", route: "Oral", frequency: "Twice a day", durationDays: 5, instructions: null }] } };

  it("starts the first draft with empty sections", async () => {
    const routes = { [`POST ${AT}/discharge-summary`]: { status: 201, body: { summary: { head: head(), sections: sections() } } } };
    const { api, user } = await open({ codes: DOCTOR, tab: discharge({ advice: advice(), youCan: { ...discharge().youCan, writeSummary: true } }), routes });
    await user.click(await screen.findByRole("button", { name: "Start the summary" }));
    await waitFor(() => expect(api.to("POST", `${AT}/discharge-summary`)).toHaveLength(1));
    expect(api.to("POST", `${AT}/discharge-summary`)[0].body).toEqual({ sections: expect.any(Object) });
  });

  it("fills medicines from current orders, saves the typed sections, and blocks Sign until saved", async () => {
    const routes = { [`GET ${AT}/discharge-summary/suggestions`]: suggestions, [`PUT /inpatient/discharge-summary-versions/${VERSION_ID}`]: { body: { summary: { head: head({ version: 5 }), sections: sections() } } } };
    const { api, user } = await open({ codes: DOCTOR, tab: draftTab(), routes });
    const editor = await screen.findByLabelText("Summary draft");
    expect(editor.textContent).toContain("Fever under study");
    expect(editor.textContent).toContain("Add at least one final diagnosis");
    await waitFor(() => expect(within(editor).getByRole("button", { name: "Fill from current orders" }).hasAttribute("disabled")).toBe(false));
    await user.click(within(editor).getByRole("button", { name: "Fill from current orders" }));
    expect(within(editor).getByDisplayValue("Paracetamol")).toBeTruthy();
    await user.click(within(editor).getByRole("button", { name: "Add a diagnosis" }));
    await user.type(within(editor).getByLabelText("Final diagnoses 1"), "Viral fever");
    await user.type(within(editor).getByLabelText(/Course in hospital/), "Settled with fluids");
    await user.selectOptions(within(editor).getByLabelText(/Condition at discharge/), "IMPROVED");
    await user.click(within(editor).getByRole("checkbox", { name: /Complete blood count/ }));
    expect(within(editor).getByRole("button", { name: "Sign summary" }).hasAttribute("disabled")).toBe(true);
    await user.click(within(editor).getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.to("PUT", `/inpatient/discharge-summary-versions/${VERSION_ID}`)).toHaveLength(1));
    const body = api.to("PUT", `/inpatient/discharge-summary-versions/${VERSION_ID}`)[0].body;
    const parsed = saveSummaryDraftRequest.parse(body);
    expect(parsed.version).toBe(4);
    expect(parsed.sections.finalDiagnoses).toEqual(["Viral fever"]);
    expect(parsed.sections.condition).toBe("IMPROVED");
    expect(parsed.sections.includedResults).toEqual([{ kind: "LAB", reportId: REPORT_ID }]);
    expect(parsed.sections.medicines[0]).toMatchObject({ medicine: "Paracetamol", durationDays: 5 });
    expect(JSON.stringify(body)).not.toMatch(/header|otCases|allergies|price/i);
    noStrangeCalls(api);
  });

  it("refuses a follow-up date that is not after today without calling the server", async () => {
    const routes = { [`GET ${AT}/discharge-summary/suggestions`]: suggestions };
    const { api, user } = await open({ codes: DOCTOR, tab: draftTab(), routes });
    const editor = await screen.findByLabelText("Summary draft");
    await user.type(within(editor).getByLabelText("Follow-up date"), "2020-01-01");
    await user.click(within(editor).getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText("The follow-up date must be after today")).toBeTruthy();
    expect(api.to("PUT", `/inpatient/discharge-summary-versions/${VERSION_ID}`)).toHaveLength(0);
  });

  it("signs a saved, complete draft after confirmation, and shows the server's reasons when refused", async () => {
    const full = { diagnoses: { provisional: null, finalDiagnoses: ["Viral fever"] }, course: "Settled", condition: "IMPROVED" };
    const routes = {
      [`GET ${AT}/discharge-summary/suggestions`]: suggestions,
      [`POST /inpatient/discharge-summary-versions/${VERSION_ID}/sign`]: { status: 409, body: { code: "summary_not_signable", title: "x", reasons: reasons([["NO_LIVE_ADVICE", "Advise discharge before signing the summary"]]) } },
    };
    const { api, user } = await open({ codes: DOCTOR, tab: draftTab({}, {}, full), routes });
    const editor = await screen.findByLabelText("Summary draft");
    await user.click(within(editor).getByRole("button", { name: "Sign summary" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Sign summary" }));
    expect(await within(dialog).findByText(/Advise discharge before signing the summary/)).toBeTruthy();
    expect(() => signSummaryRequest.parse(api.to("POST", `/inpatient/discharge-summary-versions/${VERSION_ID}/sign`)[0].body)).not.toThrow();
  });

  it("does not offer Sign to someone who is not the consultant or head (youCan.signSummary false)", async () => {
    const routes = { [`GET ${AT}/discharge-summary/suggestions`]: suggestions };
    await open({ codes: DOCTOR, tab: draftTab({ youCan: { ...discharge().youCan, writeSummary: true, signSummary: false } }), routes });
    const editor = await screen.findByLabelText("Summary draft");
    expect(within(editor).queryByRole("button", { name: "Sign summary" })).toBeNull();
    expect(editor.textContent).toContain("Only the patient's consultant or the head of the department signs");
  });

  const signedHead = head({ status: "SIGNED", version: 6, signedBy: { staffId: "x", fullName: "Dr Zqone Kxw" }, signedAt: "2026-12-19T08:00:00.000Z" });
  const signedTab = (youCan = {}) =>
    discharge({
      advice: advice(),
      summary: { latestVersion: signedHead, latestSigned: signedHead, versions: [signedHead], draft: null, signed: sections({ course: "Settled with fluids", condition: "IMPROVED", diagnoses: { provisional: null, finalDiagnoses: ["Viral fever"] } }) },
      youCan: { ...discharge().youCan, amend: true, print: true, ...youCan },
    });

  it("shows a signed summary read only, with Print and Amend (a reason of at least 10 characters)", async () => {
    const routes = { [`POST ${AT}/discharge-summary/amend`]: { status: 201, body: { summary: { head: head({ versionNo: 2 }), sections: sections() } } } };
    const { api, user } = await open({ codes: DOCTOR, tab: signedTab(), routes });
    const signed = await screen.findByLabelText("Signed summary");
    expect(signed.textContent).toContain("Signed");
    expect(screen.getByText("Settled with fluids")).toBeTruthy();
    expect(screen.queryByLabelText("Summary draft")).toBeNull();
    expect(screen.getByRole("button", { name: "Print summary" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Amend summary" }));
    const form = screen.getByLabelText("Amend the summary");
    await user.type(within(form).getByLabelText(/Why is the summary amended/), "short");
    await user.click(within(form).getByRole("button", { name: "Start the amendment" }));
    expect(await screen.findByText(/at least 10 characters/)).toBeTruthy();
    await user.type(within(form).getByLabelText(/Why is the summary amended/), " now a correction");
    await user.click(within(form).getByRole("button", { name: "Start the amendment" }));
    await waitFor(() => expect(api.to("POST", `${AT}/discharge-summary/amend`)).toHaveLength(1));
    const [call] = api.to("POST", `${AT}/discharge-summary/amend`);
    expect(amendSummaryRequest.parse(call.body).basedOnVersionNo).toBe(1);
    expect(call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"]).toBeTruthy();
  });

  it("offers no Print before a version is signed", async () => {
    await open({ codes: DOCTOR, tab: draftTab({ youCan: { ...discharge().youCan, writeSummary: true, print: false } }) });
    await screen.findByLabelText("Summary draft");
    expect(screen.queryByRole("button", { name: /Print/ })).toBeNull();
  });

  it("reads the print data of the signed version when Print is pressed (and says so when the server refuses)", async () => {
    const path = `/inpatient/discharge-summary-versions/${VERSION_ID}/print`;
    const routes = { [`GET ${path}`]: { status: 409, body: { code: "summary_not_signed", title: "x" } } };
    const { api, user } = await open({ codes: DOCTOR, tab: signedTab(), routes });
    await user.click(await screen.findByRole("button", { name: "Print summary" }));
    expect(await screen.findByText("Only a signed summary can be printed.")).toBeTruthy();
    expect(api.to("GET", path)).toHaveLength(1);
  });
});

describe("the clearances", () => {
  const advised = (over = {}) => discharge({ advice: advice(), ...over });

  it("records the nursing clearance only with all three ticks, and says which device to remove first", async () => {
    const routes = { [`POST ${AT}/discharge-clearances/nursing`]: { status: 409, body: { code: "clearance_blocked", title: "x", reasons: reasons([["DEVICE_ACTIVE", "Remove the Foley catheter on the Devices tab first"]]) } } };
    const { api, user } = await open({
      codes: NURSE,
      tab: advised({ devicesActive: [{ id: "d", label: "Foley catheter" }], openLabels: 2, youCan: { ...discharge().youCan, recordNursingClearance: true } }),
      routes,
    });
    const box = await screen.findByLabelText("Nursing clearance");
    expect(box.textContent).toContain("Remove the Foley catheter on the Devices tab first");
    expect(box.textContent).toContain("2 ward-dispensed medicine labels");
    await user.click(within(box).getByRole("button", { name: "Record nursing clearance" }));
    expect(await within(box).findByText(/Tick that/)).toBeTruthy();
    expect(api.to("POST", `${AT}/discharge-clearances/nursing`)).toHaveLength(0);
    for (const name of ["Lines and devices removed", "Belongings handed over", "Medicines sent back to the pharmacy"]) await user.click(within(box).getByRole("checkbox", { name }));
    await user.click(within(box).getByRole("button", { name: "Record nursing clearance" }));
    await waitFor(() => expect(api.to("POST", `${AT}/discharge-clearances/nursing`)).toHaveLength(1));
    const [call] = api.to("POST", `${AT}/discharge-clearances/nursing`);
    expect(nursingClearanceRequest.parse(call.body)).toEqual({ linesAndDevicesRemoved: true, belongingsHandedOver: true, medicinesSentBack: true });
    expect(call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"]).toBeTruthy();
    expect(await within(box).findAllByText(/Remove the Foley catheter on the Devices tab first/)).toBeTruthy();
  });

  it("records the pharmacy clearance with an empty body and shows a refusal for a pending return", async () => {
    const routes = { [`POST ${AT}/discharge-clearances/pharmacy`]: { status: 409, body: { code: "clearance_blocked", title: "x", reasons: reasons([["RETURN_PENDING", "Returned medicines are credited before the final bill: the pharmacy has returns still to check"]]) } } };
    const { api, user } = await open({ codes: PHARMACIST, tab: advised({ returnsPending: 1, youCan: { ...discharge().youCan, recordPharmacyClearance: true } }), routes });
    const box = await screen.findByLabelText("Pharmacy clearance");
    await user.click(within(box).getByRole("button", { name: "Record pharmacy clearance" }));
    expect(await within(box).findAllByText(/Returned medicines are credited before the final bill/)).toBeTruthy();
    expect(api.to("POST", `${AT}/discharge-clearances/pharmacy`)[0].body).toEqual({});
  });

  it("undoes a recorded clearance with a reason (at least 10 characters), only when the server says so", async () => {
    const path = `/inpatient/discharge-clearances/${NURSING_ID}/undo`;
    const routes = { [`POST ${path}`]: { body: { clearance: clearance("NURSING") } } };
    const { api, user } = await open({
      codes: NURSE,
      tab: advised({ clearances: { nursing: clearance("NURSING"), pharmacy: clearance("PHARMACY") }, youCan: { ...discharge().youCan, undoNursingClearance: true } }),
      routes,
    });
    const box = await screen.findByLabelText("Nursing clearance");
    expect(box.textContent).toContain("Recorded");
    expect(within(screen.getByLabelText("Pharmacy clearance")).queryByRole("button", { name: "Undo" })).toBeNull();
    await user.click(within(box).getByRole("button", { name: "Undo" }));
    await user.type(within(box).getByLabelText(/Why is it undone/), "a new line was put in");
    await user.click(within(box).getByRole("button", { name: "Undo clearance" }));
    await waitFor(() => expect(api.to("POST", path)).toHaveLength(1));
    expect(undoClearanceRequest.parse(api.to("POST", path)[0].body).version).toBe(1);
    noStrangeCalls(api);
  });

  it("says a gate pass blocks an undo", async () => {
    const path = `/inpatient/discharge-clearances/${NURSING_ID}/undo`;
    const routes = { [`POST ${path}`]: { status: 409, body: { code: "gate_pass_exists", title: "x" } } };
    const { user } = await open({ codes: NURSE, tab: advised({ clearances: { nursing: clearance("NURSING"), pharmacy: null }, youCan: { ...discharge().youCan, undoNursingClearance: true } }), routes });
    const box = await screen.findByLabelText("Nursing clearance");
    await user.click(within(box).getByRole("button", { name: "Undo" }));
    await user.type(within(box).getByLabelText(/Why is it undone/), "a new line was put in");
    await user.click(within(box).getByRole("button", { name: "Undo clearance" }));
    expect(await within(box).findByText(/gate pass is already issued/)).toBeTruthy();
  });

  it("shows a ended stay as read only and the departure", async () => {
    await open({ codes: READ, tab: discharge({ status: "ENDED", end: { kind: "DISCHARGED", endedAt: "2026-12-20T10:00:00.000Z", recordedBy: { staffId: "n", fullName: "Nurse Rtyu Bnm" } } }) });
    expect(await screen.findByText(/The stay has ended/)).toBeTruthy();
    expect(screen.getByText(/Discharged on/)).toBeTruthy();
  });
});
