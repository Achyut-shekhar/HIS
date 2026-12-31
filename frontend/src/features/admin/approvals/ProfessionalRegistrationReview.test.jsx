// @vitest-environment jsdom
// Verifying a professional registration on /approvals/:id (spec
// phase-0-professional-registration.md, sections 3 and 6):
// - the Review shows the staff member, the registration, the line to check it
//   against the council's register, and a warning when the same number is
//   recorded for other staff
// - Approving asks for the password again (reauth_required), then sends the
//   decision exactly once more
// - blockedBy and every refusal are said in plain words, never as a code
// - the registered person and the one who entered it are offered no approval
// - the inbox and My requests know the kind
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { HR_EXECUTIVE, meHrManager, uuid } from "../test-fixtures.js";

const APPROVAL_ID = uuid("a71");
const STAFF_ID = uuid("5a1");
const HASH = "ef".repeat(32);
const REAUTH = json(403, { code: "reauth_required", title: "Confirm it is you" });
const OK = new Response(null, { status: 204 });

function approvalRequest(detailOverrides = {}, requestOverrides = {}) {
  return {
    id: APPROVAL_ID,
    kind: "hr.professional_registration",
    title: "Professional registration",
    summary: "Medical (doctor) registration for ZQ-0101",
    status: "PENDING",
    requestedAt: "2026-12-14T04:30:00.000Z",
    requestedBy: { id: uuid("e5"), displayName: "Zqhr Executive" },
    decidedAt: null,
    decidedBy: null,
    decisionNote: null,
    mine: false,
    canDecide: true,
    blockedBy: null,
    payloadHash: HASH,
    detail: {
      staff: {
        id: STAFF_ID,
        employeeNo: "ZQ-0101",
        fullName: "Zqmeena Zqpatel",
        designation: { code: "MEDICAL_OFFICER", name: "Medical officer" },
        department: { code: "MEDICINE", name: "Medicine" },
        status: "ACTIVE",
      },
      registration: {
        profession: "MEDICAL",
        registeredName: "Zqmeena Zqpatel",
        council: "Zqstate Medical Council",
        registrationNo: "ZQMC/2019/04417",
        registeredOn: "2019-06-03",
        validUntil: "2099-06-02",
      },
      sameNumberElsewhere: [],
      ...detailOverrides,
    },
    ...requestOverrides,
  };
}

const decidedAs = (status, overrides = {}) =>
  approvalRequest({}, { status, canDecide: false, decidedAt: "2026-12-14T05:00:00.000Z", decidedBy: { id: uuid("e6"), displayName: "Zqhr Manager" }, ...overrides });

async function openRequest(req = approvalRequest(), { meReply = meHrManager(), routes = {} } = {}) {
  const api = mockApi({
    "GET /auth/me": meReply,
    "GET /approvals/inbox": { body: { data: [], total: 0 } },
    "GET /approvals/mine?status=PENDING": { body: { data: [], nextCursor: null } },
    [`GET /approvals/${APPROVAL_ID}`]: { body: { request: req } },
    ...routes,
  });
  const app = renderApp({ path: `/approvals/${APPROVAL_ID}` });
  await screen.findByText(/entered an? .+ registration for Zqmeena Zqpatel/); // the kind's Review has loaded
  return { api, ...app };
}

const field = (label) => screen.getByText(label, { selector: "p" }).nextElementSibling.textContent;

