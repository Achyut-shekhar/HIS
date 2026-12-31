// @vitest-environment jsdom
// The login screen, typed into with user-event. Regression guard: onChange
// once read e.currentTarget inside a setState updater, so the first key
// typed crashed with "Cannot read properties of null (reading 'value')".
import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { authKeys } from "./auth.keys.js";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";

const LOGGED_OUT = { status: 401, body: { code: "auth_required", title: "Login required" } };

describe("LoginPage", () => {
  it("takes typed credentials and logs in through the login mutation", async () => {
    const api = mockApi({
      "GET /auth/me": [LOGGED_OUT, me([], { displayName: "Test Clerk" })],
      "POST /auth/login": new Response(null, { status: 204 }),
    });
    const { user, router, queryClient } = renderApp({ path: "/login" });

    const username = await screen.findByLabelText("Username");
    const password = screen.getByLabelText("Password");
    await user.type(username, "clerk1");
    await user.type(password, "a long pass phrase");
    expect(username).toHaveProperty("value", "clerk1");
    expect(password).toHaveProperty("value", "a long pass phrase");

    await user.click(screen.getByRole("button", { name: "Log in" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(api.to("POST", "/auth/login")).toHaveLength(1);
    expect(api.to("POST", "/auth/login")[0].body).toEqual({ username: "clerk1", password: "a long pass phrase" });
    expect(queryClient.getQueryData(authKeys.me).user.displayName).toBe("Test Clerk");
    expect(await screen.findByText("Welcome, Test Clerk")).toBeTruthy();
    // The password is not kept in the mutation cache once the screen is gone.
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]));
  });

  it("shows a refused login, clears the password and keeps the username", async () => {
    mockApi({
      "GET /auth/me": LOGGED_OUT,
      "POST /auth/login": json(401, { code: "invalid_credentials", title: "Wrong username or password" }),
    });
    const { user } = renderApp({ path: "/login" });
    await user.type(await screen.findByLabelText("Username"), "clerk1");
    await user.type(screen.getByLabelText("Password"), "wrong words here");
    await user.keyboard("{Enter}");

    expect((await screen.findByRole("alert")).textContent).toContain("Wrong username or password");
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
    expect(screen.getByLabelText("Username")).toHaveProperty("value", "clerk1");
  });

  it("checks the form before sending anything", async () => {
    const api = mockApi({ "GET /auth/me": LOGGED_OUT });
    const { user } = renderApp({ path: "/login" });
    await user.click(await screen.findByRole("button", { name: "Log in" }));
    expect(screen.getAllByText(/./, { selector: ".mantine-InputWrapper-error" }).length).toBeGreaterThan(0);
    expect(api.to("POST", "/auth/login")).toHaveLength(0);
  });
});
