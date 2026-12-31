// @vitest-environment jsdom
// The logins screens, typed into with user-event: the list, and one login's
// page: its actions behind confirm dialogs (and hidden on your own login),
// the one-time password of a reset shown once and kept nowhere, the
// re-authentication dialog (a refused action is sent exactly once more,
// with the same Idempotency-Key; cancel leaves it undone), granting a role
// (suggested roles first; a clinical role only with a current verified
// professional registration), removing one, a clinical grant not in effect
// without one, ending a session, and the recent activity in plain words.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { json, ME_ID, mockApi, renderApp } from "../../../test/render.jsx";
import { adminReads, login, meHrManager, meItAdmin, page, ROLES, UNITS, UUID_V4, uuid } from "../test-fixtures.js";

const OTP = "Zq4hT8vN2bQ6wE9rY3uK";

/** The one-time password is nowhere this app keeps data (as in staff.test.jsx; the mutation cache too, when `mutationsToo`). */
function expectNoOtp(queryClient, router, { mutationsToo = true } = {}) {
  const places = [
    JSON.stringify(queryClient.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data])),
    JSON.stringify([router.state.location, window.location.href, window.history.state]),
  ];
  for (const store of [window.localStorage, window.sessionStorage]) for (let i = 0; i < store.length; i++) places.push(store.key(i), store.getItem(store.key(i)));
  if (mutationsToo) places.push(JSON.stringify(queryClient.getMutationCache().getAll().map((m) => [m.state.data, m.state.variables])));
  expect(places.join("\n")).not.toContain(OTP);
}
const REAUTH = json(403, { code: "reauth_required", title: "Confirm it is you to continue" });
const OK = new Response(null, { status: 204 });
const ID = uuid("1a1");

async function openLogin(detail = login(), routes = {}, meReply = meItAdmin()) {
  const api = mockApi({ ...adminReads({ loginDetail: detail }), "GET /auth/me": meReply, ...routes });
  const app = renderApp({ path: `/admin/logins/${detail.id}` });
  await screen.findByRole("heading", { level: 2, name: detail.username });
  return { api, ...app };
}

/** Confirms the password (and the code: the IT admin has two-step login) in the re-authentication dialog. */
async function confirmIdentity(user, code = "123456") {
  const dialog = await screen.findByRole("dialog", { name: "Confirm it is you" });
  await user.type(within(dialog).getByLabelText("Your password"), "a long pass phrase");
  await user.type(within(dialog).getByLabelText("6-digit code"), code);
  await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
  return dialog;
}

const actionButtons = () => {
  const group = screen.queryByRole("group", { name: "Login actions" });
  return group ? within(group).getAllByRole("button").map((b) => b.textContent) : [];
};

describe("the logins list", () => {
  it("shows each login's roles, two-step login, last login and status; searches as you type", async () => {
    const rows = [
      login(),
      login({ id: uuid("1a3"), username: "zqasha.zqrao", roles: [{ code: "doctor", name: "Doctor", unit: { code: "WARD3", name: "Ward 3" } }, { code: "nurse", name: "Nurse", unit: null }] }),
      login({ id: uuid("1a2"), username: "zqravi.zqrao", status: "ACTIVE", lockedOut: true, roles: [], mfa: { enrolled: false, required: true }, lastLoginAt: null }),
    ];
    const api = mockApi({ ...adminReads(), "GET /auth/me": meItAdmin(), "GET /admin/users": page(rows), "GET /admin/users?q=zqravi&status=LOCKED": page([rows[2]]) });
    const { user } = renderApp({ path: "/admin/logins" });
    const table = await screen.findByRole("table", { name: "Logins" });
    const body = within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell").map((c) => c.textContent));
    expect(body).toEqual([
      ["zqmeena.zqpatel", "Zqmeena Zqpatel", "Medical officer", "Doctor", "Off", "14 Dec 2026, 10:00", "Active"],
      ["zqasha.zqrao", "Zqmeena Zqpatel", "Medical officer", "Doctor (Ward 3), Nurse", "Off", "14 Dec 2026, 10:00", "Active"],
      ["zqravi.zqrao", "Zqmeena Zqpatel", "Medical officer", "None", "Needed, not set up", "Never", "Locked"],
    ]);
    await user.type(screen.getByLabelText("Search logins"), "zqravi");
    await user.selectOptions(screen.getByLabelText("Status"), "Locked");
    await waitFor(() => expect(api.to("GET", "/admin/users?q=zqravi&status=LOCKED")).toHaveLength(1));
  });

  it("a clinical role without a current registration (notInEffect) shows as not in effect; the others as they are", async () => {
    const rows = [
      login({
        roles: [
          { code: "cashier", name: "Cashier", unit: null, notInEffect: null },
          { code: "doctor", name: "Doctor", unit: { code: "WARD3", name: "Ward 3" }, notInEffect: "registration" },
          { code: "pharmacist", name: "Pharmacist", unit: null, notInEffect: "registration" },
        ],
      }),
      login({ id: uuid("1a3"), username: "zqasha.zqrao", roles: [{ code: "doctor", name: "Doctor", unit: null, notInEffect: null }] }),
    ];
    mockApi({ ...adminReads(), "GET /auth/me": meItAdmin(), "GET /admin/users": page(rows) });
    renderApp({ path: "/admin/logins" });
    const table = await screen.findByRole("table", { name: "Logins" });
    const roles = within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[3].textContent);
    expect(roles).toEqual(["Cashier, Doctor (Ward 3) (not in effect), Pharmacist (not in effect)", "Doctor"]);
    expect(table.textContent).not.toContain("registration");
  });
});

