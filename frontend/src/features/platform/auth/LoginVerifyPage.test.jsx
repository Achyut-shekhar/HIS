// @vitest-environment jsdom
// The login's second step, typed into with user-event: the password step
// answers second_step and the code page opens; a wrong code keeps the user
// on the page with the error (never "your session ended"); a dead challenge
// sends them back to the password; a recovery code works the same way. The
// code is never kept in the mutation cache once the screen is gone.
import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { authKeys } from "./auth.keys.js";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";

const LOGGED_OUT = { status: 401, body: { code: "auth_required", title: "Login required" } };
const SECOND_STEP = { status: 200, body: { status: "second_step" } };
const SESSION = { status: 200, body: { user: { id: "x" }, csrfToken: "c", accessExpiresAt: "2026-12-15T10:00:00.000Z" } };
const ME = me(["patients.patient.read"], { displayName: "Test Admin", mfa: { enrolled: true, required: true } });

async function passwordStep(user) {
  await user.type(await screen.findByLabelText("Username"), "zqadmin");
  await user.type(screen.getByLabelText("Password"), "a long pass phrase");
  await user.click(screen.getByRole("button", { name: "Log in" }));
  return screen.findByRole("heading", { level: 2, name: "Two-step login" });
}

describe("the login's second step", () => {
  it("asks for the code after the password, then logs in with it", async () => {
    const api = mockApi({ "GET /auth/me": [LOGGED_OUT, ME], "POST /auth/login": SECOND_STEP, "POST /auth/login/verify": SESSION });
    const { user, router, queryClient } = renderApp({ path: "/login" });
    await passwordStep(user);
    expect(router.state.location.pathname).toBe("/login/verify");
    expect(queryClient.getQueryData(authKeys.me)).toBeNull(); // no session yet

    const code = screen.getByLabelText("6-digit code");
    expect(code.getAttribute("autocomplete")).toBe("one-time-code");
    await user.type(code, "123 456");
    expect(code).toHaveProperty("value", "123 456");
    await user.click(screen.getByRole("button", { name: "Verify" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(api.to("POST", "/auth/login/verify").map((c) => c.body)).toEqual([{ code: "123456" }]);
    expect(await screen.findByText("Welcome, Test Admin")).toBeTruthy();
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]));
    // The code is nowhere: not the URL, not history, not storage.
    expect(JSON.stringify([router.state.location, window.history.state, localStorage.length, sessionStorage.length])).not.toContain("123");
  });

  it("a wrong code keeps the user on the page with the error, and counts nothing else as a logout", async () => {
    mockApi({
      "GET /auth/me": LOGGED_OUT,
      "POST /auth/login": SECOND_STEP,
      "POST /auth/login/verify": json(401, { code: "mfa_code_invalid", title: "Wrong code" }),
    });
    const { user, router } = renderApp({ path: "/login" });
    await passwordStep(user);
    await user.type(screen.getByLabelText("6-digit code"), "000000");
    await user.keyboard("{Enter}");

    expect((await screen.findByRole("alert")).textContent).toContain("That code did not work");
    expect(router.state.location.pathname).toBe("/login/verify");
    expect(screen.getByLabelText("6-digit code")).toHaveProperty("value", "");
    expect(screen.queryByText(/session has ended|logged out/i)).toBeNull();
  });

  it("checks the code before sending it", async () => {
    const api = mockApi({ "GET /auth/me": LOGGED_OUT, "POST /auth/login": SECOND_STEP });
    const { user } = renderApp({ path: "/login" });
    await passwordStep(user);
    await user.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByText("Enter the 6-digit code from your authenticator app")).toBeTruthy();
    await user.type(screen.getByLabelText("6-digit code"), "12345");
    await user.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByText("Enter the 6-digit code from your authenticator app")).toBeTruthy();
    expect(api.to("POST", "/auth/login/verify")).toHaveLength(0);
  });

  it("takes a recovery code instead, in any case and with the dash", async () => {
    const api = mockApi({ "GET /auth/me": [LOGGED_OUT, ME], "POST /auth/login": SECOND_STEP, "POST /auth/login/verify": SESSION });
    const { user, router } = renderApp({ path: "/login" });
    await passwordStep(user);
    await user.click(screen.getByRole("button", { name: "Use a recovery code instead" }));
    await user.type(screen.getByLabelText("Recovery code"), "abcde-fgh23");
    await user.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(api.to("POST", "/auth/login/verify").map((c) => c.body)).toEqual([{ recoveryCode: "ABCDEFGH23" }]);
  });

  it("a dead challenge (timed out or five wrong codes) sends the user back to the password", async () => {
    mockApi({
      "GET /auth/me": LOGGED_OUT,
      "POST /auth/login": SECOND_STEP,
      "POST /auth/login/verify": json(401, { code: "login_challenge_expired", title: "Log in again" }),
    });
    const { user, router } = renderApp({ path: "/login" });
    await passwordStep(user);
    await user.type(screen.getByLabelText("6-digit code"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Log in again with your password");
    expect(screen.queryByLabelText("6-digit code")).toBeNull();
    await user.click(screen.getByRole("link", { name: "Log in again" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(await screen.findByLabelText("Username")).toHaveProperty("value", "");
    expect(screen.queryByRole("status")).toBeNull(); // not "Your session has ended": there was no session
  });

  it("opened without the password step, it is the login page", async () => {
    mockApi({ "GET /auth/me": LOGGED_OUT });
    const { router } = renderApp({ path: "/login/verify" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });

  it("a login without two-step login goes straight in, as before", async () => {
    const api = mockApi({ "GET /auth/me": [LOGGED_OUT, me([], { displayName: "Test Clerk" })], "POST /auth/login": SESSION });
    const { user, router } = renderApp({ path: "/login" });
    await user.type(await screen.findByLabelText("Username"), "clerk1");
    await user.type(screen.getByLabelText("Password"), "a long pass phrase");
    await user.click(screen.getByRole("button", { name: "Log in" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(api.to("POST", "/auth/login/verify")).toHaveLength(0);
  });
});
