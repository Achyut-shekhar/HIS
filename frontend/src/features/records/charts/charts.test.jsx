// @vitest-environment jsdom
// Charts, the record page and Records to complete (slice 26, E10). The API is faked at fetch() and answers ONLY the routes of the header of
// shared/src/contracts/records.js (an unknown path fails the test); every answer is parsed with the shared schema and every request body and query
// with the shared request schema.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { acceptMissingRequest, chartListQuery, closeChartRequest, codeSearchAnswer, codingRequest, receiveFileRequest, reopenProposalRequest } from "@his/shared/contracts/records";
import { PLACES, visibleNav } from "../../../app/navigation.js";
import { APPROVAL_KINDS } from "../../../app/approval-kinds.js";
import { chart as inpatientChart, DOCTOR_CODES } from "../../inpatient/chart/chart-fixtures.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { ADMISSION_ID, OFFICER, READER, TODAY, chartRow, deficiencyRow, deficienciesBody, item, listAnswerOf, recordBody, recordOf, uuid } from "./charts-fixtures.js";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/records.js"), "utf8");
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
// Every "METHOD /path" line of the header, as a matcher for a call's path without its query.
const ROUTES = [...HEADER.matchAll(/^\/\/ +(GET|POST|PUT) +(\/records\S*)/gm)].map(([, method, path]) => ({
  method,
  matcher: new RegExp(`^${path.split("?")[0].replace(/:[A-Za-z]+/g, UUID)}$`),
}));
function noStrangeCalls(api) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me") continue;
    const path = c.path.split("?")[0];
    expect(
      ROUTES.some((r) => r.method === c.method && r.matcher.test(path)),
      `${c.method} ${c.path} is not in the header of shared/src/contracts/records.js`,
    ).toBe(true);
  }
}

const AT = `/records/charts/${ADMISSION_ID}`;

describe("the Charts page", () => {
  const tabs = ["TO_DO", "READY", "CLOSED", "CHANGED", "DUE_REVIEW"];
  async function openList({ rows, routes = {} }) {
    const api = mockApi({
      "GET /auth/me": me(READER),
      "GET /records/charts?tab=READY&overdue=true": { body: listAnswerOf([], { tab: "READY" }) },
      ...Object.fromEntries(tabs.map((t) => [`GET /records/charts?tab=${t}`, { body: listAnswerOf(rows, { tab: t }) }])),
      ...routes,
    });
    renderApp({ path: "/records/charts" });
    await screen.findByRole("heading", { name: "Charts" });
    return api;
  }

  it("lists ended stays with days since the end, overdue in words, completeness, coded and Medico-legal, and links to the record", async () => {
    const api = await openList({
      rows: [
        chartRow({ medicoLegal: true }),
        chartRow({ admissionId: uuid("a2"), ipNo: "IP-2627-000002", patient: { id: uuid("91"), uhid: "H26270000002", fullName: "Zxcvbn Lkjhgf" }, daysSinceEnd: 9, overdue: true, coded: true, endKind: "DEATH", completeness: { resolved: 8, total: 8 } }),
      ],
    });
    const table = await screen.findByRole("table", { name: "Charts" });
    expect(within(table).getByText("Medico-legal")).toBeTruthy();
    expect(table.textContent).toContain("2 days since the end");
    expect(table.textContent).toContain("9 days since the end, overdue");
    expect(table.textContent).toContain("6 of 8");
    expect(table.textContent).toContain("8 of 8");
    expect(table.querySelector('[data-overdue="true"]')).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open the record of Qwertyu Asdfghj/ }).getAttribute("href")).toBe(`/records/charts/${ADMISSION_ID}`);
    expect(screen.getByText(/updates every 60 seconds/)).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Changed after closure \(2\)/ })).toBeTruthy();
    noStrangeCalls(api);
    for (const c of api.calls.filter((x) => x.path.startsWith("/records/charts?"))) {
      expect(chartListQuery.safeParse(Object.fromEntries(new URLSearchParams(c.path.split("?")[1]))).success).toBe(true);
    }
  });

  it("reads the chosen tab, and Overdue only sends overdue=true", async () => {
    const api = await openList({ rows: [chartRow()] });
    await userEvent.click(screen.getByRole("tab", { name: /Ready to close/ }));
    await waitFor(() => expect(api.calls.some((c) => c.path === "/records/charts?tab=READY")).toBe(true));
    await userEvent.click(screen.getByRole("checkbox", { name: "Overdue only" }));
    await waitFor(() => expect(api.calls.some((c) => c.path === "/records/charts?tab=READY&overdue=true")).toBe(true));
    noStrangeCalls(api);
  });

  it("says so when nothing is waiting", async () => {
    await openList({ rows: [] });
    expect(await screen.findByText("No ended stay is waiting for its record to be completed.")).toBeTruthy();
  });

  it("shows the retention date on Due for review and no end date for a hold", async () => {
    const rows = [chartRow({ status: "CLOSED", closedAt: new Date().toISOString(), retainUntil: null, retentionHold: true })];
    await openList({ rows });
    await userEvent.click(screen.getByRole("tab", { name: /Due for review/ }));
    expect(await screen.findByText("No end date")).toBeTruthy();
  });
});

