// Fixtures for the leave and swap tests (slice 30, part 3): people with logins whose staff records are nurses or doctors, published rosters with shifts, and the approvals calls. Every unit,
// department and person is new per call (unique codes), so files that share a database never meet. Builds on roster-fixtures.js.
import { randomUUID } from "node:crypto";
import { addDays } from "@his/shared/dates";
import { loginAs, ownerExec } from "./helpers.js";
import { addShifts, HR, key, makeRoster, monday, newStaff, nurseLogin, unitWithBeds } from "./roster-fixtures.js";

export { HR, key, monday, newStaff, nurseLogin, unitWithBeds, makeRoster, addShifts };
export const APPROVALS = "/api/v1/approvals";

const designationIds = new Map();
async function designationId(ctx, code) {
  if (!designationIds.has(code)) designationIds.set(code, (await ctx.prisma.designation.findUniqueOrThrow({ where: { code }, select: { id: true } })).id);
  return designationIds.get(code);
}

/** A login whose staff record has `designationCode` (and `departmentId`): { user, browser, staffId }. No role: self-service only. */
export async function personLogin(ctx, { designationCode = "MEDICAL_OFFICER", departmentId = null, roles = [] } = {}) {
  const l = await loginAs(ctx, { roles, departmentId });
  const [row] = (await ownerExec("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [l.user.id])).rows;
  await ownerExec("UPDATE staff SET designation_id = $2::uuid WHERE id = $1::uuid", [row.id, await designationId(ctx, designationCode)]);
  return { ...l, staffId: row.id };
}

/** Approves (with the payload hash the approver is shown), rejects or withdraws a request through /approvals; the response. */
export async function decide(who, id, action = "approve", note = "Not possible this week") {
  if (action === "approve") {
    const detail = await who.browser.get(`${APPROVALS}/${id}`);
    if (detail.status !== 200) return detail;
    return who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
  }
  return who.browser.post(`${APPROVALS}/${id}/${action}`, action === "reject" ? { note } : {});
}

/** A unit roster of next week (or `weekOffset`) with the given shifts, published: { unit, roster }. `shifts` are [{ staffId, day (0..6 from Monday), shift }]. */
export async function publishedRoster(ctx, ns, shifts, { unit = null, weekOffset = 1 } = {}) {
  const u = unit ?? (await unitWithBeds(ctx, { beds: 0 }));
  const wk = monday(weekOffset);
  const draft = await makeRoster(ns, { unitId: u.id }, wk);
  const filled = shifts.length === 0 ? draft : await addShifts(ns, draft, shifts.map((s) => ({ staffId: s.staffId, date: addDays(wk, s.day), shift: s.shift })));
  const res = await ns.browser.post(`${HR}/rosters/${filled.id}/publish`, { version: filled.version, acknowledgements: [] });
  if (res.status !== 200) throw new Error(`publishedRoster: ${res.status} ${res.body?.code}`);
  return { unit: u, roster: res.body.roster, weekStart: wk };
}

/** The roster as the keeper sees it. */
export async function rosterOf(who, id) {
  const res = await who.browser.get(`${HR}/rosters/${id}`);
  if (res.status !== 200) throw new Error(`rosterOf: ${res.status} ${res.body?.code}`);
  return res.body.roster;
}

/** The entry of `staffId` on `date` and `shift` in a roster answer, or undefined. */
export const entryOf = (roster, staffId, date, shift) => roster.entries.find((e) => e.staff.id === staffId && e.date === date && e.shift === shift);

export const newKey = () => ({ "Idempotency-Key": randomUUID() });
