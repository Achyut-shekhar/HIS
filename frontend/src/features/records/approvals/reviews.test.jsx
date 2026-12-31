// @vitest-environment jsdom
// The three records Reviews on the approval screen (slice 26): reopening a closed record, a release of copies and a retention rule change. Each shows
// what the approver must check, keeps a medico-legal stay to its flag, says when only the medical superintendent can decide, and says in words when the
// request went stale. The kinds are wired in app/approval-kinds.js with the records permissions.
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { APPROVAL_KINDS } from "../../../app/approval-kinds.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { ADM_A, ADM_MLC, REL_ID, release } from "../releases/releases-fixtures.js";

const ID = "00000000-0000-4000-8000-0000000000b1";
const HASH = "cd".repeat(32);

function request(kind, title, detail, o = {}) {
  return {
    id: ID,
    kind,
    title,
    summary: "A records request",
    status: "PENDING",
    requestedAt: "2026-12-20T04:30:00.000Z",
    requestedBy: { id: "00000000-0000-4000-8000-0000000000e1", displayName: "Sarika Pundir" },
    decidedAt: null,
    decidedBy: null,
    decisionNote: null,
    mine: false,
    canDecide: true,
    blockedBy: null,
    payloadHash: HASH,
    detail,
    ...o,
  };
}

async function open(req, codes, heading) {
  mockApi({ "GET /auth/me": me(codes), [`GET /approvals/${ID}`]: { body: { request: req } } });
  const app = renderApp({ path: `/approvals/${ID}` });
  await screen.findByRole("heading", { name: heading });
  return app;
}

describe("the records kinds in the app", () => {
  it("are wired with the records permissions and the records keys", () => {
    expect(APPROVAL_KINDS["records.chart_reopen"]).toMatchObject({ approvePermission: "records.chart.reopen.approve", proposePermission: "records.chart.reopen.propose" });
    expect(APPROVAL_KINDS["records.release"]).toMatchObject({ approvePermission: "records.release.approve", proposePermission: "records.release.request" });
    expect(APPROVAL_KINDS["records.retention_change"]).toMatchObject({ approvePermission: "records.retention.approve", proposePermission: "records.retention.propose" });
    for (const k of ["records.chart_reopen", "records.release", "records.retention_change"]) expect(APPROVAL_KINDS[k].affectedKeys[0]).toEqual(["records"]);
  });
});

describe("Reopen a medical record", () => {
  const detail = { patient: { fullName: "Qwertyu Asdfghj", uhid: "H26270000001" }, ipNo: "IP-26-0101", closureNo: 1, closedAt: "2026-12-18T05:00:00.000Z", closedBy: { fullName: "Sarika Pundir" }, reason: "A lab report was amended after the closing" };
  it("shows the patient, the closure and the reason, and what approving does", async () => {
    await open(request("records.chart_reopen", "Reopen a medical record", detail), ["records.chart.reopen.approve"], "Reopen a medical record");
    expect(await screen.findByText(/A lab report was amended after the closing/)).toBeTruthy();
    expect(screen.getByText(/IP number IP-26-0101/)).toBeTruthy();
    expect(screen.getByText("First closing")).toBeTruthy();
    expect(screen.getByText(/Approving reopens the record/)).toBeTruthy();
  });
  it("says in words when the record is no longer closed", async () => {
    await open(request("records.chart_reopen", "Reopen a medical record", { ...detail, stale: "not_closed" }), ["records.chart.reopen.approve"], "Reopen a medical record");
    expect(await screen.findByText(/not closed any more/)).toBeTruthy();
  });
});

describe("the stale words the server sends", () => {
  it("reads record_changed on a reopening", async () => {
    await open(request("records.chart_reopen", "Reopen a medical record", { patient: { fullName: "Qwertyu Asdfghj", uhid: "H26270000001" }, ipNo: "IP-26-0101", reason: "A report changed", stale: "record_changed" }), ["records.chart.reopen.approve"], "Reopen a medical record");
    expect(await screen.findByText(/record changed since this was asked/)).toBeTruthy();
  });
  it("reads effective_date_passed on a retention change", async () => {
    await open(request("records.retention_change", "Change a retention rule", { proposed: { class: "MLC", years: null, hold: true, effectiveFrom: "2027-01-01" }, reason: "x", stale: "effective_date_passed" }), ["records.retention.approve"], "Change a retention rule");
    expect(await screen.findByText(/start date has passed/)).toBeTruthy();
  });
});

