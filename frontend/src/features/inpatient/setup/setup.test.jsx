// @vitest-environment jsdom
// Bed setup and room classes and deposits (slice 17, W12): the lists with pending proposals marked, each proposal's body
// (checked against the shared schemas, with an Idempotency-Key), the refusals in words, the two Reviews (old against new,
// outdated, blocked, approve as they are), and who sees what. The API is faked at fetch(); fakes follow the contract header.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { bedSetupRequest, moneySetupRequest } from "@his/shared/contracts/inpatient-setup";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { uuid } from "../test-fixtures.js";

const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DESK = ["inpatient.bed_setup.propose", "inpatient.bed.read"];
const BEDS = "/inpatient/setup/wards";
const MONEY = "/inpatient/setup/money";
const WARD = uuid("51");
const BED1 = uuid("b1");
const BED2 = uuid("b2");
const person = { staffId: uuid("a1"), fullName: "Zqone Kxw" };

const bed = (over = {}) => ({ id: BED1, code: "MW-01", bedClass: "GENERAL", className: "General", state: "VACANT_CLEAN", active: true, version: 2, canChangeClass: true, canDeactivate: true, canReactivate: false, ...over });
const wards = (over = {}) => ({
  departments: [{ id: uuid("d1"), name: "Medicine" }],
  classes: [
    { id: uuid("c1"), code: "GENERAL", name: "General" },
    { id: uuid("c2"), code: "PRIVATE", name: "Private" },
  ],
  wards: [
    {
      id: WARD,
      code: "MW",
      name: "Medical ward",
      kind: "WARD",
      department: { id: uuid("d1"), name: "Medicine" },
      active: true,
      version: 4,
      canDeactivate: false,
      pendingCount: 0,
      beds: [bed(), bed({ id: BED2, code: "MW-02", state: "OCCUPIED", canChangeClass: false, canDeactivate: false })],
    },
  ],
  pending: [],
  ...over,
});
const pendingRow = (over = {}) => ({ approvalId: uuid("a9"), op: "BED_SET_ACTIVE", subject: { label: "Bed MW-01", code: "MW-01" }, objectId: BED1, requestedAt: "2026-12-18T04:00:00.000Z", requestedBy: person, note: null, ...over });