describe("the record page", () => {
  async function openRecord({ record = recordOf(), routes = {}, codes = OFFICER }) {
    const api = mockApi({ "GET /auth/me": me(codes), [`GET ${AT}`]: { body: recordBody(record) }, ...routes });
    renderApp({ path: AT });
    await screen.findByRole("heading", { name: "Completeness" });
    return api;
  }

  it("shows the stay, each item with its owner and state, where a missing one can be fixed, and the read-only chart link", async () => {
    const api = await openRecord({});
    const table = screen.getByRole("table", { name: "Completeness items" });
    expect(table.querySelector('[data-item="DISCHARGE_SUMMARY_SIGNED"]').textContent).toContain("Doctor");
    expect(table.querySelector('[data-item="DISCHARGE_SUMMARY_SIGNED"]').textContent).toContain("Amend the discharge summary on the Discharge tab");
    expect(table.querySelector('[data-item="GENERAL_CONSENT"]').textContent).toContain("Complete");
    expect(screen.getByText("1 of 4 items complete")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the chart, read only" }).getAttribute("href")).toBe(`/inpatient/admissions/${ADMISSION_ID}/chart`);
    expect(screen.queryByText("Propose reopen")).toBeNull();
    noStrangeCalls(api);
  });

  it("records the file received with the date, and the paper pages tick, with the record version", async () => {
    const after = recordOf({}, { id: uuid("e1"), status: "OPEN", version: 1, fileReceivedOn: TODAY });
    const api = await openRecord({ routes: { [`POST ${AT}/receive`]: { body: recordBody(after) }, [`PUT ${AT}/manual-items`]: { body: recordBody(after) } } });
    await userEvent.click(screen.getByRole("button", { name: "Record file received" }));
    await waitFor(() => expect(api.to("POST", `${AT}/receive`)).toHaveLength(1));
    const body = api.to("POST", `${AT}/receive`)[0].body;
    expect(receiveFileRequest.parse(body)).toMatchObject({ receivedOn: TODAY, version: 0 });
    await userEvent.click(screen.getByRole("checkbox", { name: "Paper pages filed" }));
    await waitFor(() => expect(api.to("PUT", `${AT}/manual-items`)).toHaveLength(1));
    expect(api.to("PUT", `${AT}/manual-items`)[0].body).toEqual({ paperPagesFiled: true, version: 1 });
    noStrangeCalls(api);
  });

  it("accepts an item as missing only with a reason of 20 characters, sending the Idempotency-Key", async () => {
    const accepted = recordOf();
    accepted.completeness.items[1] = item("DISCHARGE_SUMMARY_SIGNED", "Discharge summary signed", "DOCTOR", {
      status: "missing",
      accepted: { reason: "The patient left before the summary was written", by: { staffId: uuid("c2"), fullName: "Rkvbn Officer" }, at: new Date().toISOString() },
    });
    const api = await openRecord({ routes: { [`POST ${AT}/exceptions`]: { status: 200, body: recordBody(accepted) } } });
    await userEvent.click(screen.getByRole("button", { name: "Accept as missing: Discharge summary signed" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Why is it accepted as missing"), "too short");
    await userEvent.click(within(dialog).getByRole("button", { name: "Accept as missing" }));
    expect((await within(dialog).findAllByText(/at least 20/i)).length).toBeGreaterThan(0);
    expect(api.to("POST", `${AT}/exceptions`)).toHaveLength(0);
    await userEvent.clear(within(dialog).getByLabelText("Why is it accepted as missing"));
    await userEvent.type(within(dialog).getByLabelText("Why is it accepted as missing"), "The patient left before the summary was written");
    await userEvent.click(within(dialog).getByRole("button", { name: "Accept as missing" }));
    await waitFor(() => expect(api.to("POST", `${AT}/exceptions`)).toHaveLength(1));
    const call = api.to("POST", `${AT}/exceptions`)[0];
    expect(acceptMissingRequest.parse(call.body)).toMatchObject({ itemId: "DISCHARGE_SUMMARY_SIGNED", version: 0 });
    expect(call.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText("Accepted as missing")).toBeTruthy();
  });

  it("shows no tool the server does not allow", async () => {
    await openRecord({ record: recordOf({}, {}, { receive: false, tickManual: false, acceptMissing: false, saveCoding: false, close: false, openChart: false }), codes: READER });
    expect(screen.queryByRole("button", { name: /Accept as missing/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Record file received" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Paper pages filed" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save the coding" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Close the record" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open the chart, read only" })).toBeNull();
  });

  it("shows a read-only viewer no Close panel, only who closes the record", async () => {
    await openRecord({ record: recordOf({}, {}, { close: false }), codes: READER });
    expect(screen.queryByRole("region", { name: "Close the record" })).toBeNull();
    expect(screen.getByText("Medical records closes this record.")).toBeTruthy();
  });

  it("codes the record: search, choose, use the provisional diagnosis, and Save sends the whole coding with the version", async () => {
    const record = recordOf();
    record.suggestions = { provisional: { code: "J18.9", title: "Pneumonia, unspecified" }, finalDiagnoses: ["Community acquired pneumonia"], deathCause: null, procedures: [] };
    const saved = recordOf({}, { id: uuid("e1"), status: "OPEN", version: 1 });
    saved.coding = { principal: { code: "J18.9", title: "Pneumonia, unspecified" }, secondary: [{ code: "I10", title: "Essential (primary) hypertension" }], externalCause: null, underlyingCause: null, procedures: [] };
    const api = await openRecord({
      record,
      routes: {
        "GET /records/icd10-codes?q=hyper": { body: codeSearchAnswer.parse({ codes: [{ code: "I10", title: "Essential (primary) hypertension" }] }) },
        [`PUT ${AT}/coding`]: { body: recordBody(saved) },
      },
    });
    expect(screen.getByText(/Community acquired pneumonia/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Use as principal diagnosis" }));
    await userEvent.type(screen.getByLabelText("Search a secondary diagnosis"), "hyper");
    await userEvent.click(await screen.findByRole("button", { name: "Choose I10, Essential (primary) hypertension" }));
    await userEvent.click(screen.getByRole("button", { name: "Save the coding" }));
    await waitFor(() => expect(api.to("PUT", `${AT}/coding`)).toHaveLength(1));
    const body = codingRequest.parse(api.to("PUT", `${AT}/coding`)[0].body);
    expect(body).toMatchObject({ principal: "J18.9", secondary: ["I10"], externalCause: null, underlyingCause: null, procedures: [], version: 0 });
    expect(await screen.findByText("The coding is saved.")).toBeTruthy();
    noStrangeCalls(api);
  });

  it("asks for the underlying cause of a death only on a death, and shows the certified cause", async () => {
    const record = recordOf({ endKind: "DEATH" });
    record.suggestions.deathCause = { immediate: "Septic shock", antecedentB: "Pneumonia", antecedentC: null, otherConditions: null };
    await openRecord({ record });
    expect(screen.getByText("Underlying cause of death")).toBeTruthy();
    expect(screen.getByText(/Immediate: Septic shock/)).toBeTruthy();
  });

  it("does not offer the underlying cause on a discharge", async () => {
    await openRecord({});
    expect(screen.queryByText("Underlying cause of death")).toBeNull();
  });

  it("lists what stops Close, and keeps the button off until nothing does", async () => {
    await openRecord({});
    const panel = screen.getByRole("region", { name: "Close the record" });
    expect(within(panel).getByText(/Some completeness items are missing/)).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "Close the record" }).hasAttribute("disabled")).toBe(true);
  });

  it("closes a ready record after confirming, with the version", async () => {
    const ready = recordOf({ blockers: [] }, { id: uuid("e1"), status: "OPEN", version: 3 });
    const closed = recordOf({ blockers: [] }, { id: uuid("e1"), status: "CLOSED", version: 4, closedAt: new Date().toISOString(), closedBy: { staffId: uuid("c2"), fullName: "Rkvbn Officer" }, retentionClass: "GENERAL", retainUntil: "2036-12-21" }, { proposeReopen: true, saveCoding: false });
    const api = await openRecord({ record: ready, routes: { [`POST ${AT}/close`]: { body: recordBody(closed) } } });
    await userEvent.click(within(screen.getByRole("region", { name: "Close the record" })).getByRole("button", { name: "Close the record" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Close the record" }));
    await waitFor(() => expect(api.to("POST", `${AT}/close`)).toHaveLength(1));
    expect(closeChartRequest.parse(api.to("POST", `${AT}/close`)[0].body)).toEqual({ version: 3 });
    expect(await screen.findByText(/Medical record closed on/)).toBeTruthy();
    const retention = screen.getByRole("region", { name: "Retention" });
    expect(retention.textContent).toContain("General (adult stay)");
    expect(retention.textContent).toContain("21 Dec 2036");
    expect(screen.getByRole("button", { name: "Propose reopen" })).toBeTruthy();
  });

  it("explains a refused close with the server's list of what is missing", async () => {
    const ready = recordOf({ blockers: [] }, { id: uuid("e1"), status: "OPEN", version: 3 });
    const api = await openRecord({
      record: ready,
      routes: { [`POST ${AT}/close`]: { status: 409, body: { type: "about:blank", title: "x", status: 409, code: "record_incomplete", blockers: [{ code: "ITEMS_OPEN", text: "Some completeness items are missing; fix them or accept them as missing" }] } } },
    });
    await userEvent.click(within(screen.getByRole("region", { name: "Close the record" })).getByRole("button", { name: "Close the record" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Close the record" }));
    expect(await screen.findByText("The record cannot be closed yet.")).toBeTruthy();
    expect(api.to("POST", `${AT}/close`)).toHaveLength(1);
  });

  it("a closed record shows its history, Changed after closure and Propose reopen, sent with a reason and the Idempotency-Key", async () => {
    const closed = recordOf(
      {
        blockers: [],
        history: [{ kind: "CLOSED", closureNo: 1, at: new Date().toISOString(), by: { staffId: uuid("c2"), fullName: "Rkvbn Officer" }, reason: null, approvalRequestId: null }],
        changedAfterClosure: [{ kind: "LAB_REPORT", reportId: uuid("f1"), test: "Serum creatinine", versionNo: 2, changedAt: new Date().toISOString(), by: { staffId: uuid("c3"), fullName: "Lab Tech" } }],
      },
      { id: uuid("e1"), status: "CLOSED", version: 5, closedAt: new Date().toISOString(), closedBy: { staffId: uuid("c2"), fullName: "Rkvbn Officer" }, retentionClass: "MLC", retentionHold: true },
      { proposeReopen: true, saveCoding: false, acceptMissing: false, tickManual: false, receive: false, close: false },
    );
    const api = await openRecord({
      record: closed,
      routes: { [`POST ${AT}/reopen`]: { status: 201, body: { approvalRequest: { id: uuid("e9") } } } },
    });
    expect(screen.getByRole("region", { name: "Changed after closure" }).textContent).toContain("Lab report: Serum creatinine");
    expect(screen.getByRole("region", { name: "History" }).textContent).toContain("Closed on");
    expect(screen.getByRole("region", { name: "Retention" }).textContent).toContain("Held: no end date");
    expect(screen.queryByRole("button", { name: "Save the coding" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Propose reopen" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Why should the record be reopened"), "A wrong diagnosis was coded");
    await userEvent.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", `${AT}/reopen`)).toHaveLength(1));
    const call = api.to("POST", `${AT}/reopen`)[0];
    expect(reopenProposalRequest.parse(call.body)).toEqual({ reason: "A wrong diagnosis was coded", version: 5 });
    expect(call.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    noStrangeCalls(api);
  });

  it("shows a reopening that waits for the medical superintendent and offers no second proposal", async () => {
    const closed = recordOf(
      { blockers: [], reopenPending: { approvalRequestId: uuid("e9"), requestedBy: { staffId: uuid("c2"), fullName: "Rkvbn Officer" }, requestedAt: new Date().toISOString(), reason: "A wrong diagnosis was coded" } },
      { id: uuid("e1"), status: "CLOSED", version: 5, closedAt: new Date().toISOString(), closedBy: { staffId: uuid("c2"), fullName: "Rkvbn Officer" } },
      { proposeReopen: true, saveCoding: false },
    );
    await openRecord({ record: closed });
    expect(screen.getByText("Reopening proposed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Propose reopen" })).toBeNull();
  });

  it("explains a stale version in words and reads the record again", async () => {
    const api = await openRecord({ routes: { [`POST ${AT}/receive`]: { status: 409, body: { type: "about:blank", title: "x", status: 409, code: "conflict" } } } });
    await userEvent.click(screen.getByRole("button", { name: "Record file received" }));
    expect(await screen.findByText(/changed on another screen just now/)).toBeTruthy();
    await waitFor(() => expect(api.to("GET", AT).length).toBeGreaterThan(1));
  });
});

describe("Records to complete", () => {
  it("lists each ended stay's missing items with their owners, where to fix them and what only medical records can accept", async () => {
    const api = mockApi({
      "GET /auth/me": me(["records.deficiency.read"]),
      "GET /records/deficiencies": { body: deficienciesBody([deficiencyRow()]) },
    });
    renderApp({ path: "/records/to-complete" });
    await screen.findByRole("heading", { name: "Records to complete" });
    const table = await screen.findByRole("table", { name: "Records to complete" });
    expect(table.textContent).toContain("9 days since the end, overdue");
    expect(table.querySelector('[data-item="DISCHARGE_SUMMARY_SIGNED"]').textContent).toContain("Amend the discharge summary on the Discharge tab");
    expect(table.querySelector('[data-item="FILE_RECEIVED"]').textContent).toContain("Only medical records can accept this as missing");
    noStrangeCalls(api);
  });

  it("links to the chart and to Stay ends for those who may open them, and not otherwise", async () => {
    const row = deficiencyRow({ items: [{ id: "RELATIVES_INFORMED", label: "Relatives informed", owner: "NURSE", fixAt: "Wards and beds, Stay ends: the nurse records that the relatives were informed" }] });
    mockApi({ "GET /auth/me": me(["records.deficiency.read", "inpatient.chart.read", "inpatient.stay_end.read"]), "GET /records/deficiencies": { body: deficienciesBody([row]) } });
    renderApp({ path: "/records/to-complete" });
    expect((await screen.findByRole("link", { name: "Open the chart" })).getAttribute("href")).toBe(`/inpatient/admissions/${ADMISSION_ID}/chart`);
    expect(screen.getByRole("link", { name: "Open Stay ends" }).getAttribute("href")).toBe("/inpatient/stay-ends");
  });

  it("shows no links to someone who cannot open those screens", async () => {
    mockApi({ "GET /auth/me": me(["records.deficiency.read"]), "GET /records/deficiencies": { body: deficienciesBody([deficiencyRow()]) } });
    renderApp({ path: "/records/to-complete" });
    await screen.findByRole("table", { name: "Records to complete" });
    expect(screen.queryByRole("link", { name: "Open the chart" })).toBeNull();
  });

  it("says when nothing is waiting", async () => {
    mockApi({ "GET /auth/me": me(["records.deficiency.read"]), "GET /records/deficiencies": { body: deficienciesBody([]) } });
    renderApp({ path: "/records/to-complete" });
    expect(await screen.findByText(/Nothing is waiting for you/)).toBeTruthy();
  });

  it("refuses the screen to someone without the permission", async () => {
    mockApi({ "GET /auth/me": me(["records.chart.read"]) });
    renderApp({ path: "/records/to-complete" });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
  });
});

describe("the menu", () => {
  const canFrom = (codes) => (code, { hospitalWide = false } = {}) => codes.includes(code) && (hospitalWide ? true : true);
  it("puts Charts under Medical records and Records to complete under Wards and beds, each by its own permission", () => {
    expect(PLACES.recordsCharts.mayOpen(canFrom(["records.chart.read"]))).toBe(true);
    expect(PLACES.recordsCharts.mayOpen(canFrom(["records.deficiency.read"]))).toBe(false);
    expect(PLACES.recordsToComplete.mayOpen(canFrom(["records.deficiency.read"]))).toBe(true);
    const groups = visibleNav(canFrom(["records.chart.read", "records.deficiency.read"]), APPROVAL_KINDS);
    expect(groups.find((g) => g.id === "medical-records").items.map((p) => p.label)).toContain("Charts");
    expect(groups.find((g) => g.id === "wards").items.map((p) => p.label)).toContain("Records to complete");
  });
});

describe("the inpatient chart of a stay whose record is closed", () => {
  const CHART = `/inpatient/admissions/${ADMISSION_ID}/chart`;
  const base = (over) => ({
    "GET /auth/me": me(DOCTOR_CODES),
    [`GET ${CHART}`]: { body: { chart: { ...inpatientChart({ admissionId: ADMISSION_ID }), ...over } } },
  });
  it("says Medical record closed on the date", async () => {
    mockApi(base({ recordClosedAt: "2026-12-19T05:30:00.000Z" }));
    renderApp({ path: CHART });
    expect(await screen.findByText(/Medical record closed on 19 Dec 2026/)).toBeTruthy();
  });
  it("says nothing while the record is open", async () => {
    mockApi(base({ recordClosedAt: null }));
    renderApp({ path: CHART });
    await screen.findByLabelText("Patient");
    expect(screen.queryByText(/Medical record closed on/)).toBeNull();
  });
  it("lets an officer holding only records.chart.read open the chart", async () => {
    mockApi({ ...base({}), "GET /auth/me": me(["records.chart.read"]) });
    renderApp({ path: CHART });
    expect(await screen.findByLabelText("Patient")).toBeTruthy();
  });
});