describe("Release of copies", () => {
  const view = release({
    status: "REQUESTED",
    needsMs: true,
    requesterKind: "POLICE",
    requesterName: "Inspector Rana",
    relation: null,
    idProof: null,
    legalBasis: "POLICE_REQUISITION",
    evidence: { reference: "R-1", date: "2026-12-01", authority: "Rajpur", officer: "SI Negi" },
    items: [
      { admissionId: ADM_A, ipNo: "IP-26-0101", endKind: "DISCHARGED", endedAt: "2026-12-10T05:00:00.000Z", medicoLegal: false, documents: ["DISCHARGE_SUMMARY"] },
      { admissionId: ADM_MLC, ipNo: "IP-26-0102", endKind: "DEATH", endedAt: "2026-12-11T05:00:00.000Z", medicoLegal: true, documents: ["FULL_FILE"] },
    ],
  });
  it("shows who asks, the basis and its papers, the stays, and a medico-legal stay as a flag only", async () => {
    await open(request("records.release", "Release of copies", view), ["records.release.approve"], "Release of copies");
    expect(await screen.findByText(/Inspector Rana/)).toBeTruthy();
    expect(screen.getByText("Police requisition")).toBeTruthy();
    expect(screen.getByText(/Requisition number: R-1/)).toBeTruthy();
    expect(screen.getByText(/Police station: Rajpur/)).toBeTruthy();
    expect(screen.getByText(/Discharge summary/)).toBeTruthy();
    expect(screen.getByText("Medico-legal")).toBeTruthy();
    expect(screen.queryByText(/The full file/)).toBeNull();
    expect(screen.getByText(/Only the medical superintendent can decide this request/)).toBeTruthy();
  });
  it("shows the last 4 characters of an ID and never an ID number", async () => {
    await open(request("records.release", "Release of copies", release({ id: REL_ID })), ["records.release.approve"], "Release of copies");
    const note = await screen.findByText(/Aadhaar, last 4 characters 1234/);
    expect(within(note.closest("div")).queryByText(/\d{8,}/)).toBeNull();
    expect(screen.queryByText(/Only the medical superintendent/)).toBeNull();
  });
  it("says when the request changed after it was asked", async () => {
    await open(request("records.release", "Release of copies", { ...view, stale: "state_changed" }), ["records.release.approve"], "Release of copies");
    expect(await screen.findByText(/cancelled or decided on another screen/)).toBeTruthy();
  });
});

describe("Change a retention rule", () => {
  const detail = { proposed: { class: "GENERAL", years: 12, minorUntilAge: null, hold: false, effectiveFrom: "2027-01-01" }, current: { class: "GENERAL", years: 10, minorUntilAge: null, hold: false }, reason: "Hospital policy review" };
  it("shows the new rule against the one in force, when it starts and why", async () => {
    await open(request("records.retention_change", "Change a retention rule", detail), ["records.retention.approve"], "Change a retention rule");
    expect(await screen.findByText("12 years after the end")).toBeTruthy();
    expect(screen.getByText("10 years after the end")).toBeTruthy();
    expect(screen.getByText("1 Jan 2027")).toBeTruthy();
    expect(screen.getByText(/Hospital policy review/)).toBeTruthy();
    expect(screen.getByText(/Records already closed keep the date they were given/)).toBeTruthy();
  });
  it("reads a hold", async () => {
    await open(request("records.retention_change", "Change a retention rule", { proposed: { class: "MLC", years: null, hold: true, effectiveFrom: "2027-01-01" }, reason: "Reconfirmed" }), ["records.retention.approve"], "Change a retention rule");
    expect(await screen.findByText("Held with no end date")).toBeTruthy();
  });
  it("shows the request's own summary when the detail cannot be read", async () => {
    await open(request("records.retention_change", "Change a retention rule", {}), ["records.retention.approve"], "Change a retention rule");
    expect(await screen.findByText(/could not be read. It says: A records request/)).toBeTruthy();
  });
});
