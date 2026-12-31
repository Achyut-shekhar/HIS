// Test helper (slice 29, masters builder): the routes of the header of shared/src/contracts/stores.js, so a component test fails on any call the header
// does not list (the auth and csrf calls are left out).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../shared/src/contracts/stores.js"), "utf8");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

const ROUTES = HEADER.split("\n")
  .map((l) => /^\/\/\s{1,4}(GET|POST|PUT)\s+(\/pharmacy\/\S+)/.exec(l))
  .filter(Boolean)
  .map(([, method, path]) => ({ method, path: path.split("?")[0].replace(/,$/, "") }));

/** Whether the header lists this call (method and path with ids). */
export const inHeader = (call) => {
  const path = call.path.replace(UUID, ":id").split("?")[0];
  return ROUTES.some((r) => r.method === call.method && r.path.replace(/:[A-Za-z]+/g, ":id") === path);
};

/** Fails the calling test for any recorded call the header does not list. `extra` lists other allowed "METHOD path" calls. */
export function noStrangeCalls(api, expect, extra = []) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me") continue;
    if (extra.some((e) => `${c.method} ${c.path.replace(UUID, ":id")}` === e)) continue;
    expect(inHeader(c), `${c.method} ${c.path} is not in the header of shared/src/contracts/stores.js`).toBe(true);
  }
}
