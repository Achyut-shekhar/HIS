// @vitest-environment jsdom
// The lab test setup screens (slice 13): the list with its four states, a test's setup, the Set up form, Propose
// new ranges (filled in from the current version) and Change pathologist release. Every proposal is a POST of
// { note, change } with an Idempotency-Key; the pathologist approves elsewhere (Approvals).
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { labSetupChangeRequest } from "@his/shared/contracts/masters";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { LAB_DEFINITION_ID, LAB_MASTERS, LAB_SERVICE_ID, labDefinition, labNotSetUp, labTest, pending, SUPERINTENDENT_MASTERS, UUID_V4, uuid } from "../../../shared/masters/test-fixtures.js";

const WAITING = labNotSetUp({ serviceId: uuid("a4"), code: "ZQ-STAIN", name: "Zq special stain", state: "WAITING", pending: [pending({ op: "DEFINITION_CREATE", summary: "Set up Zq special stain" })] });
const APPROVED = labTest({ serviceId: uuid("a5"), code: "ZQ-HB", name: "Zq haemoglobin", state: "APPROVED", status: "APPROVED", container: "EDTA" });
const NOT_SET_UP = labNotSetUp();
const SENT = { status: 201, body: { requestId: uuid("e1"), status: "PENDING" } };

function open(path, { codes = LAB_MASTERS, routes = {}, definition = labDefinition(), test = labTest() } = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    "POST /lab/masters/tests/search": { body: { tests: [test, NOT_SET_UP, WAITING, APPROVED], nextCursor: null } },
    [`GET /lab/masters/tests/${LAB_SERVICE_ID}`]: { body: { test, definition } },
    [`GET /lab/masters/tests/${NOT_SET_UP.serviceId}`]: { body: { test: NOT_SET_UP, definition: null } },
    [`GET /lab/masters/tests/${WAITING.serviceId}`]: { body: { test: WAITING, definition: null } },
    "POST /lab/masters/changes/check": { body: { ok: true } },
    "POST /lab/masters/changes": SENT,
    ...routes,
  });
  return { api, ...renderApp({ path }) };
}
const rowOf = (name) => screen.getByText(name).closest("tr");

