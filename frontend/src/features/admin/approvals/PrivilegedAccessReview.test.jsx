// @vitest-environment jsdom
// Privileged access requests on /approvals/:id (spec section 10):
// - PrivilegedAccessReview shows who asked, what action, and for whom in plain words
// - Approving RESET_PASSWORD asks for re-auth when 403 reauth_required, then
//   opens OneTimePasswordDialog once and removes the OTP from memory on Done
// - The one-time password is never in the query cache, storage or the URL,
//   even while shown; other results are dropped at once
// - The login a request is about cannot decide it: the screen says why, and
//   a 403 self_change_forbidden is said in plain words
// - Cancelling the password check leaves the request undecided
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { json, ME_ID, mockApi, renderApp } from "../../../test/render.jsx";
import { meItAdmin, uuid } from "../test-fixtures.js";

const APPROVAL_ID = uuid("a10");
const TARGET_ID = uuid("1a1");
const HASH = "cd".repeat(32);
const OTP = "P9xK4mN2vQ7wE5rT8yU1";
const REAUTH = json(403, { code: "reauth_required", title: "Confirm it is you" });
const OK = new Response(null, { status: 204 });

function approvalRequest(detailOverrides = {}, requestOverrides = {}) {
  return {
    id: APPROVAL_ID,
    kind: "platform.privileged_access",
    title: "Privileged access",
    summary: "Reset password of zqmeena.zqpatel",
    status: "PENDING",
    requestedAt: "2026-12-14T04:30:00.000Z",
    requestedBy: { id: uuid("e1"), displayName: "Zqit One" },
    decidedAt: null,
    decidedBy: null,
    decisionNote: null,
    mine: false,
    canDecide: true,
    blockedBy: null,
    payloadHash: HASH,
    detail: {
      action: "RESET_PASSWORD",
      target: {
        id: TARGET_ID,
        username: "zqmeena.zqpatel",
        displayName: "Zqmeena Zqpatel",
        status: "ACTIVE",
        staff: {
          id: uuid("5a1"),
          employeeNo: "ZQ-0101",
          fullName: "Zqmeena Zqpatel",
          status: "ACTIVE",
          designation: { id: uuid("de1"), code: "IT_ADMIN", name: "IT Administrator" },
          department: { id: uuid("dd1"), code: "IT", name: "Information Technology" },
        },
      },
      role: null,
      unit: null,
      expiresAt: null,
      requestedBy: { id: uuid("e1"), username: "zqit1", displayName: "Zqit One" },
      blockedBy: null,
      ...detailOverrides,
    },
    ...requestOverrides,
  };
}

/** The one-time password is nowhere this app keeps data (the mutation cache too, when `mutationsToo`). */
function expectNoOtp(queryClient, router, { mutationsToo = true } = {}) {
  const places = [
    JSON.stringify(queryClient.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data])),
    JSON.stringify([router.state.location, window.location.href, window.history.state]),
  ];
  if (mutationsToo) places.push(JSON.stringify(queryClient.getMutationCache().getAll().map((m) => [m.state.data, m.state.variables])));
  for (const store of [window.localStorage, window.sessionStorage]) {
    for (let i = 0; i < store.length; i++) places.push(store.key(i), store.getItem(store.key(i)));
  }
  expect(places.join("\n")).not.toContain(OTP);
}