describe("Bed setup", () => {
  it("lists wards and beds, offers a change only where the bed allows it, and marks what waits for approval", async () => {
    mockApi({ "GET /auth/me": me(DESK), [`GET ${BEDS}`]: { body: wards({ pending: [pendingRow()] }) } });
    renderApp({ path: "/inpatient/bed-setup" });
    const table = await screen.findByRole("table", { name: "Beds of Medical ward" });
    expect(table.textContent).toContain("MW-02");
    expect(within(table).getAllByText("Waiting for approval").length).toBeGreaterThan(0);
    // the waiting bed offers nothing; the occupied bed offers nothing
    expect(within(table).queryByRole("button", { name: "Deactivate bed MW-01" })).toBeNull();
    expect(within(table).queryByRole("button", { name: "Deactivate bed MW-02" })).toBeNull();
    expect(screen.getByRole("link", { name: "Read" }).getAttribute("href")).toBe(`/approvals/${uuid("a9")}`);
    expect(screen.getByRole("button", { name: "Deactivate ward" }).hasAttribute("disabled")).toBe(true);
  });

  it("proposes a bed's deactivation with the bed's version and an Idempotency-Key, then says it is waiting", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`GET ${BEDS}`]: { body: wards() },
      "POST /inpatient/setup/bed-proposals": { status: 201, body: { approvalId: uuid("a8"), pending: pendingRow() } },
    });
    const { user } = renderApp({ path: "/inpatient/bed-setup" });
    await user.click(await screen.findByRole("button", { name: "Deactivate bed MW-01" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Ask to deactivate" }));
    await waitFor(() => expect(api.to("POST", "/inpatient/setup/bed-proposals")).toHaveLength(1));
    const call = api.to("POST", "/inpatient/setup/bed-proposals")[0];
    expect(bedSetupRequest.parse(call.body)).toEqual({ note: null, change: { op: "BED_SET_ACTIVE", bedId: BED1, active: false, baseVersion: 2 } });
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(await screen.findByText("Sent for approval")).toBeTruthy();
  });

  it("adds beds from typed codes and says which codes are already used", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`GET ${BEDS}`]: { body: wards() },
      "POST /inpatient/setup/bed-proposals": { status: 409, body: { code: "bed_code_taken", title: "x", codes: ["MW-11"] } },
    });
    const { user } = renderApp({ path: "/inpatient/bed-setup" });
    await user.click(await screen.findByRole("button", { name: "Add beds" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Bed codes/), "mw-11, MW-12");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/inpatient/setup/bed-proposals")).toHaveLength(1));
    expect(bedSetupRequest.parse(api.to("POST", "/inpatient/setup/bed-proposals")[0].body).change).toEqual({ op: "BEDS_ADD", unitId: WARD, bedClass: "GENERAL", codes: ["MW-11", "MW-12"] });
    expect(await within(dialog).findByText(/already used in the hospital: MW-11/)).toBeTruthy();
  });

  it("does not send an incomplete ward form", async () => {
    const api = mockApi({ "GET /auth/me": me(DESK), [`GET ${BEDS}`]: { body: wards() } });
    const { user } = renderApp({ path: "/inpatient/bed-setup" });
    await user.click(await screen.findByRole("button", { name: "Add a ward" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/ward code/i);
    expect(api.to("POST", "/inpatient/setup/bed-proposals")).toHaveLength(0);
  });

  it("an approver reads the list but sees no change buttons; a user without either permission has no access", async () => {
    mockApi({ "GET /auth/me": me(["inpatient.bed_setup.approve"]), [`GET ${BEDS}`]: { body: wards() } });
    renderApp({ path: "/inpatient/bed-setup" });
    await screen.findByRole("table", { name: "Beds of Medical ward" });
    expect(screen.queryByRole("button", { name: "Add a ward" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Deactivate bed MW-01" })).toBeNull();
  });
  it("no access without a setup permission", async () => {
    mockApi({ "GET /auth/me": me(["inpatient.bed.read"]) });
    renderApp({ path: "/inpatient/bed-setup" });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
  });
});

const svc = { id: uuid("e5"), code: "RM-GEN", name: "General room" };
const money = (over = {}) => ({
  classes: [
    { id: uuid("c1"), code: "GENERAL", name: "General", version: 1, service: svc, rule: { id: uuid("r1"), minimumPaise: 500000, lowBalancePaise: 200000, status: "PROVISIONAL", version: 1 } },
    { id: uuid("c2"), code: "ICU", name: "ICU", version: 1, service: { id: uuid("e6"), code: "RM-ICU", name: "ICU room" }, rule: { id: uuid("r2"), minimumPaise: 3000000, lowBalancePaise: 1500000, status: "APPROVED", version: 3 } },
  ],
  services: [svc, { id: uuid("e6"), code: "RM-ICU", name: "ICU room" }],
  pending: [],
  reviewNote: "From approval, the deposit status of admissions still in hospital follows the new rule. Waivers already approved are not changed.",
  ...over,
});
const EXEC = ["inpatient.money_setup.propose"];

describe("Room classes and deposits", () => {
  it("shows each class with its rule in rupees and marks a provisional rule", async () => {
    mockApi({ "GET /auth/me": me(EXEC), [`GET ${MONEY}`]: { body: money({ pending: [pendingRow({ op: "DEPOSIT_RULE", objectId: uuid("c1"), subject: { label: "General", code: "GENERAL" } })] }) } });
    renderApp({ path: "/inpatient/room-classes" });
    const table = await screen.findByRole("table", { name: "Room classes" });
    expect(table.textContent).toContain("\u20B95,000.00");
    expect(table.textContent).toContain("\u20B92,000.00");
    expect(within(table).getByText("Provisional")).toBeTruthy();
    expect(within(table).getByText("Approved")).toBeTruthy();
    expect(within(table).getAllByText("Waiting for approval")).toHaveLength(1);
    expect(screen.getByText(/Waivers already approved are not changed/)).toBeTruthy();
  });

  it("proposes the deposit rule in paise from rupees, with the rule's version", async () => {
    const api = mockApi({
      "GET /auth/me": me(EXEC),
      [`GET ${MONEY}`]: { body: money() },
      "POST /inpatient/setup/money-proposals": { status: 201, body: { approvalId: uuid("a8"), pending: pendingRow({ op: "DEPOSIT_RULE" }) } },
    });
    const { user } = renderApp({ path: "/inpatient/room-classes" });
    await user.click(await screen.findByRole("button", { name: "Change the deposit rule of General" }));
    const dialog = screen.getByRole("dialog");
    const minimum = within(dialog).getByLabelText(/Minimum deposit/);
    await user.clear(minimum);
    await user.type(minimum, "6000.50");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/inpatient/setup/money-proposals")).toHaveLength(1));
    const call = api.to("POST", "/inpatient/setup/money-proposals")[0];
    expect(moneySetupRequest.parse(call.body).change).toEqual({ op: "DEPOSIT_RULE", bedClass: "GENERAL", minimumPaise: 600050, lowBalancePaise: 200000, baseVersion: 1 });
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(await screen.findByText("Sent for approval")).toBeTruthy();
  });

  it("refuses a low-balance line at or above the minimum before sending", async () => {
    const api = mockApi({ "GET /auth/me": me(EXEC), [`GET ${MONEY}`]: { body: money() } });
    const { user } = renderApp({ path: "/inpatient/room-classes" });
    await user.click(await screen.findByRole("button", { name: "Change the deposit rule of General" }));
    const dialog = screen.getByRole("dialog");
    const low = within(dialog).getByLabelText(/Low-balance line/);
    await user.clear(low);
    await user.type(low, "5000");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/low-balance line must be below the minimum/i)).toBeTruthy();
    expect(api.to("POST", "/inpatient/setup/money-proposals")).toHaveLength(0);
  });

  it("changes the room service and says in words when another proposal already waits", async () => {
    const api = mockApi({
      "GET /auth/me": me(EXEC),
      [`GET ${MONEY}`]: { body: money() },
      "POST /inpatient/setup/money-proposals": { status: 409, body: { code: "setup_proposal_pending", title: "x" } },
    });
    const { user } = renderApp({ path: "/inpatient/room-classes" });
    await user.click(await screen.findByRole("button", { name: "Change the name and room service of ICU" }));
    const dialog = screen.getByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/Room service/), uuid("e5")); 
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/inpatient/setup/money-proposals")).toHaveLength(1));
    expect(moneySetupRequest.parse(api.to("POST", "/inpatient/setup/money-proposals")[0].body).change).toEqual({ op: "CLASS_UPDATE", bedClass: "ICU", name: "ICU", serviceId: uuid("e5"), baseVersion: 1 });
    expect(await within(dialog).findByText(/already waiting for approval/)).toBeTruthy();
  });
});

