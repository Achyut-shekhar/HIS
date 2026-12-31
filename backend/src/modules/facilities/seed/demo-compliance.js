// The housekeeping, biomedical waste, licence and statutory duty cases of slice 33 (E8): HK-A to HK-D, BW-A to BW-E, LC-A to LC-F and SD-A to SD-D. Only the demo seed (src/demo-seed.js) calls this, after the
// people exist (hr/seed/demo-compliance-staff.js), after slice 32's assets and after the platform seed made the roles. Everything goes through the real services as the person the workflow names: the
// housekeeping supervisor makes the areas and slots and inspects, the housekeeping staff member does the rounds, a ward nurse asks for an extra cleaning and records bags, the waste in-charge keeps the
// operators and the handover, the administration head keeps the licences and duties. What no service allows is planted, as the database owner (env.MIGRATION_DATABASE_URL, the guard of that table off for
// those statements only), and each is skipped with a reason without that connection:
//   - a slot made today starts tomorrow: the slots of HK-A, HK-B and HK-D are given an earlier first day, and the rounds of the days before today (which only the job makes, for its own day, and for every slot
//     of the hospital) are made for these areas alone, in the job's own words (the same columns and due instants);
//   - a round done on time: the done instant is moved to ten minutes after the round was due (the service stamps the real clock);
//   - HK-B's Missed round and the alerts are made by the jobs' own handlers (facilities.cleaning_rounds and facilities.compliance_alerts), never written directly. Both run for the database's own date;
//   - bags recorded yesterday or two days ago (BW-B, BW-C): recorded as today's, then dated back;
//   - a licence or duty "added long ago" (so an alert is due): the recorded instant of its term, or the instant its due date was set, is moved back.
// The jobs run once at the end of every run; they are the real jobs, so on a database that holds other areas and licences they also catch those up, as the worker would at 00:05 and 00:20.
//
//   HK-A  ICU "Patient bays" (High): routine rounds every 4 hours, deep cleaning on Sundays; of today's rounds before now one done and passed, one done and failed with its redo round, the rest due
//   HK-B  medical ward "Toilets" (Moderate, three a day): yesterday's rounds, two done and one Missed by the job
//   HK-C  an urgent extra cleaning asked for by the medical ward's nurse, due
//   HK-D  HDU "Corridor and nursing station": seven days of history (on time, late, inspected, missed) so Cleaning compliance has numbers
//   BW-A  today's bags of four units in all four categories
//   BW-B  yesterday's bags handed over to an operator whose own weight is within 5%
//   BW-C  one entry waiting more than 48 hours (planted)
//   BW-D  an operator whose authorisation has ended (a handover to it is refused)
//   BW-E  a corrected entry (voided with a reason, and its replacement)
//   LC-A  the fire safety certificate, due for renewal in 45 days, with its alert
//   LC-B  the biomedical waste authorisation with a renewal started
//   LC-C  a radiation licence linked to the CT scanner asset
//   LC-D  a drug licence that expired 3 days ago
//   LC-E  the clinical establishment registration, renewed last month (two terms)
//   LC-F  a licence with no expiry
//   SD-A  a fire drill every 3 months, overdue by 10 days
//   SD-B  the generator's annual inspection, linked to the generator asset, due in 20 days
//   SD-C  an annual return in fixed-date mode
//   SD-D  a monthly water test done 5 days ago
//
// Every case finds its own rows (an area by its unit and name, an operator by its authorisation number, bags by unit, category, count, weight and recorder, a licence or a duty by its name) and does only what
// is missing, so a second run adds nothing, a run on a later day (or the last day of a month, or a Sunday) and a run on a database without any of it do the rest. A case that cannot be made says why and the
// others go on. The operator, authority, licence and vehicle numbers are invented and plainly not real.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { addDays, addYears, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import {
  createAreaRequest,
  createDutyRequest,
  createHandoverRequest,
  createLicenceRequest,
  createOperatorRequest,
  createSlotRequest,
  createWasteEntryRequest,
  correctWasteEntryRequest,
  doneRoundRequest,
  extraRequest,
  inspectRoundRequest,
  operatorWeightRequest,
  recordDutyDoneRequest,
  recordTermRequest,
  startRenewalRequest,
  roundOpensAt,
} from "@his/shared/contracts/facilities-compliance";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { loadCaller } from "../internal/facilities-common.js";
import { AREA_SCOPE, EXTRA_SCOPE, SLOT_SCOPE, askForExtra, createArea, createSlot, doneRound, inspectRound } from "../features/cleaning/cleaning.service.js";
import { cleaningRoundsJob } from "../features/cleaning/cleaning.job.js";
import { CORRECTION_SCOPE, ENTRY_SCOPE, HANDOVER_SCOPE, OPERATOR_SCOPE, addOperatorWeight, correctEntry, createEntry, createHandover, createOperator } from "../features/waste/waste.service.js";
import { LICENCE_SCOPE, RENEWAL_SCOPE, TERM_SCOPE, createLicence, recordTerm, startRenewal } from "../features/compliance/licences.service.js";
import { DONE_SCOPE, DUTY_SCOPE, createDuty, recordDone } from "../features/compliance/duties.service.js";
import { complianceAlertsJob } from "../features/compliance/compliance.job.js";

