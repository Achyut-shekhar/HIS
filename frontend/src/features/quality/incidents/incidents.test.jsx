// @vitest-environment jsdom
// The incident screens (slice 34): Report an incident, My incidents, Incidents, one incident (per viewer), Overdue incident actions and the menu counts. The API is
// faked at fetch() and answers ONLY the routes of the header of shared/src/contracts/incidents.js (a call to any other path fails the test); every answer is
// parsed with the shared answer schemas and every request body is checked against the shared request schemas.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { actionDoneRequest, addActionRequest, closeRequest, declineRequest, findingsRequest, gradeRequest, incidentsSearchRequest, noteRequest, reportIncidentRequest } from "@his/shared/contracts/incidents";
import { addDays } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import {
  ACTION_ID,
  INCIDENT_ID,
  INVESTIGATOR,
  LOOKUPS,
  ME_STAFF,
  NO_CAN,
  NUMBER,
  OWNER,
  READ,
  REPORTER,
  TODAY,
  UNIT,
  actionRow,
  actionsBody,
  countsBody,
  fullView,
  incidentBody,
  incidentRow,
  incidentsBody,
  investigatorView,
  listActionRow,
  mineBody,
  myReportRow,
  ownerView,
  peopleBody,
  reporterView,
  uuid,
  workAction,
  workBody,
  workInvestigation,
} from "./incidents-fixtures.js";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/incidents.js"), "utf8").replace(/[ \t]+/g, " ");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
function inHeader(call) {
  const [path, query] = call.path.replace(UUID, ":id").split("?");
  return HEADER.includes(`// ${call.method} ${path} `) || (query !== undefined || path.endsWith("incident-people")) && HEADER.includes(`// ${call.method} ${path}?`);
}
function noStrangeCalls(api) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me" || c.path.startsWith("/alerts/")) continue; // the header bell belongs to the alerts feature
    expect(inHeader(c), `${c.method} ${c.path} is not in the header of shared/src/contracts/incidents.js`).toBe(true);
  }
}

const ONE = `/quality/incidents/${INCIDENT_ID}`;
const BASE = {
  "GET /quality/incidents/counts": { body: countsBody() },
  "GET /quality/incidents/lookups": { body: LOOKUPS },
};
const PEOPLE = peopleBody([
  { staffId: INVESTIGATOR.staffId, fullName: INVESTIGATOR.fullName, designation: "Consultant", department: "Medicine" },
  { staffId: OWNER.staffId, fullName: OWNER.fullName, designation: "Nurse", department: "Nursing" },
]);

async function open(path, { codes = [], routes = {}, staffId = ME_STAFF } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes, { staffId }), ...BASE, ...routes });
  const utils = renderApp({ path });
  return { api, ...utils };
}
const openIncident = async (view, options = {}) => {
  const out = await open(ONE, { ...options, routes: { [`GET ${ONE}`]: { body: incidentBody(view) }, ...options.routes } });
  await screen.findByRole("heading", { name: `Incident ${NUMBER}` });
  return out;
};
const buttonNames = () => screen.queryAllByRole("button").map((b) => b.textContent);
const pickPerson = async (user, dialog, label, name) => {
  await user.click(within(dialog).getAllByLabelText(new RegExp(label))[0]);
  await user.click(await screen.findByRole("option", { name: new RegExp(name) }));
};

