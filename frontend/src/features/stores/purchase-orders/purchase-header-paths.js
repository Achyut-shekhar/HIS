// Test helper (slice 29, purchase builder): the routes of the header of shared/src/contracts/stores.js, so a component test fails on any path the header
// does not list. A call must match a header route by method and path (ids match a UUID, a query string is dropped).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/stores.js"), "utf8");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

const ROUTES = HEADER.split("\n")
  .map((l) => /^\/\/\s{1,4}(GET|POST|PUT)\s+(\/pharmacy\/[^\s,]+)/.exec(l))
  .filter(Boolean)
  .map(([, method, path]) => ({ method, path: path.split("?")[0] }));

/** Whether the header lists this call (method and path with ids). */
export const inHeader = (call) => {
  const path = call.path.replace(UUID, ":id").split("?")[0];
  return ROUTES.some((r) => r.method === call.method && r.path.replace(/:[A-Za-z]+/g, ":id") === path);
};

/** Fails the calling test for any recorded call that is not in the header (the auth and csrf calls are left out). */
export function noStrangeCalls(api, expect) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me") continue;
    expect(inHeader(c), `${c.method} ${c.path} is not in the header of shared/src/contracts/stores.js`).toBe(true);
  }
}