const ID = uuid("a1");
const summary = (kind, title, detail, over = {}) => ({
  id: ID,
  kind,
  title,
  summary: "x",
  status: "PENDING",
  requestedAt: "2026-12-18T04:00:00.000Z",
  requestedBy: { id: uuid("e1"), displayName: "Zqexec Desk" },
  decidedAt: null,
  decidedBy: null,
  decisionNote: null,
  mine: false,
  canDecide: true,
  blockedBy: null,
  payloadHash: "a".repeat(64),
  detail,
  ...over,
});
async function openReview(codes, request) {
  mockApi({ "GET /auth/me": me(codes), "GET /approvals/inbox": { body: { data: [], total: 0 } }, [`GET /approvals/${ID}`]: { body: { request } } });
  const app = renderApp({ path: `/approvals/${ID}` });
  await screen.findByRole("heading", { name: request.title });
  return app;
}

describe("the bed setup Review", () => {
  it("shows a class change old against new", async () => {
    const detail = { note: "Needed", change: { op: "BED_CLASS_CHANGE", bedId: BED1, bedClass: "PRIVATE", baseVersion: 2 }, subject: { label: "Bed MW-01", code: "MW-01" }, stale: false, blocked: null, before: { bedClass: "GENERAL", className: "General", state: "VACANT_CLEAN" } };
    await openReview(["inpatient.bed_setup.approve"], summary("inpatient.bed_setup", "Bed setup", detail));
    const table = await screen.findByRole("table", { name: "Bed setup change" });
    expect(table.textContent).toContain("General");
    expect(table.textContent).toContain("Private");
    expect(screen.getByText("Needed")).toBeTruthy();
    expect(screen.queryByText(/Outdated/)).toBeNull();
  });
  it("marks an outdated request and one blocked by the bed's state", async () => {
    const detail = { note: null, change: { op: "BED_SET_ACTIVE", bedId: BED1, active: false, baseVersion: 2 }, subject: { label: "Bed MW-01", code: "MW-01" }, stale: true, blocked: "BED_NOT_VACANT_FOR_SETUP", before: { active: true, state: "OCCUPIED" } };
    await openReview(["inpatient.bed_setup.approve"], summary("inpatient.bed_setup", "Bed setup", detail));
    expect(await screen.findByText(/Outdated: approving would now be refused/)).toBeTruthy();
    expect(screen.getByText(/Blocked: the bed cannot be changed now/)).toBeTruthy();
    expect(screen.getByText(/Only a vacant or blocked bed can be changed/)).toBeTruthy();
  });
});

