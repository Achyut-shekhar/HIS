// @vitest-environment jsdom
// The Outcome panel on the consultation page: choose an outcome, fill its
// fields, Save outcome (the outcome's version; 0 when none is saved), the
// admission's diagnosis defaults to the note's principal one, Finish says
// "Record the outcome before finishing", and other screens show the outcome
// in words (front office sees less: what the server sends).
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { detail } from "../../patients/test-fixtures.js";
import { DR_TWO, FRONT_OFFICE, MEDICINE, PATIENT_ID, SURGERY, VISIT_ID, uuid, visitView, waitingVisit } from "../test-fixtures.js";

const DOCTOR = Object.freeze([
  "patients.patient.read",
  "opd.visit.read",
  "opd.consult.queue",
  "opd.consult.note",
  "opd.note.read",
  "opd.outcome.write",
  "opd.outcome.read",
]);
const visit = waitingVisit({ status: "IN_CONSULTATION", version: 2 });
const NOTE = {
  id: uuid("n1"),
  visitId: VISIT_ID,
  status: "SIGNED",
  version: 2,
  currentVersion: 1,
  draft: null,
  versions: [
    {
      id: uuid("nv1"),
      versionNo: 1,
      signedAt: "2026-12-16T05:06:00.000Z",
      signedBy: { displayName: "Dr Zqone" },
      complaints: "Fever",
      history: "",
      examination: "",
      advice: "",
      amendmentReason: null,
      diagnoses: [{ code: "J06.9", title: "Acute upper respiratory infection", qualifier: "", isPrincipal: true }],
    },
  ],
};
const CONSULT_PATH = `/opd/visits/${VISIT_ID}/consultation`;

