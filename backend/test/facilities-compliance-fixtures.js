// Fixtures for the licence and statutory duty tests (slice 33, part 3): the people (the administration head, an owner and a second holder of facilities.compliance.work who owns nothing, someone with no
// role, the quality team for reads), licences, terms and duties through the API, and back-dating as the owner with one guard off for that statement only (the services never write an old
// recorded time). Every file makes its own world: names of their own, so files of one worker never share a licence or a duty.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { loginAs, ownerExec } from "./helpers.js";
import { F, key } from "./facilities-asset-fixtures.js";
import { staffIdOf } from "./roster-fixtures.js";

export { F, key };
export const rnd = () => randomUUID().slice(0, 8).toUpperCase();
export const today = () => hospitalDate(new Date());

/**
 * { admin (admin_head: manage, read and work), owner (facilities_manager: reads, works on what they own), other (biomedical_engineer: the same permissions, owns nothing), plain (no role),
 *   quality (quality_team: reads), workOnly (a role made for the test that holds ONLY facilities.compliance.work) }, each login with its staff id as `staffId`.
 */
export async function complianceWorld(ctx) {
  const roleCode = `fac_work_only_${rnd().toLowerCase()}`;
  await ownerExec(
    `WITH r AS (INSERT INTO role (code, name) VALUES ($1, 'Compliance work only') RETURNING id)
     INSERT INTO role_permission (role_id, permission) SELECT r.id, 'facilities.compliance.work' FROM r`,
    [roleCode],
  );
  const [admin, owner, other, plain, quality, workOnly] = await Promise.all([
    loginAs(ctx, { roles: ["admin_head"] }),
    loginAs(ctx, { roles: ["facilities_manager"] }),
    loginAs(ctx, { roles: ["biomedical_engineer"] }),
    loginAs(ctx, { roles: [] }),
    loginAs(ctx, { roles: ["quality_team"] }),
    loginAs(ctx, { roles: [roleCode] }),
  ]);
  const w = { admin, owner, other, plain, quality, workOnly };
  for (const who of Object.values(w)) who.staffId = await staffIdOf(who.user.id);
  return w;
}

export const termBody = (over = {}) => ({ licenceNumber: `L-${rnd()}`, validFrom: "2020-01-01", validUntil: "2099-12-31", filedAt: "Admin office, cabinet 2, file L-14", ...over });

/** A licence made through the API by the admin (a name of its own): the LicenceDetail. Throws unless 201. */
export async function newLicence(w, over = {}, who = w.admin) {
  const body = { kind: "FIRE_SAFETY", name: `Fire safety ${rnd()}`, authority: "State Fire Service", ownerId: w.owner.staffId, ...over };
  const res = await who.browser.post(`${F}/licences`, body, key());
  if (res.status !== 201) throw new Error(`newLicence ${res.status} ${res.body?.code} ${JSON.stringify(res.body?.errors ?? "")}`);
  return res.body.licence;
}
/** A duty made through the API by the admin: the DutyDetail. Throws unless 201. */
export async function newDuty(w, over = {}, who = w.admin) {
  const body = { name: `Fire drill ${rnd()}`, kind: "DRILL", ownerId: w.owner.staffId, frequencyMonths: 3, mode: "FROM_DONE", firstDueOn: "2020-01-31", ...over };
  const res = await who.browser.post(`${F}/duties`, body, key());
  if (res.status !== 201) throw new Error(`newDuty ${res.status} ${res.body?.code} ${JSON.stringify(res.body?.errors ?? "")}`);
  return res.body.duty;
}

/** Sets one column of one row as the owner with the table's guard off for this statement (the services never write an old recorded time or due-set time). */
export async function backdate(table, guard, id, column, sqlValue) {
  await ownerExec(
    `DO $$ BEGIN
       ALTER TABLE ${table} DISABLE TRIGGER ${guard};
       UPDATE ${table} SET ${column} = ${sqlValue} WHERE id = '${id}';
       ALTER TABLE ${table} ENABLE TRIGGER ${guard};
     END $$`,
  );
}