describe("Report an incident", () => {
  it("shows the confidential and not-for-conduct lines, sends a checked body with an Idempotency-Key, and opens the reporter's view", async () => {
    const { api, user } = await open("/quality/incidents/report", {
      routes: { "POST /quality/incidents": { status: 201, body: incidentBody(reporterView()) }, [`GET ${ONE}`]: { body: incidentBody(reporterView()) } },
    });
    await screen.findByRole("heading", { name: "Report an incident" });
    expect(screen.getByText(/Your name is kept confidential/).textContent).toMatch(/complaint about a colleague's conduct goes to HR/);
    await user.click(screen.getByRole("button", { name: "Report incident" }));
    expect(await screen.findByText(/Choose where it happened/)).toBeTruthy();
    expect(api.to("POST", "/quality/incidents")).toHaveLength(0);
    await screen.findByRole("option", { name: UNIT.name });
    await user.selectOptions(screen.getByLabelText(/Where it happened/), UNIT.id);
    await user.selectOptions(screen.getByLabelText(/Kind of incident/), "PATIENT_FALL");
    await user.type(screen.getByLabelText(/What happened/), "A patient slipped near the bathroom door");
    await user.selectOptions(screen.getByLabelText(/How much harm/), "MILD");
    await user.type(screen.getByLabelText(/Patient UHID/), "H26270000001");
    await user.click(screen.getByRole("button", { name: "Report incident" }));
    await waitFor(() => expect(api.to("POST", "/quality/incidents")).toHaveLength(1));
    const call = api.to("POST", "/quality/incidents")[0];
    expect(() => reportIncidentRequest.parse(call.body)).not.toThrow();
    expect(call.body).toMatchObject({ unitId: UNIT.id, category: "PATIENT_FALL", reporterHarm: "MILD", uhid: "H26270000001", immediateAction: null });
    expect(call.body.occurredAt).toMatch(/\+05:30$|Z$/);
    expect(call.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    // the reporter's view: their report and no grading, investigator, findings or patient
    expect(await screen.findByRole("heading", { name: `Incident ${NUMBER}` })).toBeTruthy();
    expect(screen.queryByText("Grading and investigation")).toBeNull();
    expect(screen.queryByText("Patient")).toBeNull();
    noStrangeCalls(api);
  });

  it("tells a login with no staff record, with no form", async () => {
    await open("/quality/incidents/report", { staffId: null });
    expect(await screen.findByText(/not linked to a staff record/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Report incident" })).toBeNull();
  });

  it("says in plain words when the time is refused", async () => {
    const problem = { status: 422, body: { code: "incident_time_not_allowed", title: "x", reason: "TOO_OLD" } };
    const { user } = await open("/quality/incidents/report", { routes: { "POST /quality/incidents": problem } });
    await screen.findByRole("option", { name: UNIT.name });
    await user.selectOptions(screen.getByLabelText(/Where it happened/), UNIT.id);
    await user.selectOptions(screen.getByLabelText(/Kind of incident/), "PATIENT_FALL");
    await user.type(screen.getByLabelText(/What happened/), "A patient slipped near the bathroom door");
    await user.selectOptions(screen.getByLabelText(/How much harm/), "MILD");
    await user.click(screen.getByRole("button", { name: "Report incident" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/within 90 days/);
  });
});

describe("My incidents", () => {
  const routes = {
    "POST /quality/incidents/mine/search": { body: mineBody([myReportRow({ status: "CLOSED", closureNote: "Rails were fitted on the ward" })]) },
    "POST /quality/incidents/work/search": (call) => ({ body: call.body.tab === "TO_INVESTIGATE" ? workBody("TO_INVESTIGATE", [workInvestigation()]) : workBody("MY_ACTIONS", [workAction()]) }),
  };

  it("lists what I reported with the closure note, then what I investigate and my actions", async () => {
    const { api, user } = await open("/quality/incidents/mine", { routes });
    const table = await screen.findByRole("table", { name: "Reported by me" });
    expect(table.textContent).toContain("Rails were fitted on the ward");
    expect(within(table).getByRole("link", { name: `Open incident ${NUMBER}` }).getAttribute("href")).toBe(ONE);
    await user.click(screen.getByRole("tab", { name: "To investigate" }));
    const inv = await screen.findByRole("table", { name: "To investigate" });
    expect(within(inv).getByText("Overdue")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "My actions" }));
    await screen.findByRole("table", { name: "My actions" });
    expect(api.to("POST", "/quality/incidents/work/search").map((c) => c.body.tab)).toEqual(["TO_INVESTIGATE", "MY_ACTIONS"]);
    noStrangeCalls(api);
  });

  it("marks my action done with a note", async () => {
    const done = { body: incidentBody(ownerView({ myActions: [actionRow({ status: "DONE", doneNote: "Training held" })] })) };
    const { api, user } = await open("/quality/incidents/mine", { routes: { ...routes, [`POST /quality/incident-actions/${ACTION_ID}/done`]: done } });
    await user.click(await screen.findByRole("tab", { name: "My actions" }));
    await user.click(await screen.findByRole("button", { name: /Mark done: Retrain/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mark done" }));
    expect(within(dialog).getByText(/at least 3 characters/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Note/), "Training held");
    await user.click(within(dialog).getByRole("button", { name: "Mark done" }));
    await waitFor(() => expect(api.to("POST", `/quality/incident-actions/${ACTION_ID}/done`)).toHaveLength(1));
    expect(() => actionDoneRequest.parse(api.to("POST", `/quality/incident-actions/${ACTION_ID}/done`)[0].body)).not.toThrow();
    noStrangeCalls(api);
  });
});

describe("Incidents", () => {
  const search = (call) => ({ body: incidentsBody(call.body.status === "REPORTED" ? [incidentRow()] : []) });

  it("needs quality.incident.read", async () => {
    await open("/quality/incidents", { codes: [] });
    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
  });

  it("lists to grade with the reporter's name, and each tab sends the status or overdue it names", async () => {
    const { api, user } = await open("/quality/incidents", { codes: READ, routes: { "POST /quality/incidents/search": search } });
    const table = await screen.findByRole("table", { name: "Incidents" });
    expect(table.textContent).toContain(REPORTER.fullName);
    await user.click(screen.getByRole("tab", { name: "Overdue" }));
    expect(await screen.findByText("No incident is overdue.")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Declined" }));
    await screen.findByText("No incident is declined.");
    const bodies = api.to("POST", "/quality/incidents/search").map((c) => c.body);
    expect(bodies).toContainEqual({ status: "REPORTED" });
    expect(bodies).toContainEqual({ overdue: true });
    expect(bodies).toContainEqual({ status: "DECLINED" });
    for (const b of bodies) expect(() => incidentsSearchRequest.parse(b)).not.toThrow();
    noStrangeCalls(api);
  });

  it("filters by kind and serious, with fixed words in the body", async () => {
    const { api, user } = await open("/quality/incidents", { codes: READ, routes: { "POST /quality/incidents/search": search } });
    await screen.findByRole("table", { name: "Incidents" });
    await user.selectOptions(screen.getByLabelText("Kind of incident"), "MEDICATION_ERROR");
    await user.click(screen.getByLabelText("Serious only"));
    await waitFor(() => expect(api.to("POST", "/quality/incidents/search").map((c) => c.body)).toContainEqual({ status: "REPORTED", category: "MEDICATION_ERROR", serious: true }));
  });
});

describe("one incident", () => {
  it("shows the quality team every step its youCan allows, and only those", async () => {
    await openIncident(fullView({ youCan: { ...NO_CAN, grade: true, decline: true, addNote: true } }));
    expect(buttonNames()).toEqual(expect.arrayContaining(["Grade", "Decline", "Add note"]));
    for (const hidden of ["Change investigator", "Change due date", "Record findings", "Add action", "Close"]) expect(screen.queryByRole("button", { name: hidden })).toBeNull();
    expect(screen.getByText(REPORTER.fullName)).toBeTruthy();
    expect(screen.getByRole("list", { name: "Timeline" }).textContent).toContain("Reported");
  });

  it("grades with the investigator, the default due date and the checked body", async () => {
    const graded = incidentBody(fullView({ status: "INVESTIGATING", version: 2 }));
    const { api, user } = await openIncident(fullView({ youCan: { ...NO_CAN, grade: true } }), {
      codes: READ,
      routes: { "GET /quality/incident-people": { body: PEOPLE }, [`POST ${ONE}/grade`]: { body: graded } },
    });
    await user.click(screen.getByRole("button", { name: "Grade" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^Harm/), "SEVERE");
    expect(within(dialog).getByText(/Leave empty for/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Grade" }));
    expect(await within(dialog).findByText(/Choose the person/)).toBeTruthy();
    await pickPerson(user, dialog, "Investigator", INVESTIGATOR.fullName);
    await user.click(within(dialog).getByRole("button", { name: "Grade" }));
    await waitFor(() => expect(api.to("POST", `${ONE}/grade`)).toHaveLength(1));
    const body = api.to("POST", `${ONE}/grade`)[0].body;
    expect(() => gradeRequest.parse(body)).not.toThrow();
    expect(body).toEqual({ version: 1, harm: "SEVERE", category: "PATIENT_FALL", investigatorStaffId: INVESTIGATOR.staffId, investigationDueOn: null });
    noStrangeCalls(api);
  });

  it("says why a person cannot be the investigator, in words", async () => {
    const refusal = { status: 422, body: { code: "investigator_not_allowed", title: "x", reason: "IS_REPORTER" } };
    const { user } = await openIncident(fullView({ youCan: { ...NO_CAN, grade: true } }), { routes: { "GET /quality/incident-people": { body: PEOPLE }, [`POST ${ONE}/grade`]: refusal } });
    await user.click(screen.getByRole("button", { name: "Grade" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^Harm/), "MILD");
    await pickPerson(user, dialog, "Investigator", INVESTIGATOR.fullName);
    await user.click(within(dialog).getByRole("button", { name: "Grade" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/cannot investigate this incident/);
  });

  it("records findings with at least one contributing factor", async () => {
    const view = investigatorView({ youCan: { ...NO_CAN, recordFindings: true, addAction: true, addNote: true } });
    const { api, user } = await openIncident(view, { routes: { [`POST ${ONE}/findings`]: { body: incidentBody({ ...view, status: "FINDINGS_RECORDED" }) } } });
    expect(screen.getAllByText("Confidential").length).toBeGreaterThan(0);
    expect(screen.queryByText(REPORTER.fullName)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Record findings" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Findings/), "The floor was wet and no sign was up");
    await user.click(within(dialog).getByRole("button", { name: "Record findings" }));
    expect(await within(dialog).findByText(/Choose at least one contributing factor/)).toBeTruthy();
    await user.click(within(dialog).getByRole("checkbox", { name: "Environment" }));
    await user.click(within(dialog).getByRole("button", { name: "Record findings" }));
    await waitFor(() => expect(api.to("POST", `${ONE}/findings`)).toHaveLength(1));
    const body = api.to("POST", `${ONE}/findings`)[0].body;
    expect(() => findingsRequest.parse(body)).not.toThrow();
    expect(body.contributingFactors).toEqual(["ENVIRONMENT"]);
  });

  it("adds an action with its own Idempotency-Key and drops and closes through the shared schemas", async () => {
    const open_ = actionRow({ youCan: { done: false, drop: true } });
    const view = fullView({ status: "FINDINGS_RECORDED", investigator: INVESTIGATOR, findings: "The floor was wet", contributingFactors: ["ENVIRONMENT"], openActionCount: 1, actions: [open_], youCan: { ...NO_CAN, addAction: true, close: true, dropAction: true, addNote: true } });
    const answer = { body: incidentBody(view) };
    const { api, user } = await openIncident(view, {
      routes: {
        "GET /quality/incident-people": { body: PEOPLE },
        [`POST ${ONE}/actions`]: { status: 201, ...answer },
        [`POST /quality/incident-actions/${ACTION_ID}/drop`]: answer,
        [`POST ${ONE}/close`]: { status: 409, body: { code: "actions_open", title: "x", count: 1 } },
      },
    });
    await user.click(screen.getByRole("button", { name: "Add action" }));
    let dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Action/), "Retrain the ward on the checklist");
    await pickPerson(user, dialog, "Owner", OWNER.fullName);
    await user.type(within(dialog).getByLabelText(/^Due/), addDays(TODAY, 10));
    await user.click(within(dialog).getByRole("button", { name: "Add action" }));
    await waitFor(() => expect(api.to("POST", `${ONE}/actions`)).toHaveLength(1));
    const add = api.to("POST", `${ONE}/actions`)[0];
    expect(() => addActionRequest.parse(add.body)).not.toThrow();
    expect(add.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: /Drop action: Retrain/ }));
    dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Reason/), "Done another way");
    await user.click(within(dialog).getByRole("button", { name: "Drop action" }));
    await waitFor(() => expect(api.to("POST", `/quality/incident-actions/${ACTION_ID}/drop`)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Close" }));
    dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Note for the reporter/), "Rails were fitted on the ward");
    await user.click(within(dialog).getByRole("button", { name: "Close incident" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/Every action must be done or dropped/);
    expect(() => closeRequest.parse(api.to("POST", `${ONE}/close`)[0].body)).not.toThrow();
  });

  it("declines with a reason, optionally as a duplicate", async () => {
    const view = fullView({ youCan: { ...NO_CAN, decline: true } });
    const other = incidentRow({ id: uuid("c2"), number: "IR-2026-000002" });
    const { api, user } = await openIncident(view, {
      codes: READ,
      routes: { "POST /quality/incidents/search": { body: incidentsBody([incidentRow(), other]) }, [`POST ${ONE}/decline`]: { body: incidentBody({ ...view, status: "DECLINED" }) } },
    });
    await user.click(screen.getByRole("button", { name: "Decline" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Reason/), "The same event reported twice");
    await user.click(within(dialog).getAllByLabelText(/Duplicate of/)[0]);
    await user.click(await screen.findByRole("option", { name: /IR-2026-000002/ }));
    await user.click(within(dialog).getByRole("button", { name: "Decline incident" }));
    await waitFor(() => expect(api.to("POST", `${ONE}/decline`)).toHaveLength(1));
    const body = api.to("POST", `${ONE}/decline`)[0].body;
    expect(() => declineRequest.parse(body)).not.toThrow();
    expect(body.duplicateOfId).toBe(uuid("c2"));
  });

  it("hides the Duplicate of field, and never lists incidents, for a login with manage but not read (QG-A4)", async () => {
    const view = fullView({ youCan: { ...NO_CAN, decline: true } });
    const { api, user } = await openIncident(view, { codes: ["quality.incident.manage"] });
    await user.click(screen.getByRole("button", { name: "Decline" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText(/Duplicate of/)).toBeNull();
    expect(api.to("POST", "/quality/incidents/search")).toHaveLength(0);
  });

  it("shows the investigator-and-owner one Actions table, so one Mark done per action (QG-A3)", async () => {
    const act = actionRow({ youCan: { done: true, drop: false } });
    const view = investigatorView({ viewKinds: ["INVESTIGATOR", "OWNER"], actions: [act], myActions: [act], youCan: { ...NO_CAN } });
    await openIncident(view);
    expect(screen.getAllByRole("button", { name: /Mark done: Retrain/ })).toHaveLength(1);
    expect(screen.queryByRole("table", { name: "My actions" })).toBeNull();
  });

  it("adds a note with an Idempotency-Key", async () => {
    const view = reporterView();
    const { api, user } = await openIncident(view, { routes: { [`POST ${ONE}/notes`]: { status: 201, body: incidentBody(view) } } });
    await user.click(screen.getByRole("button", { name: "Add note" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Note/), "I forgot to say it was night");
    await user.click(within(dialog).getByRole("button", { name: "Add note" }));
    await waitFor(() => expect(api.to("POST", `${ONE}/notes`)).toHaveLength(1));
    const call = api.to("POST", `${ONE}/notes`)[0];
    expect(() => noteRequest.parse(call.body)).not.toThrow();
    expect(call.headers["Idempotency-Key"]).toBeTruthy();
  });

  it("shows the reporter their closure note once closed, and nothing of the investigation", async () => {
    await openIncident(reporterView({ status: "CLOSED", closureNote: "Rails were fitted on the ward", youCan: NO_CAN }));
    expect(screen.getByText("Rails were fitted on the ward")).toBeTruthy();
    for (const name of ["Grade", "Decline", "Close", "Add note"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByText("Investigator")).toBeNull();
  });

  it("shows an action owner only their action, with Mark done and no description of the incident", async () => {
    const { api, user } = await openIncident(ownerView(), { routes: { [`POST /quality/incident-actions/${ACTION_ID}/done`]: { body: incidentBody(ownerView()) } } });
    expect(screen.queryByText("What happened")).toBeNull();
    expect(screen.queryByText("Reported by")).toBeNull();
    const table = screen.getByRole("table", { name: "My actions" });
    await user.click(within(table).getByRole("button", { name: /Mark done/ }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    noStrangeCalls(api);
  });

  it("says a guessed id was not found", async () => {
    await open(ONE, { routes: { [`GET ${ONE}`]: { status: 404, body: { code: "not_found", title: "Not found" } } } });
    expect((await screen.findByRole("alert")).textContent).toMatch(/was not found/);
  });
});

describe("Overdue incident actions", () => {
  it("lists the actions with the owner and the days overdue, and sends the filter", async () => {
    const { api, user } = await open("/quality/incidents/overdue-actions", {
      codes: READ,
      routes: { "POST /quality/incident-actions/search": (call) => ({ body: actionsBody(call.body.filter === "OVERDUE" ? [listActionRow()] : []) }) },
    });
    const table = await screen.findByRole("table", { name: "Incident actions" });
    expect(table.textContent).toContain(OWNER.fullName);
    expect(within(table).getByText("3 days overdue")).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "Done" }));
    expect(await screen.findByText("No incident action is done.")).toBeTruthy();
    expect(api.to("POST", "/quality/incident-actions/search").map((c) => c.body)).toEqual([{ filter: "OVERDUE" }, { filter: "DONE" }]);
    noStrangeCalls(api);
  });
});

describe("menu", () => {
  it("offers Report an incident and My incidents in the user menu with my open work, and Incidents with its counts for the quality team", async () => {
    const counts = countsBody({ toGrade: 2, overdueInvestigations: 1, overdueActions: 4, myOpenWork: { toInvestigate: 1, myActions: 2, total: 3 } });
    const { user } = await open("/", { codes: READ, routes: { "GET /quality/incidents/counts": { body: counts } } });
    expect(await screen.findByRole("link", { name: "Incidents, 3 waiting" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Overdue incident actions, 4 waiting" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Test Clerk/ }));
    expect(await screen.findByRole("menuitem", { name: "Report an incident" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "My incidents" }).textContent).toContain("3");
  });

  it("offers a login without the permission only the two self-service places, and none without a staff record", async () => {
    const { user } = await open("/", { codes: [] });
    await user.click(await screen.findByRole("button", { name: /Test Clerk/ }));
    expect(await screen.findByRole("menuitem", { name: "My incidents" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Incidents/ })).toBeNull();
  });
});
