// Test helper (slice 28): the routes of the header of shared/src/contracts/billing-controls.js, so a component test can fail on any path the header does not list.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/billing-controls.js"), "utf8");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** The routes of the header as { method, regex }: `:name` matches a UUID, a query string is dropped. */
const ROUTES = HEADER.split("\n")
  .map((l) => /^\/\/\s{1,4}(GET|POST|PUT)\s+(\/billing\/\S+)/.exec(l))
  .filter(Boolean)
  .map(([, method, path]) => ({ method, path: path.split("?")[0] }));

/** Whether the header lists this call (method and path with ids). */
export const inHeader = (call) => {
  const path = call.path.replace(UUID, ":id").split("?")[0];
  return ROUTES.some((r) => r.method === call.method && r.path.replace(/:[A-Za-z]+/g, ":id") === path);
};

/** Fails the calling test for any recorded call that is not in the header (the auth and csrf calls are left out). `extra` lists other allowed "METHOD path" calls. */
export function noStrangeCalls(api, expect, extra = []) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me") continue;
    if (extra.some((e) => `${c.method} ${c.path.replace(UUID, ":id")}` === e)) continue;
    expect(inHeader(c), `${c.method} ${c.path} is not in the header of shared/src/contracts/billing-controls.js`).toBe(true);
  }
}