function open({ outcome = null, routes = {}, codes = DOCTOR, path = CONSULT_PATH, visitOverride = visit, mine = true } = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET /opd/visits/${VISIT_ID}`]: { body: { visit: visitOverride } },
    [`GET /opd/visits/${VISIT_ID}/note`]: { body: { visitId: VISIT_ID, mine, note: NOTE } },
    [`GET /opd/visits/${VISIT_ID}/outcome`]: { body: { visitId: VISIT_ID, outcome } },
    "GET /opd/departments": { body: { departments: [MEDICINE, SURGERY] } },
    [`GET /opd/departments/${SURGERY.id}/options`]: { body: { doctors: [DR_TWO], services: [], panels: [] } },
    ...routes,
  });
  return { api, ...renderApp({ path }) };
}

/** The panel once it has read the outcome (the form shows its Save outcome button). */
async function ready() {
  await screen.findByRole("button", { name: "Save outcome" });
  return screen.getByLabelText("Outcome");
}

describe("OutcomePanel", () => {
  it("records a follow-up with its date and the outcome's version 0", async () => {
    const saved = { kind: "FOLLOW_UP", version: 1, followUpDate: "2026-12-23", decidedAt: "2026-12-16T06:00:00.000Z" };
    const { api, user } = open({ routes: { [`PUT /opd/visits/${VISIT_ID}/outcome`]: { body: { visitId: VISIT_ID, outcome: saved } } } });
    const panel = await ready();
    const save = within(panel).getByRole("button", { name: "Save outcome" });
    expect(save.disabled).toBe(true);
    await user.click(within(panel).getByRole("radio", { name: "Follow-up with a date" }));
    await user.type(within(panel).getByLabelText(/Follow-up date/), "2026-12-16");
    await user.click(save);
    expect(await within(panel).findByText(/after the visit date/)).toBeTruthy();
    expect(api.to("PUT", `/opd/visits/${VISIT_ID}/outcome`)).toHaveLength(0);
    await user.clear(within(panel).getByLabelText(/Follow-up date/));
    await user.type(within(panel).getByLabelText(/Follow-up date/), "2026-12-23");
    await user.click(save);
    await waitFor(() => expect(api.to("PUT", `/opd/visits/${VISIT_ID}/outcome`)).toHaveLength(1));
    expect(api.to("PUT", `/opd/visits/${VISIT_ID}/outcome`)[0].body).toEqual({ version: 0, kind: "FOLLOW_UP", followUpDate: "2026-12-23" });
    expect(await within(panel).findByText("Outcome saved")).toBeTruthy();
  });

  it("records a referral to another department with a reason and an optional doctor", async () => {
    const { api, user } = open({
      routes: { [`PUT /opd/visits/${VISIT_ID}/outcome`]: { body: { visitId: VISIT_ID, outcome: { kind: "REFERRAL", version: 1, referral: { id: uuid("c1"), status: "OPEN", department: SURGERY, doctor: null } } } } },
    });
    const panel = await ready();
    await user.click(within(panel).getByRole("radio", { name: "Referral to another department" }));
    await user.selectOptions(await within(panel).findByLabelText(/Refer to department/), SURGERY.id);
    await user.type(within(panel).getByLabelText(/Reason for the referral/), "Surgical opinion");
    await user.click(within(panel).getByRole("button", { name: "Save outcome" }));
    await waitFor(() => expect(api.to("PUT", `/opd/visits/${VISIT_ID}/outcome`)).toHaveLength(1));
    expect(api.to("PUT", `/opd/visits/${VISIT_ID}/outcome`)[0].body).toEqual({
      version: 0,
      kind: "REFERRAL",
      referral: { departmentId: SURGERY.id, reason: "Surgical opinion" },
    });
  });

  it("an admission starts from the note's principal diagnosis and sends every field", async () => {
    const { api, user } = open({
      routes: { [`PUT /opd/visits/${VISIT_ID}/outcome`]: { body: { visitId: VISIT_ID, outcome: { kind: "ADMISSION", version: 1 } } } },
    });
    const panel = await ready();
    await user.click(within(panel).getByRole("radio", { name: "Admission" }));
    expect(within(panel).getByText(/J06\.9 Acute upper respiratory infection/)).toBeTruthy();
    await user.selectOptions(await within(panel).findByLabelText(/Admit under department/), SURGERY.id);
    await user.selectOptions(await within(panel).findByLabelText(/Consultant/), DR_TWO.staffId);
    await user.selectOptions(within(panel).getByLabelText(/Ward type/), "ICU");
    await user.click(within(panel).getByRole("radio", { name: "Urgent" }));
    await user.click(within(panel).getByRole("button", { name: "Save outcome" }));
    await waitFor(() => expect(api.to("PUT", `/opd/visits/${VISIT_ID}/outcome`)).toHaveLength(1));
    expect(api.to("PUT", `/opd/visits/${VISIT_ID}/outcome`)[0].body).toEqual({
      version: 0,
      kind: "ADMISSION",
      admission: { departmentId: SURGERY.id, consultantStaffId: DR_TWO.staffId, wardType: "ICU", urgency: "URGENT", diagnosisCode: "J06.9" },
    });
  });

  it("changing a saved referral to another outcome warns that it is cancelled, and sends the saved version", async () => {
    const outcome = { kind: "REFERRAL", version: 4, referral: { id: uuid("c1"), status: "OPEN", department: SURGERY, doctor: null, reason: "Opinion" } };
    const { api, user } = open({ outcome, routes: { [`PUT /opd/visits/${VISIT_ID}/outcome`]: { body: { visitId: VISIT_ID, outcome: { kind: "NONE", version: 5 } } } } });
    const panel = await ready();
    await user.click(await within(panel).findByRole("radio", { name: "No follow-up needed" }));
    expect(within(panel).getByText("Saving this cancels the referral that was started.")).toBeTruthy();
    await user.click(within(panel).getByRole("button", { name: "Save outcome" }));
    await waitFor(() => expect(api.to("PUT", `/opd/visits/${VISIT_ID}/outcome`)).toHaveLength(1));
    expect(api.to("PUT", `/opd/visits/${VISIT_ID}/outcome`)[0].body).toEqual({ version: 4, kind: "NONE" });
  });

  it("says a stale save in words and reads the outcome again", async () => {
    const { api, user } = open({ routes: { [`PUT /opd/visits/${VISIT_ID}/outcome`]: json(409, { code: "conflict", title: "No" }) } });
    const panel = await ready();
    await user.click(within(panel).getByRole("radio", { name: "No follow-up needed" }));
    await user.click(within(panel).getByRole("button", { name: "Save outcome" }));
    expect(await within(panel).findByText(/changed on another screen just now/)).toBeTruthy();
    await waitFor(() => expect(api.to("GET", `/opd/visits/${VISIT_ID}/outcome`).length).toBe(2));
  });

  it("Finish without an outcome says to record it first", async () => {
    const { user } = open({ routes: { [`POST /opd/visits/${VISIT_ID}/finish`]: json(409, { code: "outcome_required", title: "No" }) } });
    await user.click(await screen.findByRole("button", { name: "Finish visit" }));
    expect(await screen.findByText("Record the outcome before finishing")).toBeTruthy();
  });

  it("shows the outcome in words, without a form, once the visit is finished", async () => {
    const done = waitingVisit({ status: "COMPLETED", version: 3 });
    open({ visitOverride: done, outcome: { kind: "FOLLOW_UP", version: 1, followUpDate: "2026-12-23" } });
    const panel = await screen.findByLabelText("Outcome");
    expect(await within(panel).findByText("Follow-up on 23 Dec 2026")).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: "Save outcome" })).toBeNull();
  });
});

describe("the outcome on the visit page", () => {
  const finished = visitView({ status: "COMPLETED", version: 3, token: { no: 7, issuedAt: "2026-12-16T04:35:00.000Z" }, fee: { status: "PAID" } });
  const frontOfficeCodes = [...FRONT_OFFICE, "opd.outcome.read"];

  it("front office sees the kind, the date, and a referral's department and doctor", async () => {
    mockApi({
      "GET /auth/me": me(frontOfficeCodes),
      [`GET /opd/visits/${VISIT_ID}`]: { body: { visit: finished } },
      [`GET /opd/visits/${VISIT_ID}/outcome`]: {
        body: { visitId: VISIT_ID, outcome: { kind: "REFERRAL", version: 1, referral: { id: uuid("c1"), status: "OPEN", department: { id: SURGERY.id, name: "Surgery" }, doctor: { staffId: DR_TWO.staffId, fullName: "Dr Zqtwo Pvb" } } } },
      },
    });
    renderApp({ path: `/opd/visits/${VISIT_ID}` });
    const card = await screen.findByLabelText("Outcome");
    expect(await within(card).findByText("Referred to Surgery (Dr Zqtwo Pvb)")).toBeTruthy();
    expect(within(card).queryByText(/Reason/)).toBeNull();
  });

  it("the patient page shows the last finished visit's outcome", async () => {
    const patient = detail({ id: PATIENT_ID });
    mockApi({
      "GET /auth/me": me(frontOfficeCodes),
      [`GET /patients/${PATIENT_ID}`]: { body: { patient } },
      [`GET /opd/patients/${PATIENT_ID}/visits`]: { body: { visits: [finished], lastVisits: [] } },
      [`GET /opd/visits/${VISIT_ID}/outcome`]: { body: { visitId: VISIT_ID, outcome: { kind: "FOLLOW_UP", version: 1, followUpDate: "2027-01-05" } } },
    });
    renderApp({ path: `/patients/${PATIENT_ID}` });
    const last = await screen.findByLabelText("Last outcome");
    expect(within(last).getByText("Follow-up on 5 Jan 2027")).toBeTruthy();
  });
});
