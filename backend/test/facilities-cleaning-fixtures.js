// Fixtures for the area cleaning tests (slice 33, part 1): the people of a cleaning round (two supervisors, housekeeping staff and nurses of two units, someone with no role, the quality team
// and the nursing superintendent for reads), areas and slots through the API, and rounds planted as the owner with the round guard off for that statement only (the services never make
// a round with a past due time, a done time of the past or a round of an earlier day that is not yet missed). Every file makes its own world: units and areas of their own.
import { randomUUID } from "node:crypto";
import { createUnit, loginAs, ownerExec } from "./helpers.js";
import { F, key } from "./facilities-asset-fixtures.js";
import { staffIdOf } from "./roster-fixtures.js";

export { F, key };
export const C = `${F}/cleaning`;
export const rnd = () => randomUUID().slice(0, 8).toUpperCase();

/**
 * { supervisor, supervisor2 (housekeeping_supervisor, hospital-wide), hk (housekeeping on `unit`), hkOther (on `unit2`), nurse (ward_nurse on `unit`), nurseOther (on `unit2`), plain (no role),
 *   quality (quality_team), nursingSup (nursing_superintendent), unit (a ward), unit2 (an ICU) }, each login with its staff id as `staffId`.
 */
export async function cleaningWorld(ctx) {
  const unit = await createUnit(ctx.prisma, { kind: "WARD" });
  const unit2 = await createUnit(ctx.prisma, { kind: "ICU" });
  const [supervisor, supervisor2, hk, hkOther, nurse, nurseOther, plain, quality, nursingSup] = await Promise.all([
    loginAs(ctx, { roles: ["housekeeping_supervisor"] }),
    loginAs(ctx, { roles: ["housekeeping_supervisor"] }),
    loginAs(ctx, { roles: ["housekeeping"], unitId: unit.id }),
    loginAs(ctx, { roles: ["housekeeping"], unitId: unit2.id }),
    loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id }),
    loginAs(ctx, { roles: ["ward_nurse"], unitId: unit2.id }),
    loginAs(ctx, { roles: [] }),
    loginAs(ctx, { roles: ["quality_team"] }),
    loginAs(ctx, { roles: ["nursing_superintendent"] }),
  ]);
  const w = { unit, unit2, supervisor, supervisor2, hk, hkOther, nurse, nurseOther, plain, quality, nursingSup };
  for (const who of [supervisor, supervisor2, hk, hkOther, nurse, nurseOther, plain, quality, nursingSup]) who.staffId = await staffIdOf(who.user.id);
  return w;
}

/** An area made through the API by the supervisor (a name of its own): the AreaDetail. Throws unless 201. */
export async function newArea(w, over = {}) {
  const res = await w.supervisor.browser.post(`${C}/areas`, { unitId: w.unit.id, name: `Bays ${rnd()}`, riskLevel: "MODERATE", ...over }, key());
  if (res.status !== 201) throw new Error(`newArea ${res.status} ${res.body?.code} ${JSON.stringify(res.body?.errors ?? "")}`);
  return res.body.area;
}
/** A slot made through the API: { slot, area }. Throws unless 201. */
export async function newSlot(w, area, over = {}) {
  const res = await w.supervisor.browser.post(`${C}/areas/${area.id}/slots`, { timeOfDay: "10:00", kind: "ROUTINE", ...over }, key());
  if (res.status !== 201) throw new Error(`newSlot ${res.status} ${res.body?.code}`);
  return res.body;
}

const sqlTime = (v) => (v instanceof Date ? `'${v.toISOString()}'::timestamptz` : v);
/**
 * Plants a round as the owner with the round guard off for this statement: for the area (and a slot of it, made here unless given), a day (SQL, default today), a due time (SQL or a Date, default
 * now), a window and any other columns { state, done_at, done_by_id, ... } (SQL expressions or ids as text in quotes). Returns the round id.
 */
export async function plantRound(w, { area, slotId = null, roundOn = "public.hospital_today()", dueAt = "now()", windowMinutes = 60, kind = "ROUTINE", columns = {} }) {
  let slot = slotId;
  if (slot === null && (kind === "ROUTINE" || kind === "DEEP")) {
    // A slot of its own, made inactive again at once so the area never reaches its 24 active slots however many rounds a test plants.
    const made = (await newSlot(w, area, { kind })).slot;
    const off = await w.supervisor.browser.patch(`${C}/slots/${made.id}`, { version: made.version, active: false });
    if (off.status !== 200) throw new Error(`plantRound: ${off.status} ${off.body?.code}`);
    slot = made.id;
  }
  const id = randomUUID();
  const cols = { id: `'${id}'`, slot_id: slot ? `'${slot}'` : "NULL", area_id: `'${area.id}'`, kind: `'${kind}'`, round_on: roundOn, due_at: sqlTime(dueAt), window_minutes: windowMinutes, ...columns };
  const names = Object.keys(cols).join(", ");
  const values = Object.values(cols).map(sqlTime).join(", ");
  await ownerExec(
    `DO $$ BEGIN
       ALTER TABLE fac_clean_round DISABLE TRIGGER fac_clean_round_guard;
       INSERT INTO fac_clean_round (${names}) VALUES (${values});
       ALTER TABLE fac_clean_round ENABLE TRIGGER fac_clean_round_guard;
     END $$`,
  );
  return id;
}

/** Sets columns of a round as the owner with the round guard off for this statement (set = { column: SQL expression }). */
export async function bendRound(roundId, set) {
  const sets = Object.entries(set).map(([c, e]) => `${c} = ${sqlTime(e)}`).join(", ");
  await ownerExec(
    `DO $$ BEGIN
       ALTER TABLE fac_clean_round DISABLE TRIGGER fac_clean_round_guard;
       UPDATE fac_clean_round SET ${sets} WHERE id = '${roundId}';
       ALTER TABLE fac_clean_round ENABLE TRIGGER fac_clean_round_guard;
     END $$`,
  );
}
/** Makes a slot start long ago (as the owner, the slot guard off for that statement), so the job can make its rounds for today. */
export async function startSlotsEarlier(areaId) {
  await ownerExec(
    `DO $$ BEGIN
       ALTER TABLE fac_clean_slot DISABLE TRIGGER fac_clean_slot_guard;
       UPDATE fac_clean_slot SET starts_on = public.hospital_today() - 30 WHERE area_id = '${areaId}';
       ALTER TABLE fac_clean_slot ENABLE TRIGGER fac_clean_slot_guard;
     END $$`,
  );
}