describe("one login's page", () => {
  it("shows status, roles, sessions and the recent activity in plain words", async () => {
    await openLogin();
    expect(actionButtons()).toEqual(["Reset password", "Disable", "End all sessions"]);
    const roles = screen.getByRole("table", { name: "Roles" });
    expect(within(roles).getByText("Doctor")).toBeTruthy();
    expect(within(roles).getByText("Whole hospital")).toBeTruthy();
    expect(within(roles).getByText(/by Zqit Admin/)).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Sessions" })).getByText("10.0.0.7")).toBeTruthy();
    const activity = screen.getByRole("table", { name: "Recent activity" });
    expect(within(activity).getByText("Logged in")).toBeTruthy();
    expect(within(activity).getByText("Other security event")).toBeTruthy(); // a kind without words is never shown raw
    expect(document.body.textContent).not.toContain("some_future_kind");
    expect(screen.getByRole("link", { name: "Zqmeena Zqpatel" }).getAttribute("href")).toBe(`/admin/staff/${uuid("5a1")}`);
  });

  it.each([
    ["locked", { status: "LOCKED" }, ["Reset password", "Unlock", "Disable", "End all sessions"]],
    ["locked out by failed attempts", { lockedOut: true, activeSessions: 0, sessions: [] }, ["Reset password", "Unlock", "Disable"]],
    ["disabled", { status: "DISABLED", activeSessions: 0, sessions: [] }, ["Enable"]],
    ["with two-step login", { mfa: { enrolled: true, required: true } }, ["Reset password", "Disable", "End all sessions", "Reset two-step login"]],
  ])("a login %s offers the actions that fit", async (_, overrides, buttons) => {
    await openLogin(login(overrides));
    expect(actionButtons()).toEqual(buttons);
  });

  it("your own login: every action is hidden, and it says why", async () => {
    const own = login({ id: ME_ID, username: "clerk", mfa: { enrolled: true, required: true } });
    await openLogin(own);
    expect(screen.getByRole("table", { name: "Roles" })).toBeTruthy(); // the page is drawn: roles and sessions to act on
    expect(actionButtons()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Grant role" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "End" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset password" })).toBeNull();
    expect(screen.queryByText(/This is your own login/)).not.toBeNull();
  });

  it("an HR manager (read only) sees the login and no action", async () => {
    await openLogin(login(), {}, meHrManager());
    expect(actionButtons()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Grant role" })).toBeNull();
    expect(screen.queryByText(/This is your own login/)).toBeNull();
  });

  it("Reset password: confirm, then the one-time password once; it is kept nowhere and gone after Done", async () => {
    const { user, router, queryClient, api } = await openLogin(login(), { [`POST /admin/users/${ID}/reset-password`]: { body: { oneTimePassword: OTP } } });
    await user.click(screen.getByRole("button", { name: "Reset password" }));
    const confirm = await screen.findByRole("dialog", { name: "Reset the password?" });
    expect(api.to("POST", `/admin/users/${ID}/reset-password`)).toHaveLength(0); // nothing until confirmed
    await user.click(within(confirm).getByRole("button", { name: "Reset password" }));
    const shown = await screen.findByRole("dialog", { name: "One-time password" });
    expect(within(shown).getByLabelText("One-time password").textContent).toBe(OTP);
    expectNoOtp(queryClient, router, { mutationsToo: false }); // while it is shown: only in the mutation's result
    await user.click(within(shown).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "One-time password" })).toBeNull());
    expect(screen.getByText("Password reset.")).toBeTruthy();
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]));
    expectNoOtp(queryClient, router);
    expect(screen.queryByText(OTP)).toBeNull();
  });

  it("Disable needs a reason, sent as its code", async () => {
    const { user, api } = await openLogin(login(), { [`POST /admin/users/${ID}/disable`]: OK });
    await user.click(screen.getByRole("button", { name: "Disable" }));
    const confirm = await screen.findByRole("dialog", { name: "Disable this login?" });
    await user.click(within(confirm).getByRole("button", { name: "Disable login" }));
    expect(await within(confirm).findByText("Choose why this login is disabled")).toBeTruthy();
    expect(api.to("POST", `/admin/users/${ID}/disable`)).toHaveLength(0);
    await user.selectOptions(within(confirm).getByLabelText(/Why/), "On long leave");
    await user.click(within(confirm).getByRole("button", { name: "Disable login" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Disable this login?" })).toBeNull());
    expect(api.to("POST", `/admin/users/${ID}/disable`).map((c) => c.body)).toEqual([{ reason: "LONG_LEAVE" }]);
    expect(screen.getByText("Login disabled.")).toBeTruthy();
  });

  it("a refusal (the last IT administrator) is said in the dialog, in plain words", async () => {
    const { user } = await openLogin(login(), { [`POST /admin/users/${ID}/end-sessions`]: json(409, { code: "last_admin", title: "x" }) });
    await user.click(screen.getByRole("button", { name: "End all sessions" }));
    const confirm = await screen.findByRole("dialog", { name: "End all sessions?" });
    await user.click(within(confirm).getByRole("button", { name: "End all sessions" }));
    expect((await within(confirm).findByRole("alert")).textContent).toMatch(/last active IT administrator/);
  });

  it("ends one session", async () => {
    const { user, api } = await openLogin(login(), { [`POST /admin/users/${ID}/sessions/${uuid("5e5")}/end`]: OK });
    await user.click(within(screen.getByRole("table", { name: "Sessions" })).getByRole("button", { name: "End" }));
    const confirm = await screen.findByRole("dialog", { name: "End this session?" });
    await user.click(within(confirm).getByRole("button", { name: "End session" }));
    await waitFor(() => expect(api.to("POST", `/admin/users/${ID}/sessions/${uuid("5e5")}/end`)).toHaveLength(1));
  });
});

describe("re-authentication for sensitive actions", () => {
  it("Unlock refused with reauth_required: the dialog asks, then the action is sent exactly once more", async () => {
    const { user, api } = await openLogin(login({ status: "LOCKED" }), {
      [`POST /admin/users/${ID}/unlock`]: [REAUTH, OK],
      "POST /auth/reauth": OK,
    });
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    await user.click(within(await screen.findByRole("dialog", { name: "Unlock this login?" })).getByRole("button", { name: "Unlock" }));
    await confirmIdentity(user);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Unlock this login?" })).toBeNull());
    expect(screen.getByText("Login unlocked.")).toBeTruthy();
    expect(api.to("POST", `/admin/users/${ID}/unlock`)).toHaveLength(2);
    expect(api.to("POST", "/auth/reauth").map((c) => c.body)).toEqual([{ password: "a long pass phrase", code: "123456" }]);
  });

  it("a second reauth_required is the answer: no third send, no second dialog", async () => {
    const { user, api } = await openLogin(login({ status: "LOCKED" }), {
      [`POST /admin/users/${ID}/unlock`]: REAUTH,
      "POST /auth/reauth": OK,
    });
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    const confirm = await screen.findByRole("dialog", { name: "Unlock this login?" });
    await user.click(within(confirm).getByRole("button", { name: "Unlock" }));
    await confirmIdentity(user);
    expect((await within(confirm).findByRole("alert")).textContent).toBe("Not done: your password was not confirmed.");
    expect(screen.queryByRole("dialog", { name: "Confirm it is you" })).toBeNull();
    expect(api.to("POST", `/admin/users/${ID}/unlock`)).toHaveLength(2);
    expect(api.to("POST", "/auth/reauth")).toHaveLength(1);
  });

  it("Cancel leaves the action not done, and nothing is sent again", async () => {
    const { user, api } = await openLogin(login(), { [`POST /admin/users/${ID}/reset-password`]: [REAUTH, { body: { oneTimePassword: OTP } }] });
    await user.click(screen.getByRole("button", { name: "Reset password" }));
    const confirm = await screen.findByRole("dialog", { name: "Reset the password?" });
    await user.click(within(confirm).getByRole("button", { name: "Reset password" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await user.type(within(dialog).getByLabelText("Your password"), "typed then cancelled");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect((await within(confirm).findByRole("alert")).textContent).toBe("Not done: your password was not confirmed.");
    expect(api.to("POST", `/admin/users/${ID}/reset-password`)).toHaveLength(1);
    expect(api.to("POST", "/auth/reauth")).toHaveLength(0);
    expect(screen.queryByRole("dialog", { name: "One-time password" })).toBeNull();
  });

  it("a wrong password keeps the user logged in, in the dialog, with the error; the code box is asked for", async () => {
    const { user, router } = await openLogin(login({ status: "LOCKED" }), {
      [`POST /admin/users/${ID}/unlock`]: [REAUTH, OK],
      "POST /auth/reauth": [json(401, { code: "invalid_credentials", title: "Wrong password" }), OK],
    });
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    await user.click(within(await screen.findByRole("dialog", { name: "Unlock this login?" })).getByRole("button", { name: "Unlock" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await user.type(within(dialog).getByLabelText("Your password"), "a long pass phrase");
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
    expect(await within(dialog).findByText("Enter the 6-digit code from your authenticator app")).toBeTruthy(); // checked before sending
    await user.type(within(dialog).getByLabelText("6-digit code"), "123456");
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Wrong password");
    expect(router.state.location.pathname).toBe(`/admin/logins/${ID}`);
    expect(screen.getByRole("button", { name: "Test Clerk" })).toBeTruthy(); // still logged in
    await confirmIdentity(user);
    await waitFor(() => expect(screen.getByText("Login unlocked.")).toBeTruthy());
  });
});

describe("granting and removing roles", () => {
  it("suggested roles first, a clinical role with its verified registration, a unit and a last day; a refused grant is sent once more with the same key", async () => {
    const { user, api } = await openLogin(login(), { [`POST /admin/users/${ID}/grants`]: [REAUTH, { status: 201, body: {} }], "POST /auth/reauth": OK });
    await user.click(screen.getByRole("button", { name: "Grant role" }));
    const dialog = await screen.findByRole("dialog", { name: "Grant a role to zqmeena.zqpatel" });
    const select = within(dialog).getByLabelText(/^Role/);
    await waitFor(() => expect(within(select).getAllByRole("group").map((g) => g.getAttribute("label"))).toEqual(["Suggested for Medical officer", "Other roles"]));
    const [suggested, others] = within(select).getAllByRole("group");
    expect(within(suggested).getAllByRole("option").map((o) => o.textContent)).toEqual(["Doctor"]);
    expect(within(others).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Billing head (needs approval by another IT admin)",
      "Cashier",
      "IT administrator (needs approval by another IT admin)",
      "Pharmacist (needs a verified Pharmacy registration)",
    ]);

    await user.selectOptions(select, "Doctor");
    expect(within(dialog).getByText("Verified Medical (doctor) registration, valid until 31 Dec 2099")).toBeTruthy();
    expect(within(dialog).queryByText(/not checked yet/)).toBeNull(); // the old note is gone
    expect(within(dialog).getByRole("button", { name: "Grant role" }).disabled).toBe(false);
    await user.click(within(dialog).getByRole("radio", { name: "One unit" }));
    await user.click(within(dialog).getByRole("button", { name: "Grant role" }));
    expect(await within(dialog).findByText("Choose the unit", { selector: ".mantine-InputWrapper-error" })).toBeTruthy();
    await user.selectOptions(within(dialog).getByLabelText(/^Unit/), "Zqward three");
    await user.type(within(dialog).getByLabelText(/Last day/), "2025-01-01");
    await user.click(within(dialog).getByRole("button", { name: "Grant role" }));
    expect(await within(dialog).findByText("The last day cannot be in the past")).toBeTruthy();
    await user.clear(within(dialog).getByLabelText(/Last day/));
    await user.type(within(dialog).getByLabelText(/Last day/), "2099-03-31");
    expect(api.to("POST", `/admin/users/${ID}/grants`)).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Grant role" }));
    await confirmIdentity(user);

    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Grant a role/ })).toBeNull());
    expect(screen.getByText("Doctor granted.")).toBeTruthy();
    const sent = api.to("POST", `/admin/users/${ID}/grants`);
    expect(sent).toHaveLength(2);
    // The role lasts through the last day: it ends as the next hospital day starts (IST, 18:30 UTC).
    expect(sent.map((c) => c.body)).toEqual([0, 1].map(() => ({ roleId: ROLES[1].id, unitId: UNITS[0].id, expiresAt: "2099-03-31T18:30:00.000Z" })));
    expect(sent[0].headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(sent[1].headers["Idempotency-Key"]).toBe(sent[0].headers["Idempotency-Key"]);
  });

  it("a role that needs two-step login says so; a grant that exists is said in plain words", async () => {
    const { user } = await openLogin(login(), { [`POST /admin/users/${ID}/grants`]: json(409, { code: "grant_exists", title: "x" }) });
    await user.click(screen.getByRole("button", { name: "Grant role" }));
    const dialog = await screen.findByRole("dialog", { name: /Grant a role/ });
    const optionName = "IT administrator (needs approval by another IT admin)";
    await waitFor(() => expect(within(dialog).getAllByRole("option", { name: optionName })).toHaveLength(1));
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), optionName);
    expect(within(dialog).getByText(/This role needs two-step login/)).toBeTruthy();
    expect(within(dialog).getByText("Needs approval by another IT admin")).toBeTruthy();
    expect(within(dialog).queryByText(/^Verified .* registration|^Needs a verified/)).toBeNull(); // not a clinical role
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("This login already has that role there.");
  });

  it("granting a privileged role answers 202 Sent for approval with a link, never granted; 409 conflict links to the waiting request", async () => {
    const reqId = uuid("aa1");
    const optionName = "Billing head (needs approval by another IT admin)";
    const { user } = await openLogin(login(), {
      [`POST /admin/users/${ID}/grants`]: [
        { status: 202, body: { approval: { id: reqId, status: "PENDING" } } },
        json(409, { code: "conflict", title: "Already waiting", approvalId: reqId }),
      ],
    });
    await user.click(screen.getByRole("button", { name: "Grant role" }));
    const dialog = await screen.findByRole("dialog", { name: /Grant a role/ });
    await waitFor(() => expect(within(dialog).getAllByRole("option", { name: optionName })).toHaveLength(1));
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), optionName);
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Grant a role/ })).toBeNull());
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Sent for approval");
    expect(status.textContent).toContain("Billing head for zqmeena.zqpatel needs approval by another IT administrator. Nothing is given until they approve.");
    expect(within(status).getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${reqId}`);
    expect(screen.queryByText(/granted\./)).toBeNull(); // pending, never "done"

    // A second attempt hitting 409 shows the link to the waiting request in the dialog.
    await user.click(screen.getByRole("button", { name: "Grant role" }));
    const dialog2 = await screen.findByRole("dialog", { name: /Grant a role/ });
    await user.selectOptions(within(dialog2).getByLabelText(/^Role/), optionName);
    await user.click(within(dialog2).getByRole("button", { name: "Send for approval" }));
    const alert = await within(dialog2).findByRole("alert");
    expect(within(alert).getByRole("link", { name: "Open the waiting request" }).getAttribute("href")).toBe(`/approvals/${reqId}`);
  });

  it("resetting password on a privileged login sends for approval (202), shows no OTP, and lists waiting requests", async () => {
    const reqId = uuid("aa2");
    const priv = login({
      privileged: true,
      pendingRequests: [{ id: reqId, action: "RESET_TWO_STEP", createdAt: "2026-12-14T05:00:00.000Z", requestedBy: { id: uuid("e2"), username: "it2", displayName: "Other Admin" } }],
    });
    const { user } = await openLogin(priv, {
      [`POST /admin/users/${ID}/reset-password`]: { status: 202, body: { approval: { id: uuid("aa3"), status: "PENDING" } } },
    });
    expect(screen.getByText(/Privileged login: resetting its password or two-step login needs approval/)).toBeTruthy();
    const waiting = screen.getByRole("table", { name: "Waiting for approval" });
    expect(within(waiting).getByText("Reset two-step login")).toBeTruthy();
    expect(within(waiting).getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${reqId}`);

    await user.click(screen.getByRole("button", { name: "Reset password" }));
    const confirm = await screen.findByRole("dialog", { name: "Reset the password?" });
    expect(within(confirm).getByText(/holds a privileged role/)).toBeTruthy();
    await user.click(within(confirm).getByRole("button", { name: "Send for approval" }));
    expect(screen.queryByRole("dialog", { name: "One-time password" })).toBeNull();
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Sent for approval");
    expect(status.textContent).toContain("The password reset for zqmeena.zqpatel needs approval by another IT administrator. Nothing has changed yet.");
    expect(within(status).getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${uuid("aa3")}`);
    expect(screen.queryByText("Password reset.")).toBeNull(); // pending, never "done"
    expect(screen.queryByRole("dialog", { name: "One-time password" })).toBeNull();
  });

  it("a 202 decides, not the page: a login the page thought ordinary still shows Sent for approval", async () => {
    const { user } = await openLogin(login({ mfa: { enrolled: true, required: true } }), {
      [`POST /admin/users/${ID}/reset-mfa`]: { status: 202, body: { approval: { id: uuid("aa4"), status: "PENDING" } } },
    });
    expect(screen.queryByText(/Privileged login/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reset two-step login" }));
    const confirm = await screen.findByRole("dialog", { name: "Reset two-step login?" });
    expect(within(confirm).queryByText(/holds a privileged role/)).toBeNull(); // the page did not know
    await user.click(within(confirm).getByRole("button", { name: "Reset two-step login" }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Sent for approval");
    expect(status.textContent).toContain("The two-step login reset for zqmeena.zqpatel needs approval by another IT administrator.");
    expect(screen.queryByText("Two-step login reset.")).toBeNull();
  });

  it("reset two-step login on a privileged login: the dialog says another admin must approve; a request already waiting is linked", async () => {
    const waitingId = uuid("aa5");
    const { user, api } = await openLogin(login({ privileged: true, mfa: { enrolled: true, required: true } }), {
      [`POST /admin/users/${ID}/reset-mfa`]: json(409, { code: "conflict", title: "Already waiting", approvalId: waitingId }),
    });
    await user.click(screen.getByRole("button", { name: "Reset two-step login" }));
    const confirm = await screen.findByRole("dialog", { name: "Reset two-step login?" });
    expect(within(confirm).getByText(/needs approval by another IT administrator\. Nothing changes until they approve\./)).toBeTruthy();
    await user.click(within(confirm).getByRole("button", { name: "Send for approval" }));
    const alert = await within(confirm).findByRole("alert");
    expect(alert.textContent).toContain("Not sent: the same request is already waiting for approval by another IT administrator.");
    expect(within(alert).getByRole("link", { name: "Open the waiting request" }).getAttribute("href")).toBe(`/approvals/${waitingId}`);
    expect(api.to("POST", `/admin/users/${ID}/reset-mfa`)).toHaveLength(1);
  });

  it("an HR manager sees what waits but no link into the IT approvals", async () => {
    const priv = login({
      privileged: true,
      pendingRequests: [{ id: uuid("aa6"), action: "GRANT_ROLE", createdAt: "2026-12-14T05:00:00.000Z", requestedBy: { id: uuid("e2"), username: "it2", displayName: "Other Admin" } }],
    });
    await openLogin(priv, {}, meHrManager());
    const waiting = screen.getByRole("table", { name: "Waiting for approval" });
    expect(within(waiting).getByText("Give a role")).toBeTruthy();
    expect(within(waiting).getByText("Other Admin")).toBeTruthy();
    expect(within(waiting).queryByRole("link")).toBeNull();
    expect(screen.queryByText(/Privileged login/)).toBeNull(); // the hint is for those who may act
  });

  it("a clinical role without a current registration: marked in the list, Grant disabled, and how HR makes one; nothing is sent", async () => {
    const { user, api } = await openLogin(login({ registrations: [] }), { [`POST /admin/users/${ID}/grants`]: { status: 201, body: {} } });
    await user.click(screen.getByRole("button", { name: "Grant role" }));
    const dialog = await screen.findByRole("dialog", { name: /Grant a role/ });
    const optionName = "Doctor (needs a verified Medical (doctor) registration)";
    await waitFor(() => expect(within(dialog).getAllByRole("option", { name: optionName })).toHaveLength(1));
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), optionName);
    const note = within(dialog).getByRole("note");
    expect(within(note).getByText("Needs a verified Medical (doctor) registration")).toBeTruthy();
    expect(note.textContent).toContain("HR enters the registration on the staff record and a second person verifies it.");
    const grant = within(dialog).getByRole("button", { name: "Grant role" });
    expect(grant.disabled).toBe(true);
    await user.click(grant);
    await user.type(within(dialog).getByLabelText(/Last day/), "{Enter}");
    expect(api.to("POST", `/admin/users/${ID}/grants`)).toHaveLength(0);

    // Another role needs nothing of the kind.
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), "Cashier");
    expect(within(dialog).queryByRole("note")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Grant role" }).disabled).toBe(false);
  });

  it("a registration with no last valid day says so", async () => {
    const { user } = await openLogin(login({ registrations: [{ profession: "MEDICAL", validUntil: null }] }));
    expect(screen.getByText("Medical (doctor), no last valid day recorded")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Grant role" }));
    const dialog = await screen.findByRole("dialog", { name: /Grant a role/ });
    await waitFor(() => expect(within(dialog).getAllByRole("option", { name: "Doctor" })).toHaveLength(1));
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), "Doctor");
    expect(within(dialog).getByText("Verified Medical (doctor) registration, no last valid day recorded")).toBeTruthy();
  });

  it("a 409 registration_required says the same words, and the login's registrations are read again", async () => {
    const { user, api } = await openLogin(login(), {
      [`POST /admin/users/${ID}/grants`]: json(409, { code: "registration_required", title: "Registration required", profession: "MEDICAL" }),
    });
    await user.click(screen.getByRole("button", { name: "Grant role" }));
    const dialog = await screen.findByRole("dialog", { name: /Grant a role/ });
    await waitFor(() => expect(within(dialog).getAllByRole("option", { name: "Doctor" })).toHaveLength(1));
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), "Doctor");
    await user.click(within(dialog).getByRole("button", { name: "Grant role" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toBe("Needs a verified Medical (doctor) registration. HR enters the registration on the staff record and a second person verifies it.");
    expect(alert.textContent).not.toContain("registration_required");
    await waitFor(() => expect(api.to("GET", `/admin/users/${ID}`)).toHaveLength(2));
    expect(screen.queryByText("Doctor granted.")).toBeNull();
  });

  it("a clinical grant without a current registration is marked not in effect; the login lists its current registrations", async () => {
    const pharmacistGrant = {
      ...login().grants[0],
      id: uuid("9a2"),
      role: { id: ROLES[4].id, code: "pharmacist", name: "Pharmacist", requiresTwoFactor: false, clinical: true, requiredProfession: "PHARMACY" },
      notInEffect: "registration",
    };
    await openLogin(login({ grants: [login().grants[0], pharmacistGrant] }));
    const roles = screen.getByRole("table", { name: "Roles" });
    const [doctorRow, pharmacistRow] = within(roles).getAllByRole("row").slice(1);
    expect(within(pharmacistRow).getByText("Not in effect: no current Pharmacy registration")).toBeTruthy();
    expect(within(doctorRow).queryByText(/Not in effect/)).toBeNull();
    expect(screen.getByText("Medical (doctor), valid until 31 Dec 2099")).toBeTruthy();
  });

  it("a login without any current registration says None current", async () => {
    await openLogin(login({ registrations: [], grants: [{ ...login().grants[0], notInEffect: "registration" }] }));
    expect(screen.getByText("None current")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Roles" })).getByText("Not in effect: no current Medical (doctor) registration")).toBeTruthy();
  });

  it("removes a role after confirming", async () => {
    const { user, api } = await openLogin(login(), { [`POST /admin/users/${ID}/grants/${uuid("9a1")}/revoke`]: OK });
    await user.click(screen.getByRole("button", { name: "Remove Doctor" }));
    const confirm = await screen.findByRole("dialog", { name: "Remove this role?" });
    expect(within(confirm).getByText("zqmeena.zqpatel loses Doctor now.")).toBeTruthy();
    await user.click(within(confirm).getByRole("button", { name: "Remove role" }));
    await waitFor(() => expect(screen.getByText("Doctor removed.")).toBeTruthy());
    expect(api.to("POST", `/admin/users/${ID}/grants/${uuid("9a1")}/revoke`)).toHaveLength(1);
  });
});