const PEOPLE = {
  supervisor: "dharmendra.negi",
  housekeeper: "sunita.bhatt",
  head: "mahesh.joshi",
  incharge: "kamal.semwal",
  wardNurse: "pushpa.bisht",
  icuNurse: "lalita.rawat",
  manager: "harish.kandpal",
  engineer: "ruchi.dhyani",
};
const QUIET = { info() {}, warn() {}, error() {}, debug() {} };
const MS_HOUR = 3_600_000;
const CASES = ["HK-A", "HK-B", "HK-C", "HK-D", "BW-A", "BW-B", "BW-C", "BW-D", "BW-E", "LC-A", "LC-B", "LC-C", "LC-D", "LC-E", "LC-F", "SD-A", "SD-B", "SD-C", "SD-D"];

const idemOf = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const ctxOf = (a) => ({ userId: a.userId, sessionId: null, requestId: null });
const every = (times, kind = "ROUTINE") => times.map((timeOfDay) => ({ timeOfDay, kind, weekdayMask: 127 }));

/** The login as the facilities services take it: its auth-like permissions and the caller (permissions, live hospital-wide roles). */
async function actorOf(prisma, username, at) {
  const user = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
  if (!user || !user.staffId) return null;
  const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: user.id, staffId: user.staffId }, at));
  const auth = { userId: user.id, staffId: user.staffId, permissions };
  return { userId: user.id, staffId: user.staffId, ctx: ctxOf(auth), caller: await loadCaller(prisma, { auth }) };
}

// ---- Housekeeping: the areas. history = the days before today that get rounds (so Cleaning compliance has numbers).
const AREAS = Object.freeze([
  {
    key: "HK-A",
    unit: "ICU",
    name: "Patient bays",
    riskLevel: "HIGH",
    history: 0,
    slots: [...every(["00:00", "04:00", "08:00", "12:00", "16:00", "20:00"]), { timeOfDay: "06:00", kind: "DEEP", weekdayMask: 64 }], // bit 6 is Sunday
  },
  { key: "HK-B", unit: "WARD-MED", name: "Toilets", riskLevel: "MODERATE", history: 1, slots: every(["07:00", "13:00", "19:00"]) },
  { key: "HK-D", unit: "HDU", name: "Corridor and nursing station", riskLevel: "MODERATE", history: 7, slots: every(["08:00", "16:00"]) },
]);
const FAIL_REASON = "The floor near bay 3 was still wet and the waste bin had not been emptied";
const EXTRA_REASON = "Body fluid spill on the floor near bed 6 of the medical ward; clean and disinfect it";

// ---- Biomedical waste.
const OPERATOR_A = { name: "Riverside Waste Treatment Operator", authorisationNo: "AUTH-000101", untilDays: 365 };
const OPERATOR_B = { name: "Old Quarry Waste Treatment Operator", authorisationNo: "AUTH-000102", untilDays: -20 }; // authorisation ended 20 days ago
const BAGS_TODAY = Object.freeze([
  { unit: "ICU", by: "icuNurse", category: "YELLOW", bags: 6, kg: "14.250", grams: 14250 },
  { unit: "HDU", by: "icuNurse", category: "RED", bags: 2, kg: "3.100", grams: 3100 },
  { unit: "WARD-MED", by: "wardNurse", category: "WHITE", bags: 1, kg: "0.850", grams: 850 },
  { unit: "WARD-MED", by: "wardNurse", category: "YELLOW", bags: 4, kg: "9.800", grams: 9800 },
  { unit: "WARD-ORTHO", by: "wardNurse", category: "BLUE", bags: 2, kg: "4.600", grams: 4600 },
]);
const BAGS_YESTERDAY = Object.freeze([
  { unit: "ICU", by: "icuNurse", category: "YELLOW", bags: 5, kg: "11.800", grams: 11800 },
  { unit: "ICU", by: "icuNurse", category: "RED", bags: 1, kg: "1.700", grams: 1700 },
  { unit: "WARD-MED", by: "wardNurse", category: "YELLOW", bags: 3, kg: "7.300", grams: 7300 },
  { unit: "HDU", by: "icuNurse", category: "WHITE", bags: 2, kg: "1.500", grams: 1500 },
]); // 22.300 kg in all; the operator weighs 22.700 kg (1.8% more)
const OPERATOR_KG = "22.700";
const BAGS_OLD = { unit: "WARD-ORTHO", by: "wardNurse", category: "YELLOW", bags: 3, kg: "6.900", grams: 6900 }; // waiting more than 48 hours
const BAGS_WRONG = { unit: "WARD-ORTHO", by: "wardNurse", category: "RED", bags: 2, kg: "2.400", grams: 2400 }; // entered wrongly...
const BAGS_RIGHT = { category: "RED", bags: 3, kg: "3.600" }; // ...and corrected
const CORRECTION_REASON = "The bags were counted before the third one was tied; the count and weight are corrected";

