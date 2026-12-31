// @vitest-environment jsdom
// The change-password screen, typed into with user-event (regression guard
// for reading e.currentTarget inside a setState updater).
import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { authKeys } from "./auth.keys.js";
import { json, me, mockApi, NETWORK_DOWN, renderApp } from "../../../test/render.jsx";

async function fill(user, { current = "the old pass phrase", next = "a brand new pass phrase", repeat = next } = {}) {
  await user.type(await screen.findByLabelText("Current password"), current);
  await user.type(screen.getByLabelText("New password"), next);
  await user.type(screen.getByLabelText("Repeat new password"), repeat);
}

describe("ChangePasswordPage", () => {
  it("takes typed passwords, changes the password and caches /auth/me again", async () => {
    const api = mockApi({
      "GET /auth/me": [me([], { mustChangePassword: true }), me([], { displayName: "Renewed Clerk" })],
      "POST /auth/password": { status: 200, body: {} },
    });
    const { user, router, queryClient } = renderApp({ path: "/change-password" });
    await fill(user);
    expect(screen.getByLabelText("Current password")).toHaveProperty("value", "the old pass phrase");
    expect(screen.getByLabelText("Repeat new password")).toHaveProperty("value", "a brand new pass phrase");

    await user.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(api.to("POST", "/auth/password")[0].body).toEqual({ currentPassword: "the old pass phrase", newPassword: "a brand new pass phrase" });
    expect(queryClient.getQueryData(authKeys.me).user.displayName).toBe("Renewed Clerk");
  });

  it("refuses two different new passwords without sending anything", async () => {
    const api = mockApi({ "GET /auth/me": me([], { mustChangePassword: true }) });
    const { user } = renderApp({ path: "/change-password" });
    await fill(user, { repeat: "something else entirely" });
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("The two new passwords do not match")).toBeTruthy();
    expect(api.to("POST", "/auth/password")).toHaveLength(0);
  });

  it("shows the server's field errors on their fields", async () => {
    mockApi({
      "GET /auth/me": me([], { mustChangePassword: true }),
      "POST /auth/password": json(422, {
        code: "validation_failed",
        title: "Some fields need attention",
        errors: [{ field: "currentPassword", message: "The current password is not right" }],
      }),
    });
    const { user } = renderApp({ path: "/change-password" });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("The current password is not right")).toBeTruthy();
  });

  it("Log out ends the session here even when the server cannot be reached", async () => {
    const api = mockApi({ "GET /auth/me": me([], { mustChangePassword: true }), "POST /auth/logout": NETWORK_DOWN });
    const { user, router, queryClient } = renderApp({ path: "/change-password" });
    await user.click(await screen.findByRole("button", { name: "Log out" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(api.to("POST", "/auth/logout")).toHaveLength(1);
    expect(queryClient.getQueryData(authKeys.me)).toBeNull();
  });
});