describe("ProfessionalRegistrationReview", () => {
  it("shows the staff member, the registration and the check to make, in plain words", async () => {
    await openRequest();
    expect(screen.getByRole("heading", { level: 2, name: "Professional registration" })).toBeTruthy();
    expect(screen.getByText("Zqhr Executive entered a Medical (doctor) registration for Zqmeena Zqpatel. It counts only once someone else verifies it.")).toBeTruthy();
    expect(field("Employee number")).toBe("ZQ-0101");
    expect(screen.getByRole("link", { name: "Zqmeena Zqpatel" }).getAttribute("href")).toBe(`/admin/staff/${STAFF_ID}`);
    expect(field("Designation")).toBe("Medical officer");
    expect(field("Department")).toBe("Medicine");
    expect(field("Status")).toBe("Active");
    expect(field("Profession")).toBe("Medical (doctor)");
    expect(field("Name on the registration")).toBe("Zqmeena Zqpatel");
    expect(field("Issuing council")).toBe("Zqstate Medical Council");
    expect(field("Registration number")).toBe("ZQMC/2019/04417");
    expect(field("Registration date")).toBe("3 Jun 2019");
    expect(field("Last valid day")).toBe("2 Jun 2099");
    expect(screen.getByText("Before approving, check the number and dates against the council's register or the original certificate.")).toBeTruthy();
    expect(screen.queryByText("The same number is recorded for other staff")).toBeNull();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\b(?:MEDICAL|MEDICAL_OFFICER|ACTIVE)\b/);
  });

  it("dates not recorded say so", async () => {
    await openRequest(approvalRequest({ registration: { profession: "PHARMACY", council: "Zqstate Pharmacy Council", registrationNo: "ZQPC-77", registeredOn: null, validUntil: null } }));
    expect(field("Registration date")).toBe("Not recorded");
    expect(field("Last valid day")).toBe("None recorded");
  });

  it("warns when the same number is recorded for other staff, listing them", async () => {
    const others = [
      { staffId: uuid("5a7"), employeeNo: "ZQ-0207", fullName: "Zqanil Zqkumar", council: "Zqother State Medical Council", status: "VERIFIED" },
      { staffId: uuid("5a8"), employeeNo: "ZQ-0208", fullName: "Zqrita Zqdas", council: "Zqstate Medical Council", status: "REJECTED" },
    ];
    await openRequest(approvalRequest({ sameNumberElsewhere: others }));
    const warning = screen.getByText("The same number is recorded for other staff").closest('[role="note"]');
    expect(warning.textContent).toContain("This Medical (doctor) registration number is also recorded for the staff below.");
    const items = within(warning).getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toEqual(["ZQ-0207 Zqanil Zqkumar, Zqother State Medical Council (verified)", "ZQ-0208 Zqrita Zqdas, Zqstate Medical Council (rejected)"]);
    expect(within(warning).getByRole("link", { name: "Zqanil Zqkumar" }).getAttribute("href")).toBe(`/admin/staff/${uuid("5a7")}`);
  });

  it("approving asks for the password, then sends the decision exactly once more; the staff screens are read again", async () => {
    const { user, api, queryClient } = await openRequest(approvalRequest(), {
      routes: {
        [`GET /approvals/${APPROVAL_ID}`]: [{ body: { request: approvalRequest() } }, { body: { request: decidedAs("APPROVED") } }],
        [`POST /approvals/${APPROVAL_ID}/approve`]: [REAUTH, { body: { request: decidedAs("APPROVED"), result: null } }],
        "POST /auth/reauth": OK,
      },
    });
    queryClient.setQueryData(["admin", "registrations", STAFF_ID], []);
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    const reauth = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await user.type(within(reauth).getByLabelText("Your password"), "a long pass phrase");
    await user.click(within(reauth).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Approved.")).toBeTruthy();
    const sent = api.to("POST", `/approvals/${APPROVAL_ID}/approve`);
    expect(sent).toHaveLength(2);
    expect(sent[1].body).toEqual({ expectedPayloadHash: HASH, note: null });
    // The kind's affected keys: the staff member's registrations (and every admin screen) are read again.
    await waitFor(() => expect(queryClient.getQueryState(["admin", "registrations", STAFF_ID])?.isInvalidated).toBe(true));
  });

  it("a request that can no longer be approved says why, with its badge", async () => {
    await openRequest(approvalRequest({}, { blockedBy: "registration_expired" }));
    expect(screen.getByText("This request can no longer be approved")).toBeTruthy();
    expect(screen.getByText(/The last valid day of this registration has passed\. Reject it; HR enters the renewed registration\./)).toBeTruthy();
    expect(screen.getByText("Cannot be approved: registration expired")).toBeTruthy();
    expect(document.body.textContent).not.toContain("registration_expired");
  });

  it("a staff member renamed after it was entered: the name it was entered under, why it is blocked, with its badge", async () => {
    const entered = { ...approvalRequest().detail.registration, registeredName: "Zqmeena Zqshah" };
    await openRequest(approvalRequest({ registration: entered }, { blockedBy: "staff_renamed" }));
    expect(field("Name")).toBe("Zqmeena Zqpatel"); // the staff record's name now
    expect(field("Name on the registration")).toBe("Zqmeena Zqshah");
    expect(screen.getByText("This request can no longer be approved")).toBeTruthy();
    expect(
      screen.getByText("The staff member's name was changed after this registration was entered. Reject it; HR enters it again under the current name.", { exact: false }),
    ).toBeTruthy();
    expect(screen.getByText("Cannot be approved: staff member renamed")).toBeTruthy();
    expect(document.body.textContent).not.toContain("staff_renamed");
  });

  it("a registration without a recorded name shows a dash", async () => {
    const { registeredName: _, ...noName } = approvalRequest().detail.registration;
    await openRequest(approvalRequest({ registration: noName }));
    expect(field("Name on the registration")).toBe("-");
  });

  it("a staff member who has left: why, with its badge", async () => {
    await openRequest(approvalRequest({ staff: { ...approvalRequest().detail.staff, status: "EXITED" } }, { blockedBy: "staff_exited" }));
    expect(screen.getByText(/This staff member has left the hospital\./)).toBeTruthy();
    expect(screen.getByText("Cannot be approved: staff member left")).toBeTruthy();
    expect(field("Status")).toBe("Left the hospital");
  });

  it("the registered person sees why they have no decision to take", async () => {
    await openRequest(approvalRequest({}, { canDecide: false }), { meReply: meHrManager({ staffId: STAFF_ID }) });
    expect(screen.getByText("This registration is your own, so you cannot approve or reject it. Another person who may verify registrations (an HR manager) decides it.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve|Reject/ })).toBeNull();
  });

  it("the HR executive who entered it is offered only Withdraw, never Approve", async () => {
    await openRequest(approvalRequest({}, { mine: true, canDecide: false }), { meReply: me(HR_EXECUTIVE) });
    expect(screen.getByRole("button", { name: "Withdraw request" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it.each([
    ["the registered person (403 self_change_forbidden)", json(403, { code: "self_change_forbidden", title: "Forbidden" }), "You cannot approve or reject a request about your own registration.", false],
    [
      "a last valid day that has passed (409 registration_expired)",
      json(409, { code: "registration_expired", title: "Expired", validUntil: "2026-12-01", today: "2026-12-15" }),
      "The last valid day of this registration (1 Dec 2026) has passed, so it cannot be verified. Reject it; HR enters the renewed registration.",
      true,
    ],
    [
      "a staff member who has left (409 conflict)",
      json(409, { code: "conflict", title: "Conflict", reason: "staff_exited" }),
      "This staff member has left the hospital, so the registration cannot be verified. Reject it with a note.",
      true,
    ],
    [
      "a staff member renamed after it was entered (409 conflict staff_renamed)",
      json(409, { code: "conflict", title: "Conflict", reason: "staff_renamed" }),
      "The staff member's name was changed after this registration was entered, so it cannot be verified. Reject it; HR enters it again under the current name.",
      true,
    ],
  ])("a refused approval, %s, is said in plain words", async (_, reply, words, offersReject) => {
    const { user, api } = await openRequest(approvalRequest(), { routes: { [`POST /approvals/${APPROVAL_ID}/approve`]: reply } });
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(words)).toBeTruthy();
    expect(within(alert).queryByRole("button", { name: "Reject with a note" }) !== null).toBe(offersReject);
    expect(alert.textContent).not.toMatch(/self_change_forbidden|registration_expired|staff_renamed|staff_exited|Forbidden|Conflict/);
    expect(api.to("POST", `/approvals/${APPROVAL_ID}/approve`)).toHaveLength(1);
  });
});

describe("the approvals lists know the kind", () => {
  it("an HR manager's inbox lists a registration to verify, with its blocked badge", async () => {
    mockApi({
      "GET /auth/me": meHrManager(),
      "GET /approvals/inbox": {
        body: {
          data: [{ ...approvalRequest(), detail: undefined, payloadHash: undefined, blockedBy: "staff_exited" }],
          total: 1,
        },
      },
      "GET /approvals/mine?status=PENDING": { body: { data: [], nextCursor: null } },
    });
    renderApp({ path: "/approvals" });
    expect(await screen.findByText("1 waiting, oldest first.")).toBeTruthy();
    const row = within(screen.getByRole("table")).getAllByRole("row")[1];
    expect(within(row).getByRole("link", { name: "Professional registration" }).getAttribute("href")).toBe(`/approvals/${APPROVAL_ID}`);
    expect(within(row).getByText("Medical (doctor) registration for ZQ-0101")).toBeTruthy();
    expect(within(row).getByText("Cannot be approved: staff member left")).toBeTruthy();
    expect(within(row).queryByText("Unknown kind")).toBeNull();
  });
});