describe("PrivilegedAccessReview and ApprovalPage", () => {
  it("shows GRANT_ROLE details in plain words, including blocked state", async () => {
    const req = approvalRequest(
      {
        action: "GRANT_ROLE",
        role: { id: uuid("c03"), code: "it_admin", name: "IT administrator", requiresTwoFactor: true, clinical: false },
        unit: { id: uuid("f01"), code: "WARD3", name: "Zqward three" },
        expiresAt: "2027-03-31T18:30:00.000Z",
        blockedBy: "target_disabled",
      },
      { blockedBy: "target_disabled" },
    );
    mockApi({
      "GET /auth/me": meItAdmin(),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${APPROVAL_ID}`]: { body: { request: req } },
    });
    renderApp({ path: `/approvals/${APPROVAL_ID}` });
    expect(await screen.findByText(/Zqit One asks to give IT administrator in Zqward three to Zqmeena Zqpatel \(zqmeena\.zqpatel\)\./)).toBeTruthy();
    expect(screen.getByText("This request can no longer be approved")).toBeTruthy();
    expect(screen.getByText(/This login is disabled\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Zqmeena Zqpatel (zqmeena.zqpatel)" }).getAttribute("href")).toBe(`/admin/logins/${TARGET_ID}`);
    expect(screen.getByText("Needs two-step login")).toBeTruthy();
  });

  it("approving RESET_PASSWORD handles re-auth, shows the one-time password once, and clears it on Done", async () => {
    const req = approvalRequest();
    const decided = approvalRequest({}, { status: "APPROVED", canDecide: false, decidedAt: "2026-12-14T05:00:00.000Z", decidedBy: { id: uuid("e2"), displayName: "Zqit Two" } });
    const api = mockApi({
      "GET /auth/me": meItAdmin(),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${APPROVAL_ID}`]: [{ body: { request: req } }, { body: { request: decided } }],
      [`POST /approvals/${APPROVAL_ID}/approve`]: [REAUTH, { body: { request: decided, result: { oneTimePassword: OTP } } }],
      "POST /auth/reauth": OK,
    });

    const { user, queryClient, router } = renderApp({ path: `/approvals/${APPROVAL_ID}` });
    expect(await screen.findByText(/Zqit One asks to reset the password of Zqmeena Zqpatel \(zqmeena\.zqpatel\)\./)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));

    const reauthDialog = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await user.type(within(reauthDialog).getByLabelText("Your password"), "a long pass phrase");
    await user.type(within(reauthDialog).getByLabelText("6-digit code"), "123456");
    await user.click(within(reauthDialog).getByRole("button", { name: "Confirm" }));

    const otpDialog = await screen.findByRole("dialog", { name: "One-time password" });
    expect(within(otpDialog).getByLabelText("One-time password").textContent).toBe(OTP);
    expect(within(otpDialog).getByText("zqmeena.zqpatel")).toBeTruthy();
    // While it is shown: only in the decision's result, never a query (the request is read again meanwhile), storage or the URL.
    await waitFor(() => expect(api.to("GET", `/approvals/${APPROVAL_ID}`)).toHaveLength(2));
    expectNoOtp(queryClient, router, { mutationsToo: false });
    await user.click(within(otpDialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "One-time password" })).toBeNull());

    expect(screen.getByText("Approved.")).toBeTruthy();
    expect(api.to("POST", `/approvals/${APPROVAL_ID}/approve`)).toHaveLength(2);
    expect(api.to("POST", `/approvals/${APPROVAL_ID}/approve`)[1].body).toEqual({ expectedPayloadHash: HASH, note: null });
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]));
    expectNoOtp(queryClient, router);
    expect(screen.queryByText(OTP)).toBeNull();
  });

  it("approving a grant shows no password dialog and keeps no result", async () => {
    const grant = { action: "GRANT_ROLE", role: { id: uuid("c04"), code: "billing_head", name: "Billing head", requiresTwoFactor: false, clinical: false }, unit: null };
    const decided = approvalRequest(grant, { status: "APPROVED", canDecide: false, decidedAt: "2026-12-14T05:00:00.000Z", decidedBy: { id: uuid("e2"), displayName: "Zqit Two" } });
    mockApi({
      "GET /auth/me": meItAdmin(),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${APPROVAL_ID}`]: [{ body: { request: approvalRequest(grant) } }, { body: { request: decided } }],
      [`POST /approvals/${APPROVAL_ID}/approve`]: { body: { request: decided, result: { grantId: uuid("9a9") } } },
    });
    const { user, queryClient } = renderApp({ path: `/approvals/${APPROVAL_ID}` });
    expect(await screen.findByText("Zqit One asks to give Billing head to Zqmeena Zqpatel (zqmeena.zqpatel).")).toBeTruthy();
    expect(screen.getByText("Whole hospital")).toBeTruthy();
    expect(screen.getByText("No end")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    expect(await screen.findByText("Approved.")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "One-time password" })).toBeNull();
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]));
  });

  it("approving a clinical role for someone with no current registration, refused with registration_required, is said in plain words", async () => {
    const grant = { action: "GRANT_ROLE", role: { id: uuid("c02"), code: "doctor", name: "Doctor", requiresTwoFactor: false, clinical: true, requiredProfession: "MEDICAL" }, unit: null };
    const api = mockApi({
      "GET /auth/me": meItAdmin(),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${APPROVAL_ID}`]: { body: { request: approvalRequest(grant) } },
      [`POST /approvals/${APPROVAL_ID}/approve`]: json(409, { code: "registration_required", title: "Registration required", profession: "MEDICAL" }),
    });
    const { user } = renderApp({ path: `/approvals/${APPROVAL_ID}` });
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    const alert = await screen.findByRole("alert");
    expect(
      within(alert).getByText(
        "This role needs a verified Medical (doctor) registration, and the person has no current one. Reject this request. HR enters the registration on the staff record and a second person verifies it.",
      ),
    ).toBeTruthy();
    expect(within(alert).getByRole("button", { name: "Reject with a note" })).toBeTruthy();
    expect(alert.textContent).not.toContain("registration_required");
    expect(api.to("POST", `/approvals/${APPROVAL_ID}/approve`)).toHaveLength(1);
  });

  it("the login a request is about sees why it has no decision to take", async () => {
    const aboutMe = approvalRequest({ target: { id: ME_ID, username: "clerk", displayName: "Test Clerk", status: "ACTIVE", staff: null } }, { canDecide: false });
    mockApi({
      "GET /auth/me": meItAdmin(),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${APPROVAL_ID}`]: { body: { request: aboutMe } },
    });
    renderApp({ path: `/approvals/${APPROVAL_ID}` });
    expect(await screen.findByText(/This request is about your own login, so you cannot approve or reject it\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve|Reject/ })).toBeNull();
  });

  it("approving a request about your own login, refused with self_change_forbidden, is said in plain words", async () => {
    const api = mockApi({
      "GET /auth/me": meItAdmin(),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${APPROVAL_ID}`]: { body: { request: approvalRequest() } },
      [`POST /approvals/${APPROVAL_ID}/approve`]: json(403, { code: "self_change_forbidden", title: "Forbidden" }),
    });
    const { user } = renderApp({ path: `/approvals/${APPROVAL_ID}` });
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("You cannot approve or reject a request about your own login.")).toBeTruthy();
    expect(within(alert).queryByText("Forbidden")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(screen.queryByRole("dialog", { name: "One-time password" })).toBeNull();
    expect(api.to("POST", `/approvals/${APPROVAL_ID}/approve`)).toHaveLength(1);
  });

  it("cancelling the password check leaves the request undecided, sent once, with no password shown", async () => {
    const api = mockApi({
      "GET /auth/me": meItAdmin(),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${APPROVAL_ID}`]: { body: { request: approvalRequest() } },
      [`POST /approvals/${APPROVAL_ID}/approve`]: [REAUTH, { body: { request: approvalRequest(), result: { oneTimePassword: OTP } } }],
    });
    const { user } = renderApp({ path: `/approvals/${APPROVAL_ID}` });
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await user.type(within(dialog).getByLabelText("Your password"), "typed then cancelled");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Not done: your password was not confirmed.")).toBeTruthy();
    expect(api.to("POST", `/approvals/${APPROVAL_ID}/approve`)).toHaveLength(1);
    expect(api.to("POST", "/auth/reauth")).toHaveLength(0);
    expect(screen.queryByText("Approved.")).toBeNull();
    expect(screen.queryByText(OTP)).toBeNull();
  });
});