describe("Test setup list", () => {
  it("shows each lab service with its state, and says why a test that is not set up cannot be ordered", async () => {
    const { api } = open("/lab/test-setup");
    await screen.findByRole("table", { name: "Lab tests" });
    expect(within(rowOf("Zq fasting glucose")).getByText("Provisional")).toBeTruthy();
    expect(within(rowOf("Zq haemoglobin")).getByText("Approved")).toBeTruthy();
    expect(within(rowOf("Zq vitamin D")).getByText("Not set up")).toBeTruthy();
    expect(within(rowOf("Zq vitamin D")).getByText("Cannot be ordered")).toBeTruthy();
    expect(within(rowOf("Zq special stain")).getByText("Waiting for approval")).toBeTruthy();
    expect(screen.getByText(/added by billing first/)).toBeTruthy();
    expect(api.to("POST", "/lab/masters/tests/search")[0].body).toEqual({});
  });

  it("filters by state with a POST, and Set up is offered only for a test that is not set up", async () => {
    const { api, user } = open("/lab/test-setup");
    await screen.findByRole("table", { name: "Lab tests" });
    expect(screen.getByRole("link", { name: "Set up Zq vitamin D" }).getAttribute("href")).toBe(`/lab/test-setup/${NOT_SET_UP.serviceId}/set-up`);
    expect(screen.queryByRole("link", { name: "Set up Zq fasting glucose" })).toBeNull();
    expect(screen.getByRole("link", { name: "Open Zq special stain" })).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("State"), "NOT_SET_UP");
    await waitFor(() => expect(api.to("POST", "/lab/masters/tests/search").some((c) => c.body.state === "NOT_SET_UP")).toBe(true));
  });

  it("a reader (no propose grant) is offered Open only", async () => {
    open("/lab/test-setup", { codes: SUPERINTENDENT_MASTERS });
    await screen.findByRole("table", { name: "Lab tests" });
    expect(screen.queryByRole("link", { name: /^Set up/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Open Zq vitamin D" })).toBeTruthy();
  });

  it("a user without the lab master grant sees no access", async () => {
    open("/lab/test-setup", { codes: ["lab.worklist.read"] });
    expect(await screen.findByText(/You do not have access/)).toBeTruthy();
  });
});

describe("A test's setup", () => {
  it("shows the container, who releases, each parameter's ranges and limits, and the version with its badge", async () => {
    open(`/lab/test-setup/${LAB_SERVICE_ID}`);
    const table = await screen.findByRole("table", { name: "Parameters, ranges and limits" });
    expect(within(table).getByText("Any, All ages: 70 to 100")).toBeTruthy();
    expect(within(table).getByText("Critical low 40; critical high 500")).toBeTruthy();
    expect(screen.getByText("Ranges, version 1")).toBeTruthy();
    expect(screen.getAllByText("Provisional").length).toBeGreaterThan(0);
    expect(screen.getByText(/Fluoride \(grey\)/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Propose new ranges" }).getAttribute("href")).toBe(`/lab/test-setup/${LAB_SERVICE_ID}/ranges`);
  });

  it("a test that is not set up says doctors cannot order it and offers Set up; a waiting one only says it waits", async () => {
    open(`/lab/test-setup/${NOT_SET_UP.serviceId}`);
    expect(await screen.findByText("Doctors cannot order this test until it is set up and approved.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Set up" })).toBeTruthy();
  });
  it("a waiting setup lists the waiting request and offers no Set up", async () => {
    open(`/lab/test-setup/${WAITING.serviceId}`);
    expect(await screen.findByText(/A setup has been proposed and waits for approval/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Set up" })).toBeNull();
    expect(screen.getByText(/Set up Zq special stain/)).toBeTruthy();
  });

  it("Change pathologist release sends DEFINITION_UPDATE", async () => {
    const { api, user } = open(`/lab/test-setup/${LAB_SERVICE_ID}`);
    await user.click(await screen.findByRole("button", { name: "Change pathologist release" }));
    const dialog = await screen.findByRole("dialog", { name: "Change pathologist release" });
    await user.click(within(dialog).getByLabelText("A pathologist must release the result"));
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await within(dialog).findByText("Sent for approval");
    const sent = api.to("POST", "/lab/masters/changes")[0];
    expect(sent.body).toEqual({ note: null, change: { op: "DEFINITION_UPDATE", definitionId: LAB_DEFINITION_ID, needsPathologist: true } });
    expect(sent.headers["Idempotency-Key"]).toMatch(UUID_V4);
  });
});

describe("Propose new ranges", () => {
  it("starts from the current ranges and limits; sent unchanged it approves them as they are, with the base version", async () => {
    const { api, user } = open(`/lab/test-setup/${LAB_SERVICE_ID}/ranges`);
    expect((await screen.findByLabelText("Low of range 1")).value).toBe("70");
    expect(screen.getByLabelText("High of range 1").value).toBe("100");
    expect(screen.getByLabelText("Critical high of limits 1").value).toBe("500");
    expect(screen.getByLabelText("Note for the approver").value).toBe("Approve as they are");
    await user.click(screen.getByRole("button", { name: "Send ranges for approval" }));
    await screen.findByText("Sent for approval");
    const body = api.to("POST", "/lab/masters/changes")[0].body;
    expect(body).toEqual({ note: "Approve as they are", change: { op: "RANGE_SET", definitionId: LAB_DEFINITION_ID, baseVersion: 1, ranges: labDefinition().currentSet.ranges, rules: labDefinition().currentSet.rules } });
    expect(labSetupChangeRequest.safeParse(body).success).toBe(true);
  });

  it("an edited limit and an added band are sent; a refused check puts the words beside the field", async () => {
    const { api, user } = open(`/lab/test-setup/${LAB_SERVICE_ID}/ranges`, {
      routes: { "POST /lab/masters/changes/check": { status: 422, body: { code: "rule_violated", title: "Refused", errors: [{ path: "ranges[0].high", code: "low_above_high", message: "The low is above the high" }] } } },
    });
    const high = await screen.findByLabelText("High of range 1");
    await user.clear(high);
    await user.type(high, "60");
    await user.click(screen.getByRole("button", { name: "Add a range" }));
    expect(screen.getByLabelText("Low of range 2")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(await screen.findByText("The low is above the high")).toBeTruthy();
    const body = api.to("POST", "/lab/masters/changes/check")[0].body;
    expect(body.change.ranges[0].high).toBe("60");
    expect(body.change.ranges).toHaveLength(2);
    expect(body.change.ranges[1]).toMatchObject({ parameterCode: "GLU", ageMinDays: 0, ageMaxDays: null, low: null, high: null });
  });

  it("master_changed (an approval came first) is shown in words", async () => {
    const { user } = open(`/lab/test-setup/${LAB_SERVICE_ID}/ranges`, { routes: { "POST /lab/masters/changes": { status: 409, body: { code: "master_changed", title: "Changed" } } } });
    await user.click(await screen.findByRole("button", { name: "Send ranges for approval" }));
    expect(await screen.findByText(/Another change was approved after this was written/)).toBeTruthy();
  });
});

describe("Set up a test", () => {
  it("builds DEFINITION_CREATE from the container, parameters, ranges and limits; Check and Send use the same body", async () => {
    const { api, user } = open(`/lab/test-setup/${NOT_SET_UP.serviceId}/set-up`);
    await screen.findByText("Set up Zq vitamin D");
    await user.selectOptions(screen.getByLabelText("Container"), "PLAIN");
    await user.type(screen.getByLabelText("Code of parameter 1"), "vitd");
    await user.type(screen.getByLabelText("Name of parameter 1"), "Vitamin D");
    await user.type(screen.getByLabelText("Unit of parameter 1"), "ng/mL");
    await user.clear(screen.getByLabelText("Decimal places of parameter 1"));
    await user.type(screen.getByLabelText("Decimal places of parameter 1"), "1");
    await user.click(screen.getByRole("button", { name: "Add a range" }));
    await user.selectOptions(screen.getByLabelText("Parameter of range 1"), "VITD");
    await user.type(screen.getByLabelText("Low of range 1"), "30");
    await user.type(screen.getByLabelText("High of range 1"), "100");
    await user.click(screen.getByRole("button", { name: "Add limits" }));
    await user.type(screen.getByLabelText("Critical low of limits 1"), "10");
    await user.click(screen.getByLabelText("A pathologist must release the result"));
    await user.click(screen.getByRole("button", { name: "Check" }));
    await screen.findByText("Checked: nothing is wrong with this change.");
    await user.click(screen.getByRole("button", { name: "Send setup for approval" }));
    await screen.findByText("Sent for approval");
    const checked = api.to("POST", "/lab/masters/changes/check")[0].body;
    const sent = api.to("POST", "/lab/masters/changes")[0];
    expect(sent.body).toEqual(checked);
    expect(sent.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(sent.body.change).toEqual({
      op: "DEFINITION_CREATE",
      serviceId: NOT_SET_UP.serviceId,
      container: "PLAIN",
      needsPathologist: true,
      parameters: [{ code: "vitd", name: "Vitamin D", unit: "ng/mL", kind: "NUMERIC", decimals: 1 }],
      ranges: [{ parameterCode: "VITD", sex: "ANY", ageMinDays: 0, ageMaxDays: null, low: "30", high: "100" }],
      rules: [{ parameterCode: "VITD", criticalLow: "10", criticalHigh: null, deltaKind: null, deltaThreshold: null, deltaWindowDays: null }],
    });
    expect(labSetupChangeRequest.safeParse(sent.body).success).toBe(true);
  });

  it("the answer stays on the page when the test turns to Waiting for approval after Send (the form is not swapped for the notice)", async () => {
    let sent = false;
    const { user } = open(`/lab/test-setup/${NOT_SET_UP.serviceId}/set-up`, {
      routes: {
        [`GET /lab/masters/tests/${NOT_SET_UP.serviceId}`]: () => ({ body: { test: sent ? WAITING : NOT_SET_UP, definition: null } }),
        "POST /lab/masters/changes": () => {
          sent = true;
          return SENT;
        },
      },
    });
    await screen.findByText("Set up Zq vitamin D");
    await user.type(screen.getByLabelText("Code of parameter 1"), "vitd");
    await user.type(screen.getByLabelText("Name of parameter 1"), "Vitamin D");
    await user.type(screen.getByLabelText("Unit of parameter 1"), "ng/mL");
    await user.click(screen.getByRole("button", { name: "Check" }));
    await screen.findByText("Checked: nothing is wrong with this change.");
    await user.click(screen.getByRole("button", { name: "Send setup for approval" }));
    await screen.findByText("Sent for approval");
    await waitFor(() => expect(screen.queryByText(/already has a setup/)).toBeNull());
    expect(screen.getByText("Sent for approval")).toBeTruthy();
  });

  it("a text parameter has no decimal places and offers no ranges", async () => {
    const { user } = open(`/lab/test-setup/${NOT_SET_UP.serviceId}/set-up`);
    await user.selectOptions(await screen.findByLabelText("Result kind of parameter 1"), "TEXT");
    expect(screen.getByLabelText("Decimal places of parameter 1").disabled).toBe(true);
    await user.type(screen.getByLabelText("Code of parameter 1"), "stain");
    expect(screen.getByRole("button", { name: "Add a range" }).disabled).toBe(true);
  });

  it("a test that already has a setup says so instead of showing the form", async () => {
    open(`/lab/test-setup/${LAB_SERVICE_ID}/set-up`);
    expect(await screen.findByText(/already has a setup/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send setup for approval" })).toBeNull();
  });

  it("a reader cannot open the form", async () => {
    open(`/lab/test-setup/${NOT_SET_UP.serviceId}/set-up`, { codes: SUPERINTENDENT_MASTERS });
    expect(await screen.findByText(/You do not have access/)).toBeTruthy();
  });
});
