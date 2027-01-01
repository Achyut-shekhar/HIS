// @vitest-environment jsdom
// The login screen, typed into with user-event. Regression guard: onChange
// once read e.currentTarget inside a setState updater, so the first key
// typed crashed with "Cannot read properties of null (reading 'value')".
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { authKeys } from "./auth.keys.js";
import { retryWhileWaking, WAKE_RETRIES } from "./demo-logins.queries.js";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";

const LOGGED_OUT = { status: 401, body: { code: "auth_required", title: "Login required" } };
const DEMO = {
  password: "demo pass phrase",
  logins: [{ username: "rohit.bisht", name: "Rohit Bisht", roles: ["Cashier"] }],
};
// What a gateway answers while the API server behind it is still starting: an HTML page, not problem+json.
const ASLEEP = () => new Response("<html>Service Unavailable</html>", { status: 503, headers: { "content-type": "text/html" } });

afterEach(() => vi.unstubAllEnvs());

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

  it("on a hospital's own server (GET /demo-logins is a 404) shows no demo logins", async () => {
    const api = mockApi({ "GET /auth/me": LOGGED_OUT }); // every unlisted route answers 404
    renderApp({ path: "/login" });
    await screen.findByLabelText("Username");
    // Asked once or twice: finding no session clears every query (AuthProvider), and the screen asks again.
    await waitFor(() => expect(api.to("GET", "/demo-logins").length).toBeGreaterThan(0));
    expect(screen.queryByText("Demo logins")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Use / })).toBeNull();
  });

  it("on a demo copy lists the demo logins and the password; Use fills the form, which logs in as that login", async () => {
    const api = mockApi({
      "GET /auth/me": [LOGGED_OUT, me([], { displayName: "Kavita Rawat" })],
      "GET /demo-logins": json(200, {
        password: "demo pass phrase",
        logins: [
          { username: "kavita.rawat", name: "Kavita Rawat", roles: ["Front office (registration)"] },
          { username: "rohit.bisht", name: "Rohit Bisht", roles: ["Cashier"] },
        ],
      }),
      "POST /auth/login": new Response(null, { status: 204 }),
    });
    const { user, router } = renderApp({ path: "/login" });

    expect(await screen.findByText("Demo logins")).toBeTruthy();
    expect(screen.getByText("demo pass phrase")).toBeTruthy();
    expect(screen.getByText("Front office (registration)")).toBeTruthy();
    expect(screen.getByText("Cashier")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Use kavita.rawat" }));
    expect(screen.getByLabelText("Username")).toHaveProperty("value", "kavita.rawat");
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "demo pass phrase");
    expect(api.to("POST", "/auth/login")).toHaveLength(0); // filling is not logging in

    await user.click(screen.getByRole("button", { name: "Log in" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(api.to("POST", "/auth/login")[0].body).toEqual({ username: "kavita.rawat", password: "demo pass phrase" });
  });

  it("finds a demo login by name, username or role", async () => {
    mockApi({
      "GET /auth/me": LOGGED_OUT,
      "GET /demo-logins": json(200, {
        password: "demo pass phrase",
        logins: [
          { username: "kavita.rawat", name: "Kavita Rawat", roles: ["Front office (registration)"] },
          { username: "rohit.bisht", name: "Rohit Bisht", roles: ["Cashier"] },
        ],
      }),
    });
    const { user } = renderApp({ path: "/login" });
    await user.type(await screen.findByLabelText("Find a login"), "cash");
    expect(screen.getByRole("button", { name: "Use rohit.bisht" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use kavita.rawat" })).toBeNull();
    await user.clear(screen.getByLabelText("Find a login"));
    await user.type(screen.getByLabelText("Find a login"), "nobody");
    expect(screen.getByText("No demo login matches.")).toBeTruthy();
  });

  it("on a demo copy build says the free server is waking up until the list loads, and asks again while it wakes", async () => {
    vi.stubEnv("VITE_DEMO_COPY", "true");
    let awake = false;
    const api = mockApi({ "GET /auth/me": LOGGED_OUT, "GET /demo-logins": () => (awake ? json(200, DEMO) : ASLEEP()) });
    renderApp({ path: "/login" });

    expect(await screen.findByText(/free server that sleeps when nobody has used it/)).toBeTruthy();
    expect(await screen.findByText("Still waking the server up…")).toBeTruthy(); // the first answer was the gateway's 503
    expect(screen.getByLabelText("Username")).toBeTruthy(); // the form is there all along
    awake = true;
    expect(await screen.findByText("demo pass phrase", {}, { timeout: 8000 })).toBeTruthy(); // the next try, about 3 s later
    expect(screen.queryByText(/free server that sleeps/)).toBeNull();
    expect(api.to("GET", "/demo-logins").length).toBeGreaterThan(1);
  });

  it("on a demo copy build offers Try again when the list could not be loaded", async () => {
    vi.stubEnv("VITE_DEMO_COPY", "true");
    let fixed = false;
    mockApi({
      "GET /auth/me": LOGGED_OUT,
      "GET /demo-logins": () => (fixed ? json(200, DEMO) : json(500, { code: "internal", title: "Something went wrong" })), // not retried by itself
    });
    const { user } = renderApp({ path: "/login" });

    expect(await screen.findByText(/The demo logins could not be loaded/)).toBeTruthy();
    fixed = true;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("demo pass phrase")).toBeTruthy();
  });

  it("on a hospital's build shows nothing while the demo logins are asked for", async () => {
    let answer;
    const api = mockApi({
      "GET /auth/me": LOGGED_OUT,
      "GET /demo-logins": () => new Promise((resolve) => (answer = resolve)),
    });
    renderApp({ path: "/login" });
    await screen.findByLabelText("Username");
    await waitFor(() => expect(api.to("GET", "/demo-logins").length).toBeGreaterThan(0));
    expect(screen.queryByText("Demo logins")).toBeNull();
    expect(screen.queryByText(/free server/)).toBeNull();
    answer(json(404, { code: "not_found", title: "Not found" }));
  });

  it("asks again only for what waking fixes, only on a demo copy build, and not forever", () => {
    for (const code of ["network_error", "service_unavailable", "try_again"]) {
      expect(retryWhileWaking(0, { code }, true)).toBe(true);
      expect(retryWhileWaking(WAKE_RETRIES - 1, { code }, true)).toBe(true);
      expect(retryWhileWaking(WAKE_RETRIES, { code }, true)).toBe(false);
      expect(retryWhileWaking(0, { code }, false)).toBe(false);
    }
    for (const code of ["internal", "forbidden", "not_found", undefined]) expect(retryWhileWaking(0, { code }, true)).toBe(false);
    expect(retryWhileWaking(0, undefined, true)).toBe(false);
  });

  it("checks the form before sending anything", async () => {
    const api = mockApi({ "GET /auth/me": LOGGED_OUT });
    const { user } = renderApp({ path: "/login" });
    await user.click(await screen.findByRole("button", { name: "Log in" }));
    expect(screen.getAllByText(/./, { selector: ".mantine-InputWrapper-error" }).length).toBeGreaterThan(0);
    expect(api.to("POST", "/auth/login")).toHaveLength(0);
  });
});