const owner = (env) => Boolean(env?.MIGRATION_DATABASE_URL);

/** Seeds the cases. Returns { skipped: true, reason } or { cases: { "HK-A": "created" | "kept" | "skipped: why", ... } }. */
export async function seedDemoCompliance(prisma, { now = () => new Date(), env = {} } = {}) {
  const at = now();
  const people = {};
  for (const [role, username] of Object.entries(PEOPLE)) {
    people[role] = await actorOf(prisma, username, at);
    if (people[role] === null) return { skipped: true, reason: `NO_LOGIN_${role.toUpperCase()}` };
  }
  const canPlant = owner(env);
  const units = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM unit`).map((u) => [u.code, u.id]));
  const made = new Set();
  const skipped = new Map();
  const skip = (key, reason) => {
    if (!skipped.has(key)) skipped.set(key, reason);
  };
  // The database's own date (the guards and the jobs read it): the same as the app's day on a real run.
  const [{ day: dbToday }] = await prisma.$queryRaw`SELECT hospital_today()::text AS day`;
  const today = hospitalDate(at);

  const ownerClient = async (fn) => {
    const client = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
    await client.connect();
    try {
      await client.query("SELECT set_config('app.user_id', $1, false)", [SYSTEM_USER_ID]);
      await fn(client);
    } finally {
      await client.end();
    }
  };
  /** Runs `fn(client)` with the named triggers off, then on again (the same session; nothing else runs in it). */
  const planted = (triggers, fn) =>
    ownerClient(async (client) => {
      for (const [table, trigger] of triggers) await client.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
      try {
        await fn(client);
      } finally {
        for (const [table, trigger] of triggers.toReversed()) await client.query(`ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`);
      }
    });
  const runJob = (job) => job().handler({ date: dbToday, logger: QUIET, prisma, now: () => now(), checkpoint: async () => {}, withTx: (fn) => withTx(prisma, { userId: SYSTEM_USER_ID }, fn, { timeoutMs: 60_000 }) });

  // ================= Housekeeping =================
  const areaIds = new Map(); // key -> id
  const slotsOf = (areaId) => prisma.$queryRaw`SELECT id::text AS id FROM fac_clean_slot WHERE area_id = ${areaId}::uuid`;
  const roundCount = async (areaId) => (await prisma.$queryRaw`SELECT count(*)::int AS n FROM fac_clean_round WHERE area_id = ${areaId}::uuid AND kind IN ('ROUTINE', 'DEEP')`)[0].n; // an extra cleaning is not the schedule's
  const roundsOf = (areaId, from, to) =>
    prisma.$queryRaw`SELECT id::text AS id, state::text AS state, kind::text AS kind, due_at AS "dueAt", round_on::text AS "roundOn" FROM fac_clean_round WHERE area_id = ${areaId}::uuid AND round_on BETWEEN ${from}::date AND ${to}::date ORDER BY due_at, id`;
  const sup = people.supervisor;
  const crew = people.housekeeper;

  for (const spec of AREAS) {
    if (!units.has(spec.unit)) {
      skip(spec.key, `NO_UNIT_${spec.unit}`);
      continue;
    }
    let [area] = await prisma.$queryRaw`SELECT id::text AS id FROM fac_clean_area WHERE unit_id = ${units.get(spec.unit)}::uuid AND lower(btrim(name)) = ${spec.name.toLowerCase()}`;
    if (!area) {
      const body = createAreaRequest.parse({ unitId: units.get(spec.unit), name: spec.name, riskLevel: spec.riskLevel });
      const out = await createArea({ prisma, ctx: sup.ctx, idem: idemOf(AREA_SCOPE, body), body });
      area = { id: out.area.id };
      made.add(spec.key);
    }
    areaIds.set(spec.key, area.id);
    if ((await slotsOf(area.id)).length === 0) {
      for (const slot of spec.slots) {
        const body = createSlotRequest.parse(slot);
        await createSlot({ prisma, ctx: sup.ctx, idem: idemOf(SLOT_SCOPE, { areaId: area.id, ...body }), areaId: area.id, body });
      }
      made.add(spec.key);
    }
  }

  // The days before today (and today itself) of an area that has no round yet.
  const histories = new Map(); // key -> the rounds made for the days before today
  for (const spec of AREAS) {
    const areaId = areaIds.get(spec.key);
    if (!areaId || (await roundCount(areaId)) > 0) continue;
    if (!canPlant) {
      skip(spec.key, "NO_OWNER_CONNECTION");
      continue;
    }
    const first = addDays(dbToday, -spec.history);
    await planted([["fac_clean_slot", "fac_clean_slot_guard"]], (client) => client.query("UPDATE fac_clean_slot SET starts_on = $2::date WHERE area_id = $1::uuid AND starts_on > $2::date", [areaId, first]));
    if (spec.history > 0) {
      // The rounds of each earlier day, as the job makes them (one per slot and day; the same due instants), for this area only.
      await ownerClient((client) =>
        client.query(
          `INSERT INTO fac_clean_round (slot_id, area_id, kind, round_on, due_at, window_minutes)
           SELECT s.id, s.area_id, s.kind::text::fac_clean_round_kind, g.d::date, (g.d::date::timestamp + s.time_of_day::time) AT TIME ZONE 'Asia/Kolkata', s.window_minutes
             FROM fac_clean_slot s CROSS JOIN generate_series($2::date, $3::date, interval '1 day') AS g(d)
            WHERE s.area_id = $1::uuid AND s.active AND s.starts_on <= g.d::date AND (s.weekday_mask & (1 << (extract(isodow FROM g.d)::int - 1))) <> 0
           ON CONFLICT (slot_id, round_on) DO NOTHING`,
          [areaId, first, addDays(dbToday, -1)],
        ),
      );
      histories.set(spec.key, await roundsOf(areaId, first, addDays(dbToday, -1)));
    }
    made.add(spec.key);
  }

  const doneBy = (id) => doneRound({ prisma, ctx: crew.ctx, caller: crew.caller, id, body: doneRoundRequest.parse({ note: null }), now });
  const inspectBy = (id, result, reason = null) => inspectRound({ prisma, ctx: sup.ctx, caller: sup.caller, id, body: inspectRoundRequest.parse({ result, reason }), now });
  const onTime = (id) => planted([["fac_clean_round", "fac_clean_round_guard"]], (client) => client.query("UPDATE fac_clean_round SET done_at = due_at + interval '10 minutes' WHERE id = $1::uuid", [id]));

  // HK-B: yesterday's rounds: the first passed, the second done and waiting for inspection, the third left for the job.
  const yesterday = histories.get("HK-B");
  if (yesterday) {
    for (const [i, round] of yesterday.slice(0, 2).entries()) {
      await doneBy(round.id);
      await onTime(round.id);
      if (i === 0) await inspectBy(round.id, "PASS");
    }
  }
  // HK-D: a week: two rounds left for the job (Missed: the 4th and the 11th), two done late (the 6th and the 13th), the rest done on time and every second one inspected.
  const week = histories.get("HK-D");
  if (week) {
    for (const [i, round] of week.entries()) {
      if (i % 7 === 3) continue;
      await doneBy(round.id);
      if (i !== 5 && i !== 12) await onTime(round.id);
      if (i % 2 === 0) await inspectBy(round.id, "PASS");
    }
  }

  // The job for today (the rounds of every slot that has started, and Missed for the earlier days' rounds still due: HK-B's third round and HK-D's two).
  await runJob(cleaningRoundsJob);

  // HK-A: of today's routine rounds that are open (from 30 minutes before they are due), one passed and one failed with its redo round.
  const bays = areaIds.get("HK-A");
  if (bays && canPlant) {
    const state = async (s) => (await prisma.$queryRaw`SELECT count(*)::int AS n FROM fac_clean_round WHERE area_id = ${bays}::uuid AND state = ${s}::fac_clean_round_state`)[0].n;
    const nextOpen = async () => {
      const open = (await roundsOf(bays, dbToday, dbToday)).filter((r) => r.state === "DUE" && r.kind === "ROUTINE" && Date.parse(roundOpensAt(r.dueAt.toISOString())) <= at.getTime());
      return open[0] ?? null;
    };
    if ((await state("PASSED")) === 0) {
      const round = await nextOpen();
      if (round) {
        await doneBy(round.id);
        await inspectBy(round.id, "PASS");
        made.add("HK-A");
      } else skip("HK-A", "NO_ROUND_OPEN_YET");
    }
    if ((await state("FAILED")) === 0) {
      const round = await nextOpen();
      if (round) {
        await doneBy(round.id);
        await inspectBy(round.id, "FAIL", FAIL_REASON);
        made.add("HK-A");
      } else skip("HK-A", "NO_ROUND_OPEN_YET");
    }
  }

  // HK-C: an urgent extra cleaning of the toilets, asked for by the medical ward's nurse.
  const toilets = areaIds.get("HK-B");
  if (!toilets) skip("HK-C", "NO_AREA_TOILETS");
  else {
    const [found] = await prisma.$queryRaw`SELECT id::text AS id FROM fac_clean_round WHERE area_id = ${toilets}::uuid AND kind = 'EXTRA' AND request_reason = ${EXTRA_REASON}`;
    if (!found) {
      const nurse = people.wardNurse;
      const body = extraRequest.parse({ unitId: units.get("WARD-MED"), areaId: toilets, urgency: "URGENT", reason: EXTRA_REASON });
      await askForExtra({ prisma, ctx: nurse.ctx, caller: nurse.caller, idem: idemOf(EXTRA_SCOPE, body), body, now });
      made.add("HK-C");
    }
  }

  // ================= Biomedical waste =================
  const incharge = people.incharge;
  const operatorOf = async (spec) => (await prisma.$queryRaw`SELECT id::text AS id FROM fac_waste_operator WHERE lower(btrim(authorisation_no)) = ${spec.authorisationNo.toLowerCase()}`)[0] ?? null;
  const operators = {};
  for (const [key, spec, label] of [["a", OPERATOR_A, "BW-B"], ["b", OPERATOR_B, "BW-D"]]) {
    operators[key] = await operatorOf(spec);
    if (!operators[key]) {
      const body = createOperatorRequest.parse({ name: spec.name, authorisationNo: spec.authorisationNo, authorisedUntil: addDays(today, spec.untilDays) });
      const out = await createOperator({ prisma, ctx: incharge.ctx, idem: idemOf(OPERATOR_SCOPE, body), body });
      operators[key] = { id: out.operator.id };
      if (label === "BW-D") made.add("BW-D");
    }
  }

  const bagsRow = async (spec) =>
    (await prisma.$queryRaw`
      SELECT e.id::text AS id, e.handover_id::text AS "handoverId", e.voided_at AS "voidedAt"
        FROM fac_waste_entry e
       WHERE e.unit_id = ${units.get(spec.unit)}::uuid AND e.category = ${spec.category}::fac_waste_category AND e.bags = ${spec.bags}::int AND e.grams = ${spec.grams}::int
         AND e.recorded_by_id = ${people[spec.by].staffId}::uuid AND e.replaces_id IS NULL AND (e.voided_at IS NULL OR e.void_reason IS NOT NULL)
       ORDER BY e.recorded_at LIMIT 1`)[0] ?? null;
  const record = async (spec, date) => {
    const who = people[spec.by];
    const body = createWasteEntryRequest.parse({ unitId: units.get(spec.unit), date, category: spec.category, bags: spec.bags, weightKg: spec.kg });
    const out = await createEntry({ prisma, ctx: who.ctx, caller: who.caller, idem: idemOf(ENTRY_SCOPE, body), body, now });
    return out.entry.id;
  };
  const plantEntry = (id, instant) =>
    planted([["fac_waste_entry", "fac_waste_entry_guard"]], (client) =>
      client.query("UPDATE fac_waste_entry SET recorded_at = $2::timestamptz, entry_date = $3::date WHERE id = $1::uuid", [id, instant.toISOString(), hospitalDate(instant)]),
    );
  const unitsKnown = (specs) => specs.every((s) => units.has(s.unit));

  // BW-B: yesterday's bags, handed over. A handover takes every bag waiting, so it is made only while nothing else waits (this case's bags come first).
  const [handedOver] = await prisma.$queryRaw`SELECT id::text AS id, operator_grams AS "operatorGrams" FROM fac_waste_handover WHERE operator_id = ${operators.a.id}::uuid ORDER BY handed_over_at LIMIT 1`;
  if (handedOver) {
    if (handedOver.operatorGrams === null) {
      await addOperatorWeight({ prisma, ctx: incharge.ctx, caller: incharge.caller, id: handedOver.id, body: operatorWeightRequest.parse({ weightKg: OPERATOR_KG }) });
      made.add("BW-B");
    }
  } else if (!canPlant) skip("BW-B", "NO_OWNER_CONNECTION");
  else if (!unitsKnown(BAGS_YESTERDAY)) skip("BW-B", "NO_UNIT");
  else {
    const rows = await Promise.all(BAGS_YESTERDAY.map(bagsRow));
    // Every bag waiting must be one of this seed's: the others of this seed (today's, the old ones, the corrected one) are left out of the handover with a reason, which is what the in-charge does when a bag
    // is recorded after the vehicle is loaded; a bag of anyone else would go on the handover, so the case is skipped then.
    const keyOf = (unit, category, bags, grams, by) => [unit, category, bags, grams, by].join("|");
    const keyOfSpec = (spec) => keyOf(spec.unit, spec.category, spec.bags, spec.grams, PEOPLE[spec.by]);
    const mineKeys = new Set(BAGS_YESTERDAY.map(keyOfSpec));
    const seedKeys = new Set([...BAGS_TODAY, BAGS_OLD, BAGS_WRONG].map(keyOfSpec).concat(keyOf(BAGS_WRONG.unit, BAGS_RIGHT.category, BAGS_RIGHT.bags, 3600, PEOPLE[BAGS_WRONG.by])));
    const waitingNow = await prisma.$queryRaw`
      SELECT e.id::text AS id, u.code AS unit, e.category::text AS category, e.bags, e.grams, (SELECT username FROM app_user WHERE staff_id = e.recorded_by_id) AS "by"
        FROM fac_waste_entry e JOIN unit u ON u.id = e.unit_id WHERE e.handover_id IS NULL AND e.voided_at IS NULL ORDER BY e.id`;
    const keyed = waitingNow.map((w) => ({ id: w.id, key: keyOf(w.unit, w.category, w.bags, w.grams, w.by) }));
    if (keyed.some((w) => !mineKeys.has(w.key) && !seedKeys.has(w.key))) skip("BW-B", "OTHER_BAGS_WAITING");
    else {
      const evening = new Date(startOfHospitalDay(addDays(today, -1)).getTime() + 17 * MS_HOUR);
      for (const [i, spec] of BAGS_YESTERDAY.entries()) {
        if (rows[i]) continue;
        await plantEntry(await record(spec, today), evening);
      }
      const leftOut = keyed.filter((w) => !mineKeys.has(w.key)).map((w) => ({ entryId: w.id, reason: "Recorded after the collection vehicle was loaded" }));
      const body = createHandoverRequest.parse({ operatorId: operators.a.id, vehicleNo: "UK-00-AA-0001", collectorName: "Collector of the treatment vehicle", manifestNo: "MANIFEST-000001", leftOut });
      const out = await createHandover({ prisma, ctx: incharge.ctx, caller: incharge.caller, idem: idemOf(HANDOVER_SCOPE, body), body });
      await addOperatorWeight({ prisma, ctx: incharge.ctx, caller: incharge.caller, id: out.handover.id, body: operatorWeightRequest.parse({ weightKg: OPERATOR_KG }) });
      made.add("BW-B");
    }
  }

  // BW-A: today's bags.
  if (!unitsKnown(BAGS_TODAY)) skip("BW-A", "NO_UNIT");
  else {
    for (const spec of BAGS_TODAY) {
      if (await bagsRow(spec)) continue;
      await record(spec, today);
      made.add("BW-A");
    }
  }
  // BW-C: bags that have waited more than 48 hours.
  if (!units.has(BAGS_OLD.unit)) skip("BW-C", "NO_UNIT");
  else if (!(await bagsRow(BAGS_OLD))) {
    if (!canPlant) skip("BW-C", "NO_OWNER_CONNECTION");
    else {
      await plantEntry(await record(BAGS_OLD, today), new Date(at.getTime() - 50 * MS_HOUR));
      made.add("BW-C");
    }
  }
  // BW-E: bags entered wrongly, then corrected by the person who entered them.
  if (!units.has(BAGS_WRONG.unit)) skip("BW-E", "NO_UNIT");
  else {
    const [voided] = await prisma.$queryRaw`
      SELECT id::text AS id FROM fac_waste_entry WHERE unit_id = ${units.get(BAGS_WRONG.unit)}::uuid AND category = ${BAGS_WRONG.category}::fac_waste_category AND grams = ${BAGS_WRONG.grams}::int
         AND void_reason = ${CORRECTION_REASON}`;
    if (!voided) {
      const wrong = (await bagsRow(BAGS_WRONG)) ?? { id: await record(BAGS_WRONG, today) };
      const who = people[BAGS_WRONG.by];
      const body = correctWasteEntryRequest.parse({ reason: CORRECTION_REASON, category: BAGS_RIGHT.category, bags: BAGS_RIGHT.bags, weightKg: BAGS_RIGHT.kg });
      await correctEntry({ prisma, ctx: who.ctx, caller: who.caller, idem: idemOf(CORRECTION_SCOPE, { id: wrong.id, ...body }), id: wrong.id, body, now });
      made.add("BW-E");
    }
  }

  // ================= Licences and statutory duties =================
  const head = people.head;
  const oneOf = async (table, name) => (await prisma.$queryRawUnsafe(`SELECT id::text AS id FROM ${table} WHERE name = $1 LIMIT 1`, name))[0] ?? null;
  const assetOf = async (make, serial) => (await prisma.$queryRaw`SELECT id::text AS id FROM fac_asset WHERE make = ${make} AND serial_number = ${serial} AND status <> 'RETIRED'`)[0]?.id ?? null;
  const longAgo = (days) => new Date(at.getTime() - days * 24 * MS_HOUR);
  const plantTerms = (licenceId, instant) =>
    planted([["fac_licence_term", "fac_licence_term_guard"]], (client) => client.query("UPDATE fac_licence_term SET recorded_at = $2::timestamptz WHERE licence_id = $1::uuid", [licenceId, instant.toISOString()]));
  const plantDue = (dutyId, instant) =>
    planted([["fac_statutory_duty", "fac_statutory_duty_guard"]], (client) => client.query("UPDATE fac_statutory_duty SET due_set_at = $2::timestamptz WHERE id = $1::uuid", [dutyId, instant.toISOString()]));
  const term = (number, from, until, filedAt) => ({ licenceNumber: number, validFrom: from, validUntil: until, noExpiryReason: null, filedAt });
  const FILED = "Administration office, cabinet 2, file";
  // A licence or duty made without the owner connection (so not yet "added long ago") and found again with it: its past is planted then (within two hours of its making).
  const justMade = (instant) => instant !== null && instant.getTime() > at.getTime() - 2 * MS_HOUR;
  const termInstant = async (licenceId) => (await prisma.$queryRaw`SELECT max(recorded_at) AS at FROM fac_licence_term WHERE licence_id = ${licenceId}::uuid`)[0].at;
  const dueInstant = async (dutyId) => (await prisma.$queryRaw`SELECT due_set_at AS at FROM fac_statutory_duty WHERE id = ${dutyId}::uuid`)[0].at;

  const licences = [
    // key, kind, name, authority, owner, lead, first term, addedDaysAgo (so its alerts are due), the asset it is linked to
    { key: "LC-A", kind: "FIRE_SAFETY", name: "Fire safety certificate", authority: "District fire office", owner: head, lead: 90, term: term("FIRE-CERT-000001", addDays(addYears(addDays(today, 45), -3), 1), addDays(today, 45), `${FILED} L-01`), added: 100 },
    { key: "LC-B", kind: "BIOMEDICAL_WASTE", name: "Biomedical waste authorisation", authority: "State pollution control board", owner: head, lead: 90, term: term("BMW-AUTH-000001", addDays(addYears(addDays(today, 60), -5), 1), addDays(today, 60), `${FILED} L-02`), added: 200, renewal: { appliedOn: addDays(today, -10), applicationRef: "APPLICATION-000001" } },
    { key: "LC-C", kind: "RADIATION", name: "Radiation licence, CT scanner", authority: "Atomic energy regulatory board", owner: people.engineer, lead: 90, term: term("RAD-LIC-000001", addDays(addYears(addDays(today, 300), -5), 1), addDays(today, 300), `${FILED} L-03`), asset: ["Siemens", "SM-SGT-6603"], added: 60 },
    { key: "LC-D", kind: "DRUG", name: "Drug licence, pharmacy", authority: "State drug control department", owner: head, lead: 60, term: term("DRUG-LIC-000001", addDays(addYears(addDays(today, -3), -5), 1), addDays(today, -3), `${FILED} L-04`), added: 400 },
    { key: "LC-F", kind: "LIFT", name: "Lift installation certificate", authority: "Electrical inspectorate", owner: head, lead: 90, term: { ...term("LIFT-CERT-000001", addYears(today, -4), null, `${FILED} L-06`), noExpiryReason: "Issued once for the installation and valid until the authority withdraws it" }, added: 0 },
  ];
  for (const spec of licences) {
    const existing = await oneOf("fac_licence", spec.name);
    if (existing) {
      if (spec.added > 0 && canPlant && justMade(await termInstant(existing.id))) {
        await plantTerms(existing.id, longAgo(spec.added));
        made.add(spec.key);
      }
      continue;
    }
    let assetId = null;
    if (spec.asset) {
      assetId = await assetOf(...spec.asset);
      if (!assetId) {
        skip(spec.key, "NO_ASSET");
        continue;
      }
    }
    const body = createLicenceRequest.parse({ kind: spec.kind, name: spec.name, authority: spec.authority, assetId, ownerId: spec.owner.staffId, renewalLeadDays: spec.lead, firstTerm: spec.term });
    const out = await createLicence({ prisma, ctx: head.ctx, caller: head.caller, idem: idemOf(LICENCE_SCOPE, body), body, now });
    if (spec.renewal) {
      const renewal = startRenewalRequest.parse({ ...spec.renewal, note: null });
      await startRenewal({ prisma, ctx: head.ctx, caller: head.caller, idem: idemOf(RENEWAL_SCOPE, { id: out.licence.id, ...renewal }), id: out.licence.id, body: renewal, now });
    }
    if (spec.added > 0) {
      if (canPlant) await plantTerms(out.licence.id, longAgo(spec.added));
      else skip(spec.key, "NO_OWNER_CONNECTION"); // the licence exists; only its alert, which needs it added long ago, is missing
    }
    made.add(spec.key);
  }

  // LC-E: the clinical establishment registration, renewed last month: the old term, a renewal started and the new term recorded.
  const registration = "Clinical establishment registration";
  const plantRegistration = (id) =>
    planted([["fac_licence_term", "fac_licence_term_guard"], ["fac_licence_renewal", "fac_licence_renewal_guard"]], async (client) => {
      await client.query("UPDATE fac_licence_term SET recorded_at = $2::timestamptz WHERE licence_id = $1::uuid AND licence_number = 'CE-REG-000001'", [id, longAgo(1900).toISOString()]);
      await client.query("UPDATE fac_licence_term SET recorded_at = $2::timestamptz WHERE licence_id = $1::uuid AND licence_number = 'CE-REG-000002'", [id, longAgo(33).toISOString()]);
      await client.query("UPDATE fac_licence_renewal SET started_at = $2::timestamptz, closed_at = $3::timestamptz WHERE licence_id = $1::uuid", [id, longAgo(60).toISOString(), longAgo(33).toISOString()]);
    });
  const registered = await oneOf("fac_licence", registration);
  if (registered) {
    if (canPlant && justMade(await termInstant(registered.id))) {
      await plantRegistration(registered.id);
      made.add("LC-E");
    }
  } else {
    const end1 = addDays(today, -35);
    const first = term("CE-REG-000001", addDays(addYears(end1, -5), 1), end1, `${FILED} L-05`);
    const second = term("CE-REG-000002", addDays(end1, 1), addYears(end1, 5), `${FILED} L-05`);
    const body = createLicenceRequest.parse({ kind: "CLINICAL_ESTABLISHMENT", name: registration, authority: "District health office", ownerId: head.staffId, renewalLeadDays: 90, firstTerm: first });
    const out = await createLicence({ prisma, ctx: head.ctx, caller: head.caller, idem: idemOf(LICENCE_SCOPE, body), body, now });
    const id = out.licence.id;
    const renewal = startRenewalRequest.parse({ appliedOn: addDays(today, -60), applicationRef: "APPLICATION-000002", note: null });
    await startRenewal({ prisma, ctx: head.ctx, caller: head.caller, idem: idemOf(RENEWAL_SCOPE, { id, ...renewal }), id, body: renewal, now });
    const body2 = recordTermRequest.parse(second);
    await recordTerm({ prisma, ctx: head.ctx, caller: head.caller, idem: idemOf(TERM_SCOPE, { id, ...body2 }), id, body: body2, now });
    if (canPlant) await plantRegistration(id);
    else skip("LC-E", "NO_OWNER_CONNECTION");
    made.add("LC-E");
  }

  const duties = [
    { key: "SD-A", name: "Fire drill", kind: "DRILL", owner: head, frequencyMonths: 3, mode: "FROM_DONE", leadDays: 30, firstDueOn: addDays(today, -10), added: 100 },
    { key: "SD-B", name: "Generator annual inspection", kind: "INSPECTION", owner: people.manager, frequencyMonths: 12, mode: "FROM_DONE", leadDays: 30, firstDueOn: addDays(today, 20), added: 40, asset: ["Kirloskar", "KL-250-7702"] },
    { key: "SD-C", name: "Annual return to the pollution control board", kind: "RETURN", owner: head, frequencyMonths: 12, mode: "FIXED", leadDays: 30, firstDueOn: addDays(today, -280), done: { doneOn: addDays(today, -270), reference: "RETURN-ACK-000001" } },
    { key: "SD-D", name: "Monthly water quality test", kind: "TEST", owner: people.manager, frequencyMonths: 1, mode: "FROM_DONE", leadDays: 7, firstDueOn: addDays(today, -6), done: { doneOn: addDays(today, -5), reference: "WATER-TEST-000001" } },
  ];
  for (const spec of duties) {
    const existingDuty = await oneOf("fac_statutory_duty", spec.name);
    if (existingDuty) {
      if (spec.added && canPlant && justMade(await dueInstant(existingDuty.id))) {
        await plantDue(existingDuty.id, longAgo(spec.added));
        made.add(spec.key);
      }
      continue;
    }
    let assetId = null;
    if (spec.asset) {
      assetId = await assetOf(...spec.asset);
      if (!assetId) {
        skip(spec.key, "NO_ASSET");
        continue;
      }
    }
    const body = createDutyRequest.parse({ name: spec.name, kind: spec.kind, assetId, ownerId: spec.owner.staffId, leadDays: spec.leadDays, frequencyMonths: spec.frequencyMonths, mode: spec.mode, firstDueOn: spec.firstDueOn });
    const out = await createDuty({ prisma, ctx: head.ctx, caller: head.caller, idem: idemOf(DUTY_SCOPE, body), body, now });
    const id = out.duty.id;
    if (spec.done) {
      const done = recordDutyDoneRequest.parse({ ...spec.done, note: null, filedAt: null });
      await recordDone({ prisma, ctx: head.ctx, caller: head.caller, idem: idemOf(DONE_SCOPE, { id, ...done }), id, body: done, now });
    }
    if (spec.added) {
      if (canPlant) await plantDue(id, longAgo(spec.added));
      else skip(spec.key, "NO_OWNER_CONNECTION"); // the duty exists; only its alerts, which need the due date set long ago, are missing
    }
    made.add(spec.key);
  }
  // The alerts of what is due, by the job's own handler (it writes each threshold reached, once).
  await runJob(complianceAlertsJob);

  const cases = {};
  for (const key of CASES) cases[key] = skipped.has(key) ? `skipped: ${skipped.get(key)}` : made.has(key) ? "created" : "kept";
  return { skipped: false, cases };
}