describe("the money setup Review", () => {
  it("shows the rule old against new in rupees, the note about live admissions, and offers approving as they are", async () => {
    const same = { note: null, change: { op: "DEPOSIT_RULE", bedClass: "GENERAL", minimumPaise: 500000, lowBalancePaise: 200000, baseVersion: 1 }, subject: { label: "General", code: "GENERAL" }, stale: false, before: { minimumPaise: 500000, lowBalancePaise: 200000, status: "PROVISIONAL" }, reviewNote: "From approval, the deposit status of admissions still in hospital follows the new rule. Waivers already approved are not changed." };
    await openReview(["inpatient.money_setup.approve"], summary("inpatient.money_setup", "Room classes and deposits", same));
    const table = await screen.findByRole("table", { name: "Room class change" });
    expect(table.textContent).toContain("\u20B95,000.00");
    expect(screen.getByText(/approve them as they are/)).toBeTruthy();
    expect(screen.getByText(/Waivers already approved are not changed/)).toBeTruthy();
  });
  it("highlights a changed value", async () => {
    const detail = { note: null, change: { op: "DEPOSIT_RULE", bedClass: "ICU", minimumPaise: 3500000, lowBalancePaise: 1500000, baseVersion: 3 }, subject: { label: "ICU", code: "ICU" }, stale: false, before: { minimumPaise: 3000000, lowBalancePaise: 1500000, status: "APPROVED" } };
    await openReview(["inpatient.money_setup.approve"], summary("inpatient.money_setup", "Room classes and deposits", detail));
    const table = await screen.findByRole("table", { name: "Room class change" });
    const changed = [...table.querySelectorAll("tr[data-changed='true']")];
    expect(changed).toHaveLength(1);
    expect(changed[0].textContent).toContain("\u20B935,000.00");
  });
});

