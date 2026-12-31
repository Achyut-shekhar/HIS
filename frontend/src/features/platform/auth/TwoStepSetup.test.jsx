// @vitest-environment jsdom
// Setting up two-step login (the enrol gate) and the Security page, typed
// into with user-event: the QR code drawn in the browser, the key shown for
// typing, a wrong code kept on the page, the recovery codes shown once
// (copy, print, "I have saved these codes" before Done), and new recovery
// codes after confirming the password. The secret and the codes never reach
// the query cache, storage or the address, and leave the mutation cache on Done.
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { authKeys } from "./auth.keys.js";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";

const SECRET = "JBSWY3DPEHPK3PXPZQZQZQZQ";
const URI = `otpauth://totp/GEIMS%20HIS:clerk?secret=${SECRET}&issuer=GEIMS%20HIS`;
const CODES = ["ZQAAA-AAAA2", "ZQBBB-BBBB3", "ZQCCC-CCCC4", "ZQDDD-DDDD5", "ZQEEE-EEEE6", "ZQFFF-FFFF7", "ZQGGG-GGGG2", "ZQHHH-HHHH3", "ZQJJJ-JJJJ4", "ZQKKK-KKKK5"];
const SECRETS = [SECRET, URI, ...CODES, "ZQAAAAAAA2", "123456", "654321"];
const IT = ["platform.users.read", "platform.users.manage", "platform.roles.manage", "hr.staff.read"];
const ROLES = [{ code: "it_admin", name: "IT administrator", unit: null }];
const GATED = me(IT, { roles: ROLES, mfa: { enrolled: false, required: true } });
const ENROLLED = me(IT, { roles: ROLES, mfa: { enrolled: true, required: true } });
const QUIET = { "GET /admin/users?status=LOCKED": { body: { data: [], nextCursor: null } } };

afterEach(() => vi.restoreAllMocks());

/** No secret anywhere this app could keep it, except the mutation cache when `mutationsToo` is false. */
function expectNoSecrets(queryClient, router, { mutationsToo = true } = {}) {
  const queries = JSON.stringify(queryClient.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]));
  const places = [queries, JSON.stringify([router.state.location, window.location.href, window.history.state])];
  for (const store of [window.localStorage, window.sessionStorage]) for (let i = 0; i < store.length; i++) places.push(store.key(i), store.getItem(store.key(i)));
  if (mutationsToo) places.push(JSON.stringify(queryClient.getMutationCache().getAll().map((m) => [m.state.data, m.state.variables])));
  const text = places.join("\n");
  for (const s of SECRETS) expect(text).not.toContain(s);
}

