// @vitest-environment jsdom
// The imaging study setup screens (slice 13): the list with its states, a study's setup with the report
// template as the radiologist sees it, the Set up form and Propose a new version (filled in from the current
// version). Every proposal is a POST of { note, change } with an Idempotency-Key.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { radiologySetupChangeRequest } from "@his/shared/contracts/masters";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { pending, RADIOLOGY_MASTERS, STUDY_DEFINITION_ID, STUDY_SERVICE_ID, studyDefinition, studyNotSetUp, studySetup, SUPERINTENDENT_MASTERS, UUID_V4, uuid } from "../../../shared/masters/test-fixtures.js";

const NOT_SET_UP = studyNotSetUp();
const WAITING = studyNotSetUp({ serviceId: uuid("c4"), code: "ZQ-MRI", name: "Zq MRI knee", state: "WAITING", pending: [pending({ op: "DEFINITION_CREATE", summary: "Set up Zq MRI knee" })] });
const SENT = { status: 201, body: { requestId: uuid("e1"), status: "PENDING" } };

function open(path, { codes = RADIOLOGY_MASTERS, routes = {}, definition = studyDefinition() } = {}) {
  const study = studySetup();
  const api = mockApi({
    "GET /auth/me": me(codes),
    "POST /radiology/masters/studies/search": { body: { studies: [study, NOT_SET_UP, WAITING], nextCursor: null } },
    [`GET /radiology/masters/studies/${STUDY_SERVICE_ID}`]: { body: { study, definition } },
    [`GET /radiology/masters/studies/${NOT_SET_UP.serviceId}`]: { body: { study: NOT_SET_UP, definition: null } },
    "POST /radiology/masters/changes/check": { body: { ok: true } },
    "POST /radiology/masters/changes": SENT,
    ...routes,
  });
  return { api, ...renderApp({ path }) };
}
const rowOf = (name) => screen.getByText(name).closest("tr");