describe("review fixes M1, M3, M4, M8, M9", () => {
  it("M1: a blocked ward and a blocked room service each get their own words, not the bed's", async () => {
    const ward = { note: null, change: { op: "WARD_SET_ACTIVE", unitId: WARD, active: false, baseVersion: 4 }, subject: { label: "Medical ward", code: "MW" }, stale: false, blocked: "WARD_HAS_ACTIVE_BEDS", before: { active: true, activeBeds: 2 } };
    const { unmount } = await openReview(["inpatient.bed_setup.approve"], summary("inpatient.bed_setup", "Bed setup", ward));
    expect(await screen.findByText("Blocked: the ward still has active beds")).toBeTruthy();
    expect(screen.queryByText(/the bed cannot be changed/)).toBeNull();
    expect(screen.queryByText(/once the bed is free/)).toBeNull();
    unmount();
    const svcBlocked = { note: null, change: { op: "CLASS_UPDATE", bedClass: "GENERAL", name: "General", serviceId: uuid("e5"), baseVersion: 1 }, subject: { label: "General", code: "GENERAL" }, stale: false, blocked: "SERVICE_NOT_ACCOMMODATION", before: { name: "General", service: svc } };
    await openReview(["inpatient.money_setup.approve"], summary("inpatient.money_setup", "Room classes and deposits", svcBlocked));
    expect(await screen.findByText(/no longer an active accommodation service; reject this request/)).toBeTruthy();
    expect(screen.queryByText(/once the bed is free/)).toBeNull();
    expect(screen.queryByText(/the bed cannot be changed/)).toBeNull();
  });

  it("M3 and M4: a taken ward code shows the server's words, a stale version the stale words, a rule violation its reason", async () => {
    const { setupRefusalText } = await import("../words.js");
    const { ApiError } = await import("../../../shared/api.js");
    const taken = new ApiError({ code: "unit_code_taken", title: "A ward or unit with this code already exists" }, 409);
    expect(setupRefusalText(taken)).toMatch(/A ward or unit with this code already exists\. Codes are unique/);
    const stale = new ApiError({ code: "conflict", title: "This record was changed by someone else; reload and try again" }, 409);
    expect(setupRefusalText(stale)).toMatch(/Another change was approved after this was written/);
    const rule = (code) => new ApiError({ code: "rule_violated", title: "This change breaks a rule", errors: [{ field: "change", code, message: "m" }] }, 422);
    expect(setupRefusalText(rule("WARD_HAS_ACTIVE_BEDS"))).toBe("Deactivate every bed of the ward first.");
    expect(setupRefusalText(rule("no_change"))).toMatch(/Nothing would change/);
    expect(setupRefusalText(rule("something_new"))).toBe("m");
  });

  it("M8: a class with no deposit rule offers no Change deposit rule button", async () => {
    mockApi({ "GET /auth/me": me(EXEC), [`GET ${MONEY}`]: { body: money({ classes: [{ id: uuid("c3"), code: "SUITE", name: "Suite", version: 1, service: svc, rule: null }] }) } });
    renderApp({ path: "/inpatient/room-classes" });
    await screen.findByRole("table", { name: "Room classes" });
    expect(screen.queryByRole("button", { name: "Change the deposit rule of Suite" })).toBeNull();
    expect(screen.getByRole("button", { name: "Change the name and room service of Suite" })).toBeTruthy();
  });

  it("M9: a deposit-rule proposal is keyed by the class id, so the class shows as waiting", async () => {
    mockApi({ "GET /auth/me": me(EXEC), [`GET ${MONEY}`]: { body: money({ pending: [pendingRow({ op: "DEPOSIT_RULE", objectId: uuid("c1"), subject: { label: "General", code: "GENERAL" } })] }) } });
    renderApp({ path: "/inpatient/room-classes" });
    const table = await screen.findByRole("table", { name: "Room classes" });
    expect(within(table).getAllByText("Waiting for approval")).toHaveLength(1);
  });
});
