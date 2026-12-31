// Fixtures for the biomedical waste tests (slice 33, part 2): the people of a collection and a handover (two waste in-charges, nurses of two units, housekeeping, someone with no role, the quality
// team for reads), entries and operators through the API, and rows planted as the owner with a guard off for that statement only (the services never make an entry with an old recorded time).
// Every file makes its own world: units of its own.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { createUnit, loginAs, ownerExec } from "./helpers.js";
import { F, key } from "./facilities-asset-fixtures.js";
import { staffIdOf } from "./roster-fixtures.js";

export { F, key };
export const W = `${F}/waste`;
export const rnd = () => randomUUID().slice(0, 8).toUpperCase();

/**
 * { incharge, incharge2 (waste_incharge, hospital-wide), nurse, nurse2 (ward_nurse on `unit`), nurseOther (ward_nurse on `unit2`), hk (housekeeping on `unit`), plain (no role), quality (quality_team),
 *   unit (a ward), unit2 (an ICU) }, each login with its staff id as `staffId`.
 */
export async function wasteWorld(ctx) {
  const unit = await createUnit(ctx.prisma, { kind: "WARD" });
  const unit2 = await createUnit(ctx.prisma, { kind: "ICU" });
  const [incharge, incharge2, nurse, nurse2, nurseOther, hk, plain, quality] = await Promise.all([
    loginAs(ctx, { roles: ["waste_incharge"] }),
    loginAs(ctx, { roles: ["waste_incharge"] }),
    loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id }),
    loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id }),
    loginAs(ctx, { roles: ["ward_nurse"], unitId: unit2.id }),
    loginAs(ctx, { roles: ["housekeeping"], unitId: unit.id }),
    loginAs(ctx, { roles: [] }),
    loginAs(ctx, { roles: ["quality_team"] }),
  ]);
  const w = { unit, unit2, incharge, incharge2, nurse, nurse2, nurseOther, hk, plain, quality };
  for (const who of [incharge, incharge2, nurse, nurse2, nurseOther, hk, plain, quality]) who.staffId = await staffIdOf(who.user.id);
  return w;
}

/** An entry recorded through the API (today, yellow, 2 bags, 2.5 kg unless given): the entry. Throws unless 201. */
export async function newEntry(w, over = {}, who = w.nurse) {
  const body = { unitId: w.unit.id, date: hospitalDate(new Date()), category: "YELLOW", bags: 2, weightKg: "2.5", ...over };
  const res = await who.browser.post(`${W}/entries`, body, key());
  if (res.status !== 201) throw new Error(`newEntry ${res.status} ${res.body?.code} ${JSON.stringify(res.body?.errors ?? "")}`);
  return res.body.entry;
}
/** An operator made through the API by the in-charge, authorised until `until` (YYYY-MM-DD). Throws unless 201. */
export async function newOperator(w, until, over = {}) {
  const res = await w.incharge.browser.post(`${W}/operators`, { name: `Operator ${rnd()}`, authorisationNo: `AUTH-${rnd()}`, authorisedUntil: until, ...over }, key());
  if (res.status !== 201) throw new Error(`newOperator ${res.status} ${res.body?.code}`);
  return res.body.operator;
}
/** Hands over everything waiting (the in-charge, to a fresh operator): clears what earlier files of the worker left, so a test sees only its own entries. 409 handover_empty is fine. */
export async function flushWaiting(w, until) {
  const op = await newOperator(w, until);
  const res = await w.incharge.browser.post(`${W}/handovers`, { operatorId: op.id, vehicleNo: "FLUSH-0001", collectorName: "Flush Collector" }, key());
  if (![201, 409].includes(res.status)) throw new Error(`flushWaiting ${res.status} ${res.body?.code}`);
}

const sqlTime = (v) => (v instanceof Date ? `'${v.toISOString()}'::timestamptz` : v);
/**
 * Plants an entry as the owner with the entry guard off for this statement (a recorded time of the past or the future, a date of any day, a handover): for the unit, recorded by the staff member.
 * columns = SQL expressions (or Dates) for any column. Returns the entry id.
 */
export async function plantEntry({ unitId, staffId, date = "public.hospital_today()", category = "YELLOW", bags = 1, grams = 1000, recordedAt = "now()", columns = {} }) {
  const id = randomUUID();
  const cols = { id: `'${id}'`, unit_id: `'${unitId}'`, entry_date: date, category: `'${category}'`, bags, grams, recorded_at: recordedAt, recorded_by_id: `'${staffId}'`, ...columns };
  const names = Object.keys(cols).join(", ");
  const values = Object.values(cols).map(sqlTime).join(", ");
  await ownerExec(
    `DO $$ BEGIN
       ALTER TABLE fac_waste_entry DISABLE TRIGGER fac_waste_entry_guard;
       INSERT INTO fac_waste_entry (${names}) VALUES (${values});
       ALTER TABLE fac_waste_entry ENABLE TRIGGER fac_waste_entry_guard;
     END $$`,
  );
  return id;
}