describe("Study setup list", () => {
  it("shows each radiology service with its state, modality and slot", async () => {
    const { api } = open("/radiology/study-setup");
    await screen.findByRole("table", { name: "Imaging studies" });
    const xray = rowOf("Zq X-ray chest");
    expect(within(xray).getByText("Provisional")).toBeTruthy();
    expect(within(xray).getByText("X-ray")).toBeTruthy();
    expect(within(xray).getByText("10 min")).toBeTruthy();
    expect(within(rowOf("Zq ultrasound abdomen")).getByText("Cannot be ordered")).toBeTruthy();
    expect(within(rowOf("Zq MRI knee")).getByText("Waiting for approval")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Set up Zq ultrasound abdomen" }).getAttribute("href")).toBe(`/radiology/study-setup/${NOT_SET_UP.serviceId}/set-up`);
    expect(api.to("POST", "/radiology/masters/studies/search")[0].body).toEqual({});
  });

  it("filters by modality with a POST", async () => {
    const { api, user } = open("/radiology/study-setup");
    await screen.findByRole("table", { name: "Imaging studies" });
    await user.selectOptions(screen.getByLabelText("Modality"), "CT");
    await waitFor(() => expect(api.to("POST", "/radiology/masters/studies/search").some((c) => c.body.modality === "CT")).toBe(true));
  });

  it("a user without the radiology master grant sees no access", async () => {
    open("/radiology/study-setup", { codes: ["radiology.booking.manage"] });
    expect(await screen.findByText(/You do not have access/)).toBeTruthy();
  });
});

describe("A study's setup", () => {
  it("shows the modality, slot, contrast, preparation and the template sections with their line breaks", async () => {
    open(`/radiology/study-setup/${STUDY_SERVICE_ID}`);
    const template = await screen.findByLabelText("Report template");
    expect(within(template).getByText(/Lungs are clear\.\s*Heart size is normal\./).style.whiteSpace).toBe("pre-wrap");
    expect(within(template).getByText("Technique")).toBeTruthy();
    expect(screen.getByText("Version 1")).toBeTruthy();
    expect(screen.getByText("Remove metal objects", { exact: false })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Propose a new version" }).getAttribute("href")).toBe(`/radiology/study-setup/${STUDY_SERVICE_ID}/version`);
  });
  it("a study that is not set up says doctors cannot order it", async () => {
    open(`/radiology/study-setup/${NOT_SET_UP.serviceId}`);
    expect(await screen.findByText("Doctors cannot order this study until it is set up and approved.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Set up" })).toBeTruthy();
  });
});

describe("Propose a new version", () => {
  it("starts from the current version; sent unchanged it approves it as it is, with the base version", async () => {
    const { api, user } = open(`/radiology/study-setup/${STUDY_SERVICE_ID}/version`);
    expect((await screen.findByLabelText("Slot length (minutes)")).value).toBe("10");
    expect(screen.getByLabelText("Findings").value).toBe("Lungs are clear.\nHeart size is normal.");
    expect(screen.queryByLabelText("Modality")).toBeNull(); // never changes
    expect(screen.getByLabelText("Note for the approver").value).toBe("Approve as they are");
    await user.click(screen.getByRole("button", { name: "Send version for approval" }));
    await screen.findByText("Sent for approval");
    const body = api.to("POST", "/radiology/masters/changes")[0].body;
    expect(body.change).toEqual({
      op: "VERSION",
      definitionId: STUDY_DEFINITION_ID,
      baseVersion: 1,
      slotMinutes: 10,
      usesContrast: false,
      preparation: "Remove metal objects",
      templateTechnique: "PA view of the chest.",
      templateFindings: "Lungs are clear.\nHeart size is normal.",
      templateImpression: "No acute abnormality.",
    });
    expect(radiologySetupChangeRequest.safeParse(body).success).toBe(true);
  });

  it("a changed slot length is sent as a whole number; a refusal is shown beside its field", async () => {
    const { api, user } = open(`/radiology/study-setup/${STUDY_SERVICE_ID}/version`, {
      routes: { "POST /radiology/masters/changes/check": { status: 422, body: { code: "validation_failed", title: "Refused", errors: [{ field: "change.slotMinutes", message: "At least 5 minutes" }] } } },
    });
    const slot = await screen.findByLabelText("Slot length (minutes)");
    await user.clear(slot);
    await user.type(slot, "3");
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(await screen.findByText("At least 5 minutes")).toBeTruthy();
    expect(api.to("POST", "/radiology/masters/changes/check")[0].body.change.slotMinutes).toBe(3);
  });
});

describe("Set up a study", () => {
  it("builds DEFINITION_CREATE with the modality; a blank preparation is null", async () => {
    const { api, user } = open(`/radiology/study-setup/${NOT_SET_UP.serviceId}/set-up`);
    await screen.findByText("Set up Zq ultrasound abdomen");
    await user.selectOptions(screen.getByLabelText("Modality"), "ULTRASOUND");
    await user.clear(screen.getByLabelText("Slot length (minutes)"));
    await user.type(screen.getByLabelText("Slot length (minutes)"), "20");
    await user.type(screen.getByLabelText("Impression"), "Normal study");
    await user.click(screen.getByRole("button", { name: "Send setup for approval" }));
    await screen.findByText("Sent for approval");
    const sent = api.to("POST", "/radiology/masters/changes")[0];
    expect(sent.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(sent.body.change).toEqual({
      op: "DEFINITION_CREATE",
      serviceId: NOT_SET_UP.serviceId,
      modality: "ULTRASOUND",
      slotMinutes: 20,
      usesContrast: false,
      preparation: null,
      templateTechnique: "",
      templateFindings: "",
      templateImpression: "Normal study",
    });
    expect(radiologySetupChangeRequest.safeParse(sent.body).success).toBe(true);
  });
  it("a study that already has a setup shows no form; a reader cannot open it", async () => {
    const first = open(`/radiology/study-setup/${STUDY_SERVICE_ID}/set-up`);
    expect(await screen.findByText(/already has a setup/)).toBeTruthy();
    first.unmount();
    open(`/radiology/study-setup/${NOT_SET_UP.serviceId}/set-up`, { codes: SUPERINTENDENT_MASTERS });
    expect(await screen.findByText(/You do not have access/)).toBeTruthy();
  });
});