describe("setting up two-step login (the enrol gate)", () => {
  it("QR code and key, the first code, the recovery codes once, then Home; nothing of it stays in memory", async () => {
    let enrolled = false; // /auth/me says so once the confirm has been accepted
    const api = mockApi({
      ...QUIET,
      "GET /auth/me": () => (enrolled ? ENROLLED : GATED),
      "POST /auth/mfa/enrol/start": { body: { secret: SECRET, otpauthUri: URI } },
      "POST /auth/mfa/enrol/confirm": (call) => {
        if (call.body.code !== "123456") return json(401, { code: "mfa_code_invalid", title: "Wrong code" });
        enrolled = true;
        return { body: { recoveryCodes: CODES } };
      },
      "GET /auth/mfa": { body: { enrolled: true, required: true, recoveryCodesLeft: 10 } },
    });
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    const { user, router, queryClient } = renderApp({ path: "/" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/account/two-step"));
    expect((await screen.findByRole("button", { name: "Turn on two-step login" })).disabled).toBe(true); // nothing to confirm yet

    await user.click(await screen.findByRole("button", { name: "Show the QR code" }));
    const qr = await screen.findByTitle("QR code to add GEIMS HIS to your authenticator app");
    expect(qr.closest("svg")).toBeTruthy();
    expect(screen.getByLabelText("Setup key").textContent).toBe("JBSW Y3DP EHPK 3PXP ZQZQ ZQZQ");
    // Drawn here: the only calls are the API's own (nothing fetched to draw the QR code).
    expect(api.calls.every((c) => c.path.startsWith("/"))).toBe(true);
    expect(api.fetchMock.mock.calls.every(([url]) => String(url).startsWith("/api/v1/"))).toBe(true);
    expectNoSecrets(queryClient, router, { mutationsToo: false });

    // A wrong code: said so, the box emptied, still on the page and logged in.
    await user.type(screen.getByLabelText("6-digit code"), "654321");
    await user.click(screen.getByRole("button", { name: "Turn on two-step login" }));
    expect((await screen.findByRole("alert")).textContent).toContain("That code did not work");
    expect(screen.getByLabelText("6-digit code")).toHaveProperty("value", "");
    expect(router.state.location.pathname).toBe("/account/two-step");
    expect(queryClient.getQueryData(authKeys.me)).toBeTruthy();

    await user.type(screen.getByLabelText("6-digit code"), "123 456");
    await user.click(screen.getByRole("button", { name: "Turn on two-step login" }));

    const dialog = await screen.findByRole("dialog", { name: "Save your recovery codes" });
    const list = within(dialog).getByRole("list", { name: "Recovery codes" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(CODES);
    expectNoSecrets(queryClient, router, { mutationsToo: false });
    const done = within(dialog).getByRole("button", { name: "Done" });
    expect(done.disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Save your recovery codes" })).toBeTruthy(); // Esc does not lose them
    await user.click(within(dialog).getByRole("button", { name: "Print the codes" }));
    expect(print).toHaveBeenCalledOnce();
    expect(dialog.querySelector(".his-print-area").textContent).toContain(CODES[0]);
    expect(router.state.location.pathname).toBe("/account/two-step"); // the gate holds until Done
    expect(api.to("POST", "/auth/mfa/enrol/confirm").map((c) => c.body)).toEqual([{ code: "654321" }, { code: "123456" }]);
    await user.click(within(dialog).getByRole("checkbox", { name: "I have saved these codes" }));
    await user.click(done);

    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(await screen.findByRole("navigation", { name: "Main" })).toBeTruthy(); // the full frame again
    expect(queryClient.getQueryData(authKeys.me).mfa).toEqual({ enrolled: true, required: true });
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]));
    expectNoSecrets(queryClient, router);
    expect(screen.queryByText(CODES[0])).toBeNull();
  });

  it("offers Log out, and nothing else, while the gate holds", async () => {
    const api = mockApi({ "GET /auth/me": GATED, "POST /auth/logout": new Response(null, { status: 204 }) });
    const { user, router } = renderApp({ path: "/account/two-step" });
    await user.click(await screen.findByRole("button", { name: "Log out" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(api.to("POST", "/auth/logout")).toHaveLength(1);
  });
});

describe("the Security page", () => {
  it("shows two-step login on, and makes new recovery codes after confirming the password and code", async () => {
    const api = mockApi({
      ...QUIET,
      "GET /auth/me": ENROLLED,
      "GET /auth/mfa": { body: { enrolled: true, required: true, recoveryCodesLeft: 3 } },
      "POST /auth/mfa/recovery-codes": [json(403, { code: "reauth_required", title: "Confirm it is you to continue" }), { body: { recoveryCodes: CODES } }],
      "POST /auth/reauth": [json(401, { code: "mfa_code_invalid", title: "Wrong code" }), new Response(null, { status: 204 })],
    });
    const { user, router, queryClient } = renderApp({ path: "/account/security" });
    expect(await screen.findByText(/Recovery codes left:/)).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "New recovery codes" }));
    await user.click(await screen.findByRole("button", { name: "Make new codes" }));

    // The password check: a wrong code keeps the user logged in, on the dialog, with the error.
    const reauth = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await user.type(within(reauth).getByLabelText("Your password"), "a long pass phrase");
    await user.type(within(reauth).getByLabelText("6-digit code"), "654321");
    await user.click(within(reauth).getByRole("button", { name: "Confirm" }));
    expect((await within(reauth).findByRole("alert")).textContent).toContain("Wrong code");
    expect(within(reauth).getByLabelText("Your password")).toHaveProperty("value", "");
    expect(router.state.location.pathname).toBe("/account/security");
    expect(queryClient.getQueryData(authKeys.me)).toBeTruthy();

    await user.type(within(reauth).getByLabelText("Your password"), "a long pass phrase");
    await user.type(within(reauth).getByLabelText("6-digit code"), "123456");
    await user.click(within(reauth).getByRole("button", { name: "Confirm" }));

    const dialog = await screen.findByRole("dialog", { name: "Save your recovery codes" });
    expect(api.to("POST", "/auth/reauth").map((c) => c.body)).toEqual([
      { password: "a long pass phrase", code: "654321" },
      { password: "a long pass phrase", code: "123456" },
    ]);
    expect(api.to("POST", "/auth/mfa/recovery-codes")).toHaveLength(2); // refused, then sent once more
    expectNoSecrets(queryClient, router, { mutationsToo: false });
    await user.click(within(dialog).getByRole("checkbox", { name: "I have saved these codes" }));
    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Save your recovery codes" })).toBeNull());
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]));
    expectNoSecrets(queryClient, router);
  });

  it("cancelling the password check makes no codes", async () => {
    const api = mockApi({
      ...QUIET,
      "GET /auth/me": ENROLLED,
      "GET /auth/mfa": { body: { enrolled: true, required: true, recoveryCodesLeft: 3 } },
      "POST /auth/mfa/recovery-codes": json(403, { code: "reauth_required", title: "Confirm it is you to continue" }),
    });
    const { user } = renderApp({ path: "/account/security" });
    await user.click(await screen.findByRole("button", { name: "New recovery codes" }));
    await user.click(await screen.findByRole("button", { name: "Make new codes" }));
    const reauth = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await user.click(within(reauth).getByRole("button", { name: "Cancel" }));
    expect((await screen.findByRole("alert")).textContent).toContain("No new codes were made");
    expect(api.to("POST", "/auth/mfa/recovery-codes")).toHaveLength(1);
    expect(api.to("POST", "/auth/reauth")).toHaveLength(0);
    expect(screen.queryByRole("dialog", { name: "Save your recovery codes" })).toBeNull();
  });

  it("setting it up by choice asks for the password first, for the QR code and for turning it on (D6)", async () => {
    let enrolled = false;
    const reauthRequired = json(403, { code: "reauth_required", title: "Confirm it is you to continue" });
    const api = mockApi({
      ...QUIET,
      "GET /auth/me": () => me([], { mfa: { enrolled, required: false } }),
      "GET /auth/mfa": () => ({ body: { enrolled, required: false, recoveryCodesLeft: enrolled ? 10 : 0 } }),
      "POST /auth/mfa/enrol/start": [reauthRequired, { body: { secret: SECRET, otpauthUri: URI } }],
      "POST /auth/mfa/enrol/confirm": [
        reauthRequired,
        () => {
          enrolled = true;
          return { body: { recoveryCodes: CODES } };
        },
      ],
      "POST /auth/reauth": new Response(null, { status: 204 }),
    });
    const { user, router, queryClient } = renderApp({ path: "/account/two-step" });
    await user.click(await screen.findByRole("button", { name: "Show the QR code" }));
    let reauth = await screen.findByRole("dialog", { name: "Confirm it is you" });
    expect(within(reauth).queryByLabelText("6-digit code")).toBeNull(); // no second factor yet: the password alone
    await user.type(within(reauth).getByLabelText("Your password"), "a long pass phrase");
    await user.click(within(reauth).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByTitle("QR code to add GEIMS HIS to your authenticator app")).toBeTruthy();

    await user.type(screen.getByLabelText("6-digit code"), "123456");
    await user.click(screen.getByRole("button", { name: "Turn on two-step login" }));
    reauth = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await user.type(within(reauth).getByLabelText("Your password"), "a long pass phrase");
    await user.click(within(reauth).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("dialog", { name: "Save your recovery codes" })).toBeTruthy();

    expect(api.to("POST", "/auth/reauth").map((c) => c.body)).toEqual([{ password: "a long pass phrase" }, { password: "a long pass phrase" }]);
    expect(api.to("POST", "/auth/mfa/enrol/start")).toHaveLength(2); // refused, then sent once more
    expect(api.to("POST", "/auth/mfa/enrol/confirm").map((c) => c.body)).toEqual([{ code: "123456" }, { code: "123456" }]);
    expectNoSecrets(queryClient, router, { mutationsToo: false });
  });

  it("the password check shows the code field when the server asks for the code (this page thought two-step login was off)", async () => {
    const api = mockApi({
      ...QUIET,
      "GET /auth/me": me([]), // behind: two-step login was set up in another tab
      "GET /auth/mfa": { body: { enrolled: false, required: false, recoveryCodesLeft: 0 } },
      "POST /auth/mfa/enrol/start": [
        json(403, { code: "reauth_required", title: "Confirm it is you to continue" }),
        json(409, { code: "conflict", title: "Two-step login is already set up" }),
      ],
      "POST /auth/reauth": [
        json(422, { code: "validation_failed", title: "Check the form", errors: [{ field: "code", message: "Enter the code from your authenticator app" }] }),
        new Response(null, { status: 204 }),
      ],
    });
    const { user } = renderApp({ path: "/account/two-step" });
    await user.click(await screen.findByRole("button", { name: "Show the QR code" }));
    const reauth = await screen.findByRole("dialog", { name: "Confirm it is you" });
    expect(within(reauth).queryByLabelText("6-digit code")).toBeNull();
    await user.type(within(reauth).getByLabelText("Your password"), "a long pass phrase");
    await user.click(within(reauth).getByRole("button", { name: "Confirm" }));

    // The code field appears, with the server's words on it.
    const code = await within(reauth).findByLabelText("6-digit code");
    expect(within(reauth).getByText("Enter the code from your authenticator app")).toBeTruthy();
    await user.type(within(reauth).getByLabelText("Your password"), "a long pass phrase");
    await user.type(code, "123456");
    await user.click(within(reauth).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirm it is you" })).toBeNull());
    expect(api.to("POST", "/auth/reauth").map((c) => c.body)).toEqual([{ password: "a long pass phrase" }, { password: "a long pass phrase", code: "123456" }]);
    expect(api.to("POST", "/auth/mfa/enrol/start")).toHaveLength(2);
  });

  it("cancelling the password check sets nothing up, and says so", async () => {
    const api = mockApi({
      ...QUIET,
      "GET /auth/me": me([]),
      "GET /auth/mfa": { body: { enrolled: false, required: false, recoveryCodesLeft: 0 } },
      "POST /auth/mfa/enrol/start": json(403, { code: "reauth_required", title: "Confirm it is you to continue" }),
    });
    const { user } = renderApp({ path: "/account/two-step" });
    await user.click(await screen.findByRole("button", { name: "Show the QR code" }));
    const reauth = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await user.click(within(reauth).getByRole("button", { name: "Cancel" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Nothing was changed: confirm it is you");
    expect(api.to("POST", "/auth/mfa/enrol/start")).toHaveLength(1);
    expect(api.to("POST", "/auth/reauth")).toHaveLength(0);
    expect(screen.queryByTitle("QR code to add GEIMS HIS to your authenticator app")).toBeNull();
  });

  it("a login without two-step login is offered the set-up", async () => {
    mockApi({ "GET /auth/me": me([]), "GET /auth/mfa": { body: { enrolled: false, required: false, recoveryCodesLeft: 0 } } });
    renderApp({ path: "/account/security" });
    expect((await screen.findByRole("link", { name: "Set up two-step login" })).getAttribute("href")).toBe("/account/two-step");
    expect(screen.queryByRole("button", { name: "New recovery codes" })).toBeNull();
  });
});
