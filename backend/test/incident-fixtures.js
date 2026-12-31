// Fixtures for the incident tests (slice 34): a unit, people with their own logins and staff, and the calls that report and work an incident through the API. Synthetic data.
import { randomUUID } from "node:crypto";
import { createStaffUser, createUnit, loginAs, ownerExec } from "./helpers.js";
import { staffIdOf } from "./roster-fixtures.js";

export const Q = "/api/v1/quality";
export const key = () => ({ "Idempotency-Key": randomUUID() });
const tag = () => randomUUID().slice(0, 6).toUpperCase();

/** A login with a staff record: { user, browser, userId, staffId, name }. `roles` are seeded role codes. */
export async function person(ctx, roles = [], label = "Person") {
  const name = `${label} ${tag()}`;
  const who = await loginAs(ctx, { roles, fullName: name });
  return { ...who, userId: who.user.id, staffId: await staffIdOf(who.user.id), name };
}

/** The people of an incident's life, each with a unique name so a leak of a name can be searched for in a body. */
export async function incidentWorld(ctx) {
  const unit = await createUnit(ctx.prisma, { kind: "WARD" });
  return {
    unit,
    reporter: await person(ctx, [], "Reporter"),
    reporter2: await person(ctx, [], "Reporter"),
    quality: await person(ctx, ["quality_team"], "Quality"),
    quality2: await person(ctx, ["quality_team"], "Quality"),
    investigator: await person(ctx, [], "Investigator"),
    owner: await person(ctx, [], "Owner"),
    owner2: await person(ctx, [], "Owner"),
    stranger: await person(ctx, [], "Stranger"),
  };
}

/** A staff member with a login whose staff record has exited (for the picker). */
export async function exitedStaff(ctx) {
  const u = await createStaffUser(ctx.prisma, { roles: [], staffStatus: "EXITED", fullName: `Exited ${tag()}` });
  return u;
}

const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
export { hoursAgo };

/** POST /quality/incidents as `who`; the incident view. Fails the test (throws) on anything but 201. */
export async function reportIncident(ctx, w, who, over = {}) {
  ctx.clock.set(new Date());
  const res = await who.browser.post(
    `${Q}/incidents`,
    { occurredAt: hoursAgo(1), unitId: w.unit.id, category: "PATIENT_FALL", description: "A patient slipped near the sink in the ward.", immediateAction: null, reporterHarm: "MILD", uhid: null, ...over },
    key(),
  );
  if (res.status !== 201) throw new Error(`report ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.incident;
}

/** Grades as `by` (quality.incident.manage). Returns the response (the caller checks). */
export function gradeIncident(ctx, by, incident, { harm = "MODERATE", category = "PATIENT_FALL", investigator, investigationDueOn = null } = {}) {
  ctx.clock.set(new Date());
  return by.browser.post(`${Q}/incidents/${incident.id}/grade`, { version: incident.version, harm, category, investigatorStaffId: investigator.staffId, investigationDueOn });
}

/** Reports then grades; the FULL view as `by` sees it. */
export async function gradedIncident(ctx, w, over = {}, { by = w.quality, investigator = w.investigator, reporter = w.reporter, grade = {} } = {}) {
  const r = await reportIncident(ctx, w, reporter, over);
  const res = await gradeIncident(ctx, by, r, { investigator, ...grade });
  if (res.status !== 200) throw new Error(`grade ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.incident;
}

/** Records findings as `by` (the investigator or the quality team). */
export function recordFindings(by, incident, over = {}) {
  return by.browser.post(`${Q}/incidents/${incident.id}/findings`, { version: incident.version, findings: "The floor was wet after cleaning and there was no sign.", contributingFactors: ["ENVIRONMENT"], ...over });
}

export const addAction = (by, incident, ownerStaffId, over = {}) =>
  by.browser.post(`${Q}/incidents/${incident.id}/actions`, { description: "Put a wet floor sign out after every cleaning.", ownerStaffId, dueOn: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10), ...over }, key());

/** Plants a column on an incident or an action as the owner with its guard off for this statement only (the services never allow the past). `set` is SQL: { investigation_due_on: "hospital_today() - 1" }. */
export async function plant(table, id, set) {
  const trigger = table === "qa_incident" ? "qa_incident_guard" : "qa_incident_action_guard";
  const sets = Object.entries(set).map(([c, e]) => `${c} = ${e}`).join(", ");
  await ownerExec(`DO $$ BEGIN ALTER TABLE ${table} DISABLE TRIGGER ${trigger}; UPDATE ${table} SET ${sets} WHERE id = '${id}'; ALTER TABLE ${table} ENABLE TRIGGER ${trigger}; END $$`);
}
