// @vitest-environment jsdom
// The Releases page (slice 26, E9): the four tabs and what each asks the server for, the flags that show each button, a medico-legal stay shown as a flag
// only, New request (patient search, stays and documents, requester, basis and papers, the ID's last 4 characters, one Idempotency-Key), Cancel, Record
// release (the ID checked at release) and Print release slip. The API is faked at fetch() and answers ONLY the routes of the header of
// shared/src/contracts/records.js; every request body is checked against the shared schemas and every answer is built by them.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { cancelReleaseRequest, createReleaseRequest, recordReleaseRequest, releasePatientSearchRequest, releaseSearchRequest } from "@his/shared/contracts/records";
import { isAttemptKey } from "../../../shared/attempt-key.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { ADM_A, ADM_MLC, READ, RECORD, REL_ID, REQUEST, approved, logAnswer, patientRow, release, releaseBody, released, slipBody } from "./releases-fixtures.js";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/records.js"), "utf8").replace(/[ \t]+/g, " ");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
function noStrangeCalls(api) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me") continue;
    const [path] = c.path.replace(UUID, ":id").split("?");
    expect(HEADER.includes(`// ${c.method} ${path} `), `${c.method} ${c.path} is not in the header of shared/src/contracts/records.js`).toBe(true);
  }
}

const SEARCH = "POST /records/releases/search";
const byStatuses = (table) => (call) => ({ body: logAnswer(table[call.body.statuses.join(",")] ?? []) });

async function openPage({ codes = REQUEST, tables = {}, routes = {} } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), [SEARCH]: byStatuses(tables), ...routes });
  const utils = renderApp({ path: "/records/releases" });
  await screen.findByRole("heading", { name: "Releases" });
  return { api, ...utils };
}

describe("the Releases page", () => {
  it("asks for each tab's statuses and shows requests with the buttons the server allows", async () => {
    const { api, user } = await openPage({
      tables: {
        REQUESTED: [release()],
        APPROVED: [approved({ id: "11111111-1111-4111-8111-111111111111", number: "RL-2627-000124" })],
        RELEASED: [released({ number: "RL-2627-000125" })],
        "REFUSED,CANCELLED": [release({ number: "RL-2627-000126", status: "REFUSED", youCan: { cancel: false, record: false, printSlip: false } })],
      },
    });
    const table = await screen.findByRole("table", { name: "Release requests" });
    expect(table.textContent).toContain("RL-2627-000123");
    expect(within(table).getByRole("button", { name: "Cancel request RL-2627-000123" })).toBeTruthy();
    expect(within(table).queryByRole("button", { name: /Record release/ })).toBeNull();
    expect(within(table).getByRole("link", { name: /Open the approval of request RL-2627-000123/ })).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: "To release" }));
    expect(await screen.findByRole("button", { name: "Record release of request RL-2627-000124" })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Released" }));
    expect(await screen.findByRole("button", { name: "Print release slip of request RL-2627-000125" })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Refused or cancelled" }));
    expect(await screen.findByText("RL-2627-000126")).toBeTruthy();

    const sent = api.to("POST", "/records/releases/search").map((c) => c.body.statuses.join(","));
    expect(sent).toEqual(expect.arrayContaining(["REQUESTED", "APPROVED", "RELEASED", "REFUSED,CANCELLED"]));
    for (const c of api.to("POST", "/records/releases/search")) expect(() => releaseSearchRequest.parse(c.body)).not.toThrow();
    noStrangeCalls(api);
  });

  it("hides New request without the permission and shows a medico-legal stay as a flag only", async () => {
    const mlc = release({ items: [{ admissionId: ADM_MLC, ipNo: "IP-26-0102", endKind: "DEATH", endedAt: new Date().toISOString(), medicoLegal: true, documents: ["FULL_FILE"] }], needsMs: true });
    await openPage({ codes: READ, tables: { REQUESTED: [mlc] } });
    const table = await screen.findByRole("table", { name: "Release requests" });
    expect(screen.queryByRole("button", { name: "New request" })).toBeNull();
    expect(within(table).getByText("Medico-legal")).toBeTruthy();
    expect(table.textContent).not.toContain("The full file");
    expect(table.textContent).toContain("Medical superintendent decides");
  });

  it("sends the patient text and the dates in the body of a POST, never in the address", async () => {
    const { api, user } = await openPage({ tables: {} });
    await screen.findByText("No request is waiting for a decision.");
    await user.type(screen.getByLabelText("Patient"), "Qwertyu");
    await user.click(screen.getByRole("button", { name: "Find" }));
    await waitFor(() => expect(api.to("POST", "/records/releases/search").some((c) => c.body.patientText === "Qwertyu")).toBe(true));
    for (const c of api.calls) expect(c.path).not.toContain("Qwertyu");
  });
});

