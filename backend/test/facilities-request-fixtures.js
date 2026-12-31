// Fixtures for the maintenance request tests (slice 32, part 2): the people of a request's life (a raiser with no role, a second manager, two technicians, ward nurses of two units, the
// medical superintendent), requests through the API, and past instants planted as the owner for the few tests that need a request older than the services allow.
import { randomUUID } from "node:crypto";
import { loginAs, ownerExec } from "./helpers.js";
import { assetWorld, F, key } from "./facilities-asset-fixtures.js";
import { staffIdOf } from "./roster-fixtures.js";

export { F, key };
export const rnd = () => randomUUID().slice(0, 8).toUpperCase();

/** The asset world plus: manager2, tech2, nurse (ward_nurse on `unit`), nurseOther (ward_nurse on `unit2`), raiser (a staff login with no role), raiser2; each with its staff id as `staffId`. */
export async function requestWorld(ctx) {
  const w = await assetWorld(ctx);
  const [manager2, tech2, nurse, nurseOther, raiser, raiser2] = await Promise.all([
    loginAs(ctx, { roles: ["facilities_manager"] }),
    loginAs(ctx, { roles: ["maintenance_technician"] }),
    loginAs(ctx, { roles: ["ward_nurse"], unitId: w.unit.id }),
    loginAs(ctx, { roles: ["ward_nurse"], unitId: w.unit2.id }),
    loginAs(ctx, { roles: [] }),
    loginAs(ctx, { roles: [] }),
  ]);
  const all = { ...w, manager2, tech2, nurse, nurseOther, raiser, raiser2 };
  for (const who of Object.values(all)) if (who?.user) who.staffId = await staffIdOf(who.user.id);
  return all;
}

export const requestBody = (w, over = {}) => ({ unitId: w.unit.id, place: "Room 4, bathroom", category: "PLUMBING", description: "The tap in the bathroom leaks all day", priority: "NORMAL", ...over });

/** A request raised through the API by `who` (default w.raiser): the RequestDetail. Throws unless 201. */
export async function newRequest(w, over = {}, who = w.raiser) {
  const res = await who.browser.post(`${F}/requests`, requestBody(w, over), key());
  if (res.status !== 201) throw new Error(`newRequest ${res.status} ${res.body?.code} ${JSON.stringify(res.body?.errors ?? "")}`);
  return res.body.request;
}
/** The request after an action (throws unless 200). */
export async function act(who, requestId, action, body = {}) {
  const res = await who.browser.post(`${F}/requests/${requestId}/${action}`, body);
  if (res.status !== 200) throw new Error(`${action} ${res.status} ${res.body?.code}`);
  return res.body.request;
}
export const assign = (w, r, to = w.technician, priority = "NORMAL", who = w.manager) => act(who, r.id, "assign", { assigneeId: to.staffId, priority });
export const done = (who, r) => act(who, r.id, "done", { actionTaken: "Replaced the washer and tested the tap" });
/** Raised, assigned, started and done: a DONE request waiting for sign-off. */
export async function doneRequest(w, over = {}, who = w.raiser) {
  const r = await newRequest(w, over, who);
  await assign(w, r);
  await act(w.technician, r.id, "start");
  return done(w.technician, r);
}

/**
 * Plants instants on a request as the owner, with its guard off for this statement only (the services never allow the past): set = { raised_at: SQL expression, done_at: ... }.
 * Expressions are SQL (for example "now() - interval '31 minutes'"); the request's own columns are not otherwise changed.
 */
export async function plant(requestId, set) {
  const sets = Object.entries(set).map(([c, e]) => `${c} = ${e}`).join(", ");
  await ownerExec(
    `DO $$ BEGIN
       ALTER TABLE fac_request DISABLE TRIGGER fac_request_guard;
       UPDATE fac_request SET ${sets} WHERE id = '${requestId}';
       ALTER TABLE fac_request ENABLE TRIGGER fac_request_guard;
     END $$`,
  );
}
/** Plants an instant given as a Date (ISO text is safe in SQL). */
export const at = (date) => `'${new Date(date).toISOString()}'::timestamptz`;
