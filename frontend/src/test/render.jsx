// Helpers for component tests. A component test file starts with the line
//   // @vitest-environment jsdom
// (the other frontend tests run in node) and imports from here: importing
// this file fills the gaps jsdom leaves for Mantine and unmounts every
// rendered tree after each test.
//
// The API is faked at fetch(): the real api() client, query client defaults,
// providers and routes run as in the browser.
import { StrictMode } from "react";
import { afterEach, vi } from "vitest";
import { cleanup, configure, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router";
import { createQueryClient } from "../app/query-client.js";
import { routes as appRoutes } from "../app/routes.jsx";
import { cssVariablesResolver, theme } from "../app/theme.js";
import { AuthProvider } from "../features/platform/auth/index.js";

// ---- What jsdom lacks and Mantine uses.
if (!window.matchMedia) {
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  });
}
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = function scrollIntoView() {};
window.scrollTo = () => {}; // jsdom's only reports "not implemented"

// findBy and waitFor wait up to 5 s (1 s by default): a full parallel run of the
// typing tests can be that slow; a passing check returns as soon as it holds.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A Response as the API sends it: JSON, or problem+json for errors. */
export function json(status, body = {}) {
  const type = status >= 400 ? "application/problem+json" : "application/json";
  return new Response(JSON.stringify(body), { status, headers: { "content-type": type } });
}

/** fetch() failing as a dropped network does. */
export const NETWORK_DOWN = Symbol("network down");

/**
 * Fakes the API at fetch(). `routes` maps "METHOD /path" (without /api/v1) to
 * a reply: a Response, { status, body }, NETWORK_DOWN, a function of the call
 * returning one of those, or an array of replies used one per call (the last
 * one repeats). GET /auth/csrf always answers. Every call is recorded with
 * its method, path, headers and parsed body.
 */
const SHELL_POLLS = new Set(["/alerts/mine/count", "/quality/incidents/counts", "/quality/complaints/counts"]);
export function mockApi(routes = {}) {
  const calls = [];
  const queues = new Map(Object.entries(routes).map(([k, v]) => [k, Array.isArray(v) ? [...v] : [v]]));
  const fetchMock = vi.fn(async (url, init = {}) => {
    const method = init.method ?? "GET";
    const path = String(url).replace(/^\/api\/v1/, "");
    const call = Object.freeze({
      method,
      path,
      headers: { ...(init.headers ?? {}) },
      body: init.body === undefined ? undefined : typeof init.body === "string" ? JSON.parse(init.body) : init.body, // a raw upload (a Blob) is kept as it is
    });
    // The app shell's menu polls (the header bell, slice 34; the Quality menu counts) are recorded only by a test that registers them: the many tests that
    // list every call a screen made are not about them.
    const shellPoll = method === "GET" && SHELL_POLLS.has(path) && !queues.has(`GET ${path}`);
    if (!shellPoll) calls.push(call);
    if (method === "GET" && path === "/auth/csrf") return json(200, { csrfToken: "csrf-test" });
    const queue = queues.get(`${method} ${path}`);
    if (!queue) return json(404, { code: "not_found", title: "Not found" });
    let reply = queue.length > 1 ? queue.shift() : queue[0];
    if (typeof reply === "function") reply = await reply(call);
    if (reply === NETWORK_DOWN) throw new TypeError("Failed to fetch");
    // A Response body can be read once: hand out a copy, so the same reply
    // (a shared constant, or the last one repeating) can answer again.
    return reply instanceof Response ? reply.clone() : json(reply.status ?? 200, reply.body ?? {});
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    calls,
    fetchMock,
    /** The calls to one route, CSRF lookups left out. */
    to: (method, path) => calls.filter((c) => c.method === method && c.path === path),
  };
}

/** The signed-in test user's id (GET /auth/me's user.id). */
export const ME_ID = "00000000-0000-4000-8000-00000000c1e2";

/**
 * GET /auth/me for a signed-in user holding `codes`, hospital-wide, with
 * `roles` ([{ code, name, unit }]), two-step login state `mfa` and the
 * staff record `staffId` (null: none).
 */
export function me(
  codes = [],
  { displayName = "Test Clerk", mustChangePassword = false, roles = [], mfa = { enrolled: false, required: false }, staffId = null } = {},
) {
  return {
    status: 200,
    body: {
      user: { id: ME_ID, username: "clerk", displayName, mustChangePassword, staffId },
      permissions: codes.map((code) => ({ code, units: "all" })),
      roles,
      mfa,
    },
  };
}

export const FRONT_OFFICE = Object.freeze(["patients.patient.read", "patients.patient.register", "patients.patient.update"]);

/**
 * Renders the app's routes (or `routes`) at `path` in a memory router, inside
 * the real providers and theme. strict: inside React's StrictMode, as main.jsx
 * renders (effects run twice on mount). Returns the testing-library queries, a
 * user-event `user`, the `router` and the `queryClient`.
 */
export function renderApp({ path = "/", routes = appRoutes, queryClient = createQueryClient(), strict = false } = {}) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup();
  const app = (
    <MantineProvider env="test" theme={theme} cssVariablesResolver={cssVariablesResolver}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </QueryClientProvider>
    </MantineProvider>
  );
  const utils = render(strict ? <StrictMode>{app}</StrictMode> : app);
  return { ...utils, user, router, queryClient };
}