async function chooseStay(user, dialog) {
  await user.type(within(dialog).getByLabelText(/Search for the patient/), "Qwertyu");
  await user.click(within(dialog).getByRole("button", { name: "Search" }));
  await user.click(await within(dialog).findByRole("button", { name: "Choose Qwertyu Asdfghj" }));
}

describe("New request", () => {
  const routes = (extra = {}) => ({
    "POST /records/releases/patients/search": { body: { rows: [patientRow()], nextCursor: null } },
    "POST /records/releases": { status: 201, body: releaseBody(release({ number: "RL-2627-000200" })) },
    ...extra,
  });

  it("searches by POST, builds the request from the chosen stays and sends it once with an Idempotency-Key", async () => {
    const { api, user } = await openPage({ routes: routes() });
    await user.click(screen.getByRole("button", { name: "New request" }));
    const dialog = await screen.findByRole("dialog");
    await chooseStay(user, dialog);
    expect(() => releasePatientSearchRequest.parse(api.to("POST", "/records/releases/patients/search")[0].body)).not.toThrow();

    await user.click(within(dialog).getByRole("checkbox", { name: /IP IP-26-0101/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: "Discharge summary of IP-26-0101" }));
    await user.selectOptions(within(dialog).getByLabelText(/^Who is asking/), "RELATIVE");
    await user.type(within(dialog).getByLabelText(/Name of the person asking/), "Zxcvbn Lkjhgf");
    await user.type(within(dialog).getByLabelText(/Relation to the patient/), "Son");
    await user.selectOptions(within(dialog).getByLabelText(/ID shown \(kind\)/), "AADHAAR");
    await user.type(within(dialog).getByLabelText(/^Last 4 characters of the ID/), "1234");
    await user.type(within(dialog).getByLabelText(/What the copies are for/), "Claim at another insurer");
    const basis = within(dialog).getByLabelText(/^Basis/);
    expect(within(basis).queryByRole("option", { name: "Legal heir of a deceased patient" })).toBeNull();
    await user.selectOptions(basis, "PATIENT_CONSENT");
    await user.type(within(dialog).getByLabelText(/Consent reference/), "CONSENT-77");
    await user.type(within(dialog).getByLabelText(/Consent date/), "2026-12-01");
    await user.click(within(dialog).getByRole("button", { name: "Send request" }));

    await waitFor(() => expect(api.to("POST", "/records/releases")).toHaveLength(1));
    const call = api.to("POST", "/records/releases")[0];
    expect(isAttemptKey(call.headers["Idempotency-Key"])).toBe(true);
    expect(() => createReleaseRequest.parse(call.body)).not.toThrow();
    expect(call.body).toMatchObject({
      items: [{ admissionId: ADM_A, documents: ["DISCHARGE_SUMMARY"] }],
      requesterKind: "RELATIVE",
      idProof: { type: "AADHAAR", last4: "1234" },
      legalBasis: "PATIENT_CONSENT",
      evidence: { reference: "CONSENT-77", date: "2026-12-01", authority: null, officer: null },
    });
    expect(await screen.findByText(/Request RL-2627-000200 was made/)).toBeTruthy();
    noStrangeCalls(api);
  });

  it("offers the legal heir basis only for a deceased patient and says a medico-legal stay goes to the medical superintendent", async () => {
    const { user } = await openPage({ routes: routes({ "POST /records/releases/patients/search": { body: { rows: [patientRow({ deceased: true })], nextCursor: null } } }) });
    await user.click(screen.getByRole("button", { name: "New request" }));
    const dialog = await screen.findByRole("dialog");
    await chooseStay(user, dialog);
    await user.click(within(dialog).getByRole("checkbox", { name: /IP IP-26-0102/ }));
    await user.selectOptions(within(dialog).getByLabelText(/^Who is asking/), "RELATIVE");
    const basis = within(dialog).getByLabelText(/^Basis/);
    expect(within(basis).getByRole("option", { name: "Legal heir of a deceased patient" })).toBeTruthy();
    expect(within(basis).queryByRole("option", { name: "The patient's written consent" })).toBeNull();
    expect(within(dialog).getByText(/The medical superintendent decides this request/)).toBeTruthy();
  });

  it("sends nothing while the form breaks the rules and names each problem", async () => {
    const { api, user } = await openPage({ routes: routes() });
    await user.click(screen.getByRole("button", { name: "New request" }));
    const dialog = await screen.findByRole("dialog");
    await chooseStay(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Send request" }));
    expect(await within(dialog).findByText("Choose at least one stay")).toBeTruthy();
    expect(within(dialog).getByText("Choose who is asking")).toBeTruthy();
    expect(api.to("POST", "/records/releases")).toHaveLength(0);
    expect(within(dialog).getByLabelText(/^Last 4 characters of the ID/).getAttribute("maxlength")).toBe("4");
  });

  it("lists what the server says is wrong with the basis", async () => {
    const { user } = await openPage({
      routes: routes({ "POST /records/releases": { status: 422, body: { code: "release_basis_missing", title: "x", problems: [{ code: "EVIDENCE_MISSING", text: "Consent reference: enter the reference" }] } } }),
    });
    await user.click(screen.getByRole("button", { name: "New request" }));
    const dialog = await screen.findByRole("dialog");
    await chooseStay(user, dialog);
    await user.click(within(dialog).getByRole("checkbox", { name: /IP IP-26-0101/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: "Discharge summary of IP-26-0101" }));
    await user.selectOptions(within(dialog).getByLabelText(/^Who is asking/), "POLICE");
    await user.type(within(dialog).getByLabelText(/Name of the person asking/), "Inspector Rana");
    await user.type(within(dialog).getByLabelText(/What the copies are for/), "Investigation");
    await user.selectOptions(within(dialog).getByLabelText(/^Basis/), "POLICE_REQUISITION");
    await user.type(within(dialog).getByLabelText(/Requisition number/), "R-1");
    await user.type(within(dialog).getByLabelText(/Requisition date/), "2026-12-01");
    await user.type(within(dialog).getByLabelText(/Police station/), "Rajpur");
    await user.type(within(dialog).getByLabelText(/^Officer/), "SI Negi");
    await user.click(within(dialog).getByRole("button", { name: "Send request" }));
    expect(await within(dialog).findByText("The requester, the basis or its papers do not satisfy the rules:")).toBeTruthy();
    expect(within(dialog).getByText("Consent reference: enter the reference")).toBeTruthy();
  });
});

describe("Cancel, Record release and Print release slip", () => {
  it("cancels a request with a reason and its version", async () => {
    const { api, user } = await openPage({
      tables: { REQUESTED: [release()] },
      routes: { [`POST /records/releases/${REL_ID}/cancel`]: { body: releaseBody(release({ status: "CANCELLED" })) } },
    });
    await user.click(await screen.findByRole("button", { name: "Cancel request RL-2627-000123" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel the request" }));
    expect(await within(dialog).findByText(/Write at least 5 characters/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Reason/), "Asked in error");
    await user.click(within(dialog).getByRole("button", { name: "Cancel the request" }));
    await waitFor(() => expect(api.to("POST", `/records/releases/${REL_ID}/cancel`)).toHaveLength(1));
    const body = api.to("POST", `/records/releases/${REL_ID}/cancel`)[0].body;
    expect(() => cancelReleaseRequest.parse(body)).not.toThrow();
    expect(body.version).toBe(3);
    noStrangeCalls(api);
  });

  it("records a release in person with the ID shown, and says when the ID does not match", async () => {
    const path = `/records/releases/${REL_ID}/release`;
    const { api, user } = await openPage({
      codes: RECORD,
      tables: { APPROVED: [approved()] },
      routes: {
        [`POST ${path}`]: [{ status: 422, body: { code: "release_id_mismatch", title: "x" } }, { body: releaseBody(released()) }],
      },
    });
    await user.click(screen.getByRole("tab", { name: "To release" }));
    await user.click(await screen.findByRole("button", { name: "Record release of request RL-2627-000123" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Record release" }));
    expect(await within(dialog).findByText("Choose how the copies were given")).toBeTruthy();
    await user.selectOptions(within(dialog).getByLabelText(/How the copies were given/), "IN_PERSON");
    await user.type(within(dialog).getByLabelText(/Number of pages or copies/), "12");
    await user.type(within(dialog).getByLabelText(/^Last 4 characters of the ID/), "9999");
    await user.click(within(dialog).getByRole("button", { name: "Record release" }));
    expect(await within(dialog).findByText(/does not match the ID proof/)).toBeTruthy();
    const field = within(dialog).getByLabelText(/^Last 4 characters of the ID/);
    await user.clear(field);
    await user.type(field, "1234");
    await user.click(within(dialog).getByRole("button", { name: "Record release" }));
    await waitFor(() => expect(api.to("POST", path)).toHaveLength(2));
    const body = api.to("POST", path)[1].body;
    expect(() => recordReleaseRequest.parse(body)).not.toThrow();
    expect(body).toMatchObject({ mode: "IN_PERSON", copies: 12, receivedBy: "Zxcvbn Lkjhgf", receivedIdProof: { type: "AADHAAR", last4: "1234" }, version: 3 });
    noStrangeCalls(api);
  });

  it("reads the slip only when Print is pressed", async () => {
    const print = vi.fn();
    window.print = print;
    const slip = `/records/releases/${REL_ID}/slip`;
    const { api, user } = await openPage({ codes: RECORD, tables: { RELEASED: [released()] }, routes: { [`GET ${slip}`]: { body: slipBody(released()) } } });
    await user.click(screen.getByRole("tab", { name: "Released" }));
    const button = await screen.findByRole("button", { name: "Print release slip of request RL-2627-000123" });
    expect(api.to("GET", slip)).toHaveLength(0);
    await user.click(button);
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(api.to("GET", slip)).toHaveLength(1);
    noStrangeCalls(api);
  });
});

describe("releases an insurance step logged (BI-A10)", () => {
  it("shows an Insurance claim badge on those rows only", async () => {
    await openPage({ tables: { REQUESTED: [release({ number: "RL-2627-000201", origin: "INSURANCE" }), release({ number: "RL-2627-000202", origin: "RECORDS" })] } });
    const table = await screen.findByRole("table", { name: "Release requests" });
    const rows = within(table).getAllByRole("row");
    const insurer = rows.find((r) => r.textContent.includes("RL-2627-000201"));
    const desk = rows.find((r) => r.textContent.includes("RL-2627-000202"));
    expect(within(insurer).getByText("Insurance claim")).toBeTruthy();
    expect(within(desk).queryByText("Insurance claim")).toBeNull();
  });
});

describe("stayLabel", () => {
  it("words an open insured stay with no end", async () => {
    const { stayLabel } = await import("./bits.jsx");
    expect(stayLabel({ ipNo: "IP-26-0103", endKind: null, endedAt: null })).toBe("IP IP-26-0103, in the ward");
  });
});
