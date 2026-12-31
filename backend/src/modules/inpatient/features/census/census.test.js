// The midnight census (slice 17, spec W4, W5, W6, W15): as of 00:00 Asia/Kolkata at the end of the day, one bed-day per stay open at that
// instant, priced by billing through postFee (a missing tariff is a charge exception), the day's counts frozen, a late or repeated run
// the same as the on-time one, a superseding run that posts only corrections, and the database refusing what the code never does.
// Every test works on its own dates (2026-11-xx, long before today) and its own ward, so files that share this worker's database do
// not meet; the room tariffs are made valid from 2026-01-01 here (the fixtures price from today).
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { censusInstantIso } from "@his/shared/census-rules";
import { addDays } from "@his/shared/dates";
import { ensureBeds } from "#modules/inpatient/index.js";
import { SYSTEM_USER_ID, withTx, pgCode } from "#platform/db/tx.js";
import { runJob, withJobTx } from "#platform/jobs/index.js";
import { setSetting, SETTING_KEYS } from "#platform/settings/index.js";
import { approvedTariffs, createTestContext, loginAs, ownerExec, createUnit } from "#test/helpers.js";
import { allot, IP, ipWorld, key, receive, ROOM_PAISE, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";
import { censusJob } from "./census.job.js";
import { takeCensus } from "./census.engine.js";

let ctx;
let w;
const FIRST = "2026-11-01";
let dayN = 0;
const nextDate = () => addDays("2026-11-02", dayN++);
const sql = async (text, params) => (await ownerExec(text, params)).rows;
const post = (who, path, body) => who.browser.post(`${IP}${path}`, body, key());
const iso = (date, hhmmss) => `${date}T${hhmmss}Z`;
/** The census instant of `date` as a Date, and a moment `sec` seconds from it. */
const T = (date, sec = 0) => new Date(new Date(censusInstantIso(date)).getTime() + sec * 1000).toISOString();

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await ipWorld(ctx);
  await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.CENSUS_FIRST_DATE, FIRST));
  // The fixtures price the room services from today; the census dates here are older: GENERAL and PRIVATE are priced from the year start.
  await sql("ALTER TABLE tariff DISABLE TRIGGER tariff_before_write");
  await sql("ALTER TABLE tariff DISABLE TRIGGER his_stamp");
  try {
    await sql(
      `UPDATE tariff SET valid_from = '2026-01-01', created_at = '2026-01-01' WHERE service_id IN (SELECT id FROM billable_service WHERE code IN ('BED-GENERAL', 'BED-PRIVATE')) AND valid_from > '2026-01-01'`,
    );
  } finally {
    await sql("ALTER TABLE tariff ENABLE TRIGGER his_stamp");
    await sql("ALTER TABLE tariff ENABLE TRIGGER tariff_before_write");
  }
}, 240_000);
afterAll(() => ctx.close());

// ---- Fixtures: a ward of its own, admissions back-dated through the owner connection (the guards stamp now(); only tests do this)
async function newWard() {
  const unit = await createUnit(ctx.prisma, { kind: "WARD" });
  const nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id });
  const bed = async (bedClass = "GENERAL") => {
    const code = `C${randomUUID().slice(0, 8).toUpperCase()}`;
    await ensureBeds(ctx.prisma, [{ unitId: unit.id, bedClass, codes: [code] }]);
    return (await sql("SELECT id::text AS id FROM bed WHERE code = $1", [code]))[0].id;
  };
  return { unit, nurse, bed };
}

async function withGuardsOff(tables, fn) {
  for (const [t, g] of tables) await sql(`ALTER TABLE ${t} DISABLE TRIGGER ${g}`);
  try {
    return await fn();
  } finally {
    for (const [t, g] of tables) await sql(`ALTER TABLE ${t} ENABLE TRIGGER ${g}`);
  }
}

/** Gives the admission's stays (oldest first) these times, and the beds' events a history that matches ([{ startedAt, endedAt|null }]). */
async function backdate(admissionId, stays) {
  const rows = await sql("SELECT id::text AS id, bed_id::text AS bed FROM bed_stay WHERE admission_id = $1 AND voided_at IS NULL ORDER BY started_at, id", [admissionId]);
  expect(rows).toHaveLength(stays.length);
  await withGuardsOff(
    [["bed_stay", "bed_stay_guard"], ["admission", "admission_guard"], ["bed_state_event", "inpatient_frozen_guard"], ["bed", "his_stamp"], ["bed", "bed_guard"]],
    async () => {
      for (const [i, s] of stays.entries()) {
        await sql("UPDATE bed_stay SET started_at = $2::timestamptz, ended_at = $3::timestamptz WHERE id = $1", [rows[i].id, s.startedAt, s.endedAt]);
        const events = await sql("SELECT id::text AS id FROM bed_state_event WHERE bed_id = $1 ORDER BY at, created_at, id", [rows[i].bed]);
        // the bed was made (vacant) two days before the stay; its events are at the stay's start, the last at its end when it ended
        await sql("UPDATE bed SET created_at = LEAST(created_at, $2::timestamptz) WHERE id = $1", [rows[i].bed, new Date(new Date(s.startedAt).getTime() - 2 * 86400e3).toISOString()]);
        for (const [k, e] of events.entries()) {
          const at = k === events.length - 1 && s.endedAt ? s.endedAt : s.startedAt;
          await sql("UPDATE bed_state_event SET at = $2::timestamptz WHERE id = $1", [e.id, at]);
        }
      }
      const first = stays[0].startedAt;
      await sql("UPDATE admission SET started_at = $2::timestamptz - interval '1 hour', allotted_at = $2::timestamptz, ward_arrived_at = $2::timestamptz WHERE id = $1", [admissionId, first]);
    },
  );
}

/** An admission IN_WARD in `bedId` on the panel that falls back to the cash prices (`priced`) or on the one with no price at all. */
async function admit(ward, bedId, { priced = true } = {}) {
  const { requestId, patient } = await waitingRequest(ctx, w);
  const list = priced ? w.o.fallbackPanel : w.o.panel;
  const a = await startAdmission(w, requestId, { over: { payer: { kind: "PANEL", priceListId: list.id, reference: "POL-1234" } } });
  const out = await receive(ward.nurse, await allot(w, a, bedId));
  return { admission: out.admission, patient };
}

/** A panel admission in `bedId`, back-dated: { admission, patient } (its stay started at `startedAt`). */
async function placed(ward, bedId, startedAt, opts) {
  const a = await admit(ward, bedId, opts);
  await backdate(a.admission.id, [{ startedAt, endedAt: null }]);
  return a;
}

/** A transfer done through the API (doctor asks, desk holds, ward receives), then both stays given these times. */
async function transferred(ward, toWard, fromBed, toBed, times) {
  const a = await admit(ward, fromBed);
  const t = (await post(w.doctor, `/admissions/${a.admission.id}/transfers`, { wardType: "GENERAL", unitId: toWard.unit.id, reason: "Step down to the general ward", urgency: "ROUTINE" })).body.transfer;
  const held = await post(w.desk, `/transfers/${t.id}/hold`, { bedId: toBed, version: t.version, classDifferenceReason: "Only a private room was free" });
  expect(held.status).toBe(200);
  const done = await post(toWard.nurse, `/transfers/${t.id}/receive`, { version: held.body.transfer.version, wristbandChecked: true });
  expect(done.status).toBe(200);
  await backdate(a.admission.id, times);
  return a;
}

const system = (fn, opts) => withJobTx(ctx.prisma, fn, opts);
const take = (date, over = {}) => takeCensus({ date, triggeredBy: "SCHEDULER", runTx: system, log: pino({ level: "silent" }), ...over });
const rerun = (date, caller, reason = "A stay was corrected after the first run") => post(caller, `/census/${date}/rerun`, { reason });

/** The lines of a run with each one's own charge: [{ no, bed, className, carried, charge: paise | "EXCEPTION" }] sorted by IP number. */
async function linesOf(date, version = 1, only = null) {
  const rows = await sql(
    `SELECT a.admission_no AS no, a.id::text AS admission, l.id::text AS line, l.carried_from_id IS NOT NULL AS carried, c.code::text AS class,
            ch.amount_paise::text AS amount, (SELECT count(*)::int FROM charge v WHERE v.source_type = 'IPD_BED_DAY' AND v.source_id = COALESCE(l.carried_from_id, l.id) AND v.entry_type = 'REVERSAL') AS reversed
       FROM census_line l JOIN census_run r ON r.id = l.run_id JOIN admission a ON a.id = l.admission_id JOIN bed_class c ON c.id = l.bed_class_id
       LEFT JOIN charge ch ON ch.source_type = 'IPD_BED_DAY' AND ch.entry_type = 'CHARGE' AND ch.source_id = COALESCE(l.carried_from_id, l.id)
      WHERE r.census_date = $1::date AND r.version = $2 ORDER BY a.admission_no`,
    [date, version],
  );
  return rows.filter((r) => !only || only.includes(r.admission)).map((r) => ({ no: r.no, class: r.class, carried: r.carried, charge: r.amount === null ? "EXCEPTION" : Number(r.amount), reversed: r.reversed }));
}
const runRow = async (date, version = 1) => (await sql("SELECT status::text AS status, superseded_by, triggered_by::text AS by, reason, error_code FROM census_run WHERE census_date = $1::date AND version = $2", [date, version]))[0];
const chargesOf = async (admissionId, type = null) =>
  sql(
    `SELECT c.entry_type::text AS entry, c.amount_paise::text AS amount, c.service_date::text AS date FROM charge c JOIN admission a ON a.encounter_id = c.encounter_id
      WHERE a.id = $1 AND c.source_type = 'IPD_BED_DAY' AND ($2::text IS NULL OR c.entry_type::text = $2) ORDER BY c.created_at, c.entry_type`,
    [admissionId, type],
  );

describe("the bed-day rule: as of 00:00 at the end of the day", () => {
  it("counts the stays open at the instant (18:29:59Z and 18:30:00Z in, 18:30:01Z out), one bed-day each at the class rate, and freezes the ward's counts", async () => {
    const date = nextDate();
    const ward = await newWard();
    const a1 = await placed(ward, await ward.bed(), T(date, -1));
    const a2 = await placed(ward, await ward.bed(), T(date, 0));
    const a3 = await placed(ward, await ward.bed(), T(date, 1));
    const { requestId } = await waitingRequest(ctx, w);
    const started = await startAdmission(w, requestId, { panel: true }); // STARTED: no bed, never counted
    // an allotted admission that is cancelled has a voided stay: never counted
    const cancelledReq = await waitingRequest(ctx, w);
    const cancelled = await allot(w, await startAdmission(w, cancelledReq.requestId, { panel: true }), await ward.bed());
    expect((await post(w.desk, `/admissions/${cancelled.id}/cancel`, { version: cancelled.version, reason: "Family chose another hospital" })).status).toBe(200);

    const out = await take(date);
    expect(out.counts.lines).toBeGreaterThanOrEqual(2);
    const mine = [a1, a2, a3, { admission: started }, { admission: cancelled }].map((a) => a.admission.id);
    const lines = await linesOf(date, 1, mine);
    expect(lines.map((l) => l.no)).toEqual([a1, a2].map((a) => a.admission.admissionNo).sort());
    for (const l of lines) expect(l).toMatchObject({ class: "GENERAL", charge: ROOM_PAISE.GENERAL, carried: false });
    // the charge is the admission's, for that date, priced by billing's tariff
    expect(await chargesOf(a1.admission.id)).toEqual([{ entry: "CHARGE", amount: String(ROOM_PAISE.GENERAL), date }]);
    expect(await chargesOf(a3.admission.id)).toEqual([]);
    // the ward's counts as of the instant: two beds occupied (the third bed's event is after it: its first event is a day before its stay)
    const [count] = await sql("SELECT c.occupied, c.vacant_clean, c.reserved, c.to_clean, c.cleaning, c.blocked FROM census_unit_count c JOIN census_run r ON r.id = c.run_id WHERE r.census_date = $1::date AND r.version = 1 AND c.unit_id = $2", [date, ward.unit.id]);
    expect(count).toMatchObject({ occupied: 2, reserved: 0, to_clean: 0, cleaning: 0, blocked: 0 });
    expect(await runRow(date)).toMatchObject({ status: "SUCCEEDED", by: "SCHEDULER", superseded_by: null });
    // a second scheduler run of a SUCCEEDED date does nothing
    const again = await take(date);
    expect(again).toMatchObject({ skipped: true, why: "ALREADY_DONE" });
    expect((await linesOf(date, 1, mine)).length).toBe(2);
    expect(await chargesOf(a1.admission.id)).toHaveLength(1);
  }, 120_000);

  it("a transfer before midnight bills the new class for the day; one after midnight bills the old class", async () => {
    const date = nextDate();
    const wardA = await newWard();
    const wardB = await newWard();
    // before midnight: the old stay ended at 10:00Z of the day, the new (a private room) began then
    const before = await transferred(wardA, wardB, await wardA.bed(), await wardB.bed("PRIVATE"), [
      { startedAt: iso(addDays(date, -3), "06:00:00"), endedAt: iso(date, "10:00:00") },
      { startedAt: iso(date, "10:00:00"), endedAt: null },
    ]);
    // after midnight: the old stay ended 20:00Z (after 18:30Z), the new began then
    const after = await transferred(wardA, wardB, await wardA.bed(), await wardB.bed("PRIVATE"), [
      { startedAt: iso(addDays(date, -3), "06:00:00"), endedAt: iso(date, "20:00:00") },
      { startedAt: iso(date, "20:00:00"), endedAt: null },
    ]);
    await take(date);
    const lines = await linesOf(date, 1, [before.admission.id, after.admission.id]);
    const byNo = Object.fromEntries(lines.map((l) => [l.no, l]));
    expect(byNo[before.admission.admissionNo]).toMatchObject({ class: "PRIVATE", charge: ROOM_PAISE.PRIVATE });
    expect(byNo[after.admission.admissionNo]).toMatchObject({ class: "GENERAL", charge: ROOM_PAISE.GENERAL });
    // and the next day both are in the private room, each charged once for each day
    const next = nextDate();
    await take(next);
    const nextLines = Object.fromEntries((await linesOf(next, 1, [before.admission.id, after.admission.id])).map((l) => [l.no, l]));
    expect(nextLines[after.admission.admissionNo]).toMatchObject({ class: "PRIVATE", charge: ROOM_PAISE.PRIVATE });
  }, 180_000);

  it("a missing tariff is a charge exception and never fails the census; billing prices it later from its queue", async () => {
    const date = nextDate();
    const ward = await newWard();
    const a = await placed(ward, await ward.bed(), T(date, -3600), { priced: false }); // the panel with no price and no cash fallback
    const aId = a.admission.id;
    const out = await take(date);
    expect(out.counts.exceptions).toBeGreaterThanOrEqual(1);
    expect(await runRow(date)).toMatchObject({ status: "SUCCEEDED" });
    expect((await linesOf(date, 1, [aId]))[0]).toMatchObject({ charge: "EXCEPTION" });
    const [x] = await sql("SELECT x.resolved_at, x.service_date::text AS date, x.reason::text AS reason FROM charge_exception x JOIN admission a ON a.encounter_id = x.encounter_id WHERE a.id = $1", [aId]);
    expect(x).toMatchObject({ resolved_at: null, date, reason: "NOT_IN_LIST" });
    expect(await chargesOf(aId)).toEqual([]);
  }, 120_000);
});

describe("a late or repeated run equals the on-time one (the plan's done-criterion)", () => {
  it("three hours later, after more happened, the run says what midnight said: lines, counts, charges; a rerun finds nothing to correct", async () => {
    const date = nextDate();
    const ward = await newWard();
    const other = await newWard();
    const a = await placed(ward, await ward.bed(), T(date, -7200));
    const b = await placed(ward, await ward.bed(), T(date, -60));
    // what happens after midnight: one admission arrives at 00:30, and one patient moves to another ward at 02:00 (no "late" census may see them)
    const late = await placed(ward, await ward.bed(), T(date, 1800));
    const mover = await transferred(ward, other, await ward.bed(), await other.bed(), [
      { startedAt: T(date, -86400), endedAt: T(date, 7200) },
      { startedAt: T(date, 7200), endedAt: null },
    ]);
    const ids = [a, b, late, mover].map((x) => x.admission.id);
    await take(date); // three hours after midnight, as a catch-up would
    const first = await linesOf(date, 1, ids);
    expect(first.map((l) => l.no).sort()).toEqual([a, b, mover].map((x) => x.admission.admissionNo).sort()); // the mover was still in the first ward, in its old bed
    expect(first.every((l) => l.charge === ROOM_PAISE.GENERAL)).toBe(true);
    const countsOf = async (v) => sql("SELECT u.id::text AS unit, c.occupied FROM census_unit_count c JOIN census_run r ON r.id = c.run_id JOIN unit u ON u.id = c.unit_id WHERE r.census_date = $1::date AND r.version = $2 AND u.id = ANY($3) ORDER BY 1", [date, v, [ward.unit.id, other.unit.id]]);
    const counts = await countsOf(1);
    expect(counts.find((c) => c.unit === ward.unit.id).occupied).toBe(3);
    // Run again by the billing head: nothing changed as of midnight, so everything is carried and nothing is posted or reversed
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    const res = await rerun(date, head);
    expect(res.status).toBe(201);
    expect(res.body.changes).toMatchObject({ added: 0, removed: 0, changed: 0, chargesPosted: 0, chargesReversed: 0 });
    expect(res.body.changes.carried).toBeGreaterThanOrEqual(3);
    const second = await linesOf(date, 2, ids);
    expect(second.map((l) => [l.no, l.class, l.charge])).toEqual(first.map((l) => [l.no, l.class, l.charge]));
    expect(second.every((l) => l.carried)).toBe(true);
    expect(await countsOf(2)).toEqual(counts);
    for (const id of ids) expect((await chargesOf(id, "CHARGE")).length).toBeLessThanOrEqual(1);
    expect((await chargesOf(a.admission.id)).map((c) => c.entry)).toEqual(["CHARGE"]);
    expect(await runRow(date, 1)).toMatchObject({ status: "SUCCEEDED", superseded_by: 2 });
  }, 240_000);
});

describe("Run again: a superseding census posts only corrections", () => {
  it("each kind of change: carried, added, removed, changed (class), exceptions that stand and the version trail", async () => {
    const date = nextDate();
    const ward = await newWard();
    const bedA = await ward.bed();
    const a = await placed(ward, bedA, T(date, -86400)); // stays: unchanged
    const gone = await placed(ward, await ward.bed(), T(date, -3600)); // will be taken out (its stay voided in the correction)
    const moved = await placed(ward, await ward.bed(), T(date, -3600)); // will be a private-room stay at midnight after the correction
    await take(date);
    const before = await linesOf(date, 1, [a, gone, moved].map((x) => x.admission.id));
    expect(before).toHaveLength(3);
    // the corrections (back-dated corrections of the stays, as the desk would find out the next day):
    const late = await placed(ward, await ward.bed(), T(date, -60)); // a stay the first run could not see because it was entered after it ran
    // "gone": the stay is corrected to have begun after midnight (so it is not a bed-day of this date)
    await withGuardsOff([["bed_stay", "bed_stay_guard"]], () => sql("UPDATE bed_stay SET started_at = $2::timestamptz WHERE admission_id = $1", [gone.admission.id, T(date, 3600)]));
    // put the class change in with the owner connection (a bed's class is copied onto its stay; both are set for the test only)
    await withGuardsOff([["bed_stay", "bed_stay_guard"], ["bed", "bed_guard"]], async () => {
      const [bed] = await sql("SELECT bed_id::text AS id FROM bed_stay WHERE admission_id = $1", [moved.admission.id]);
      const [{ id: privateClass }] = await sql("SELECT id::text AS id FROM bed_class WHERE code = 'PRIVATE'");
      await sql("UPDATE bed SET bed_class_id = $2::uuid WHERE id = $1", [bed.id, privateClass]);
      await sql("UPDATE bed_stay SET bed_class_id = $2::uuid WHERE admission_id = $1", [moved.admission.id, privateClass]);
    });
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    const res = await rerun(date, head);
    expect(res.status).toBe(201);
    expect(res.body.census.version).toBe(2);
    expect(res.body.changes).toMatchObject({ carried: expect.any(Number), added: 1, removed: 1, changed: 1, chargesPosted: 2, chargesReversed: 2 });
    const v2 = Object.fromEntries((await linesOf(date, 2, [a, gone, moved, late].map((x) => x.admission.id))).map((l) => [l.no, l]));
    expect(v2[a.admission.admissionNo]).toMatchObject({ carried: true, charge: ROOM_PAISE.GENERAL });
    expect(v2[gone.admission.admissionNo]).toBeUndefined();
    expect(v2[moved.admission.admissionNo]).toMatchObject({ carried: false, class: "PRIVATE", charge: ROOM_PAISE.PRIVATE });
    expect(v2[late.admission.admissionNo]).toMatchObject({ carried: false, charge: ROOM_PAISE.GENERAL });
    // charge rows: the unchanged one has one charge and no reversal; the removed one is charged and reversed; the changed one is charged,
    // reversed and charged at the new rate (net: the private rate once)
    expect((await chargesOf(a.admission.id)).map((c) => c.entry)).toEqual(["CHARGE"]);
    expect((await chargesOf(gone.admission.id)).map((c) => c.entry).sort()).toEqual(["CHARGE", "REVERSAL"]);
    expect((await chargesOf(moved.admission.id)).map((c) => `${c.entry}:${c.amount}`).sort()).toEqual([`CHARGE:${ROOM_PAISE.GENERAL}`, `CHARGE:${ROOM_PAISE.PRIVATE}`, `REVERSAL:${ROOM_PAISE.GENERAL}`]);
    const [net] = await sql("SELECT admission_net_charges_paise($1) AS net", [moved.admission.id]);
    expect(Number(net.net)).toBe(ROOM_PAISE.PRIVATE);
    // the old run stays, marked superseded, frozen; the answer carries the version trail
    expect(await runRow(date, 1)).toMatchObject({ status: "SUCCEEDED", superseded_by: 2 });
    expect(await runRow(date, 2)).toMatchObject({ status: "SUCCEEDED", by: "PERSON", reason: "A stay was corrected after the first run" });
    const detail = (await head.browser.get(`${IP}/census/${date}`)).body.census;
    expect(detail.versions.map((v) => [v.version, v.supersededBy])).toEqual([[1, 2], [2, null]]);
    expect(detail.canRerun).toBe(true);
    const old = (await head.browser.get(`${IP}/census/${date}?version=1`)).body.census;
    expect(old.supersededBy).toBe(2);
  }, 300_000);
});

describe("Run again at the API: who, when, and what is refused", () => {
  it("needs the billing head's permission, a reason, an Idempotency-Key and recent authentication; a repeat of the key answers the same version", async () => {
    const date = nextDate();
    const ward = await newWard();
    await placed(ward, await ward.bed(), T(date, -3600));
    await take(date);
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    const exec = await loginAs(ctx, { roles: ["billing_executive"] });
    const desk = w.desk;
    expect((await rerun(date, exec)).status).toBe(403);
    expect((await rerun(date, desk)).status).toBe(403);
    expect((await head.browser.post(`${IP}/census/${date}/rerun`, { reason: "A stay was corrected" })).status).toBe(400); // no key
    expect((await post(head, `/census/${date}/rerun`, { reason: "short" })).status).toBe(422);
    expect((await post(head, `/census/${date}/rerun`, { reason: "A stay was corrected", amountPaise: 5 })).status).toBe(422); // nothing else is accepted
    const k = key();
    const first = await head.browser.post(`${IP}/census/${date}/rerun`, { reason: "A stay was corrected" }, k);
    expect(first.status).toBe(201);
    const repeat = await head.browser.post(`${IP}/census/${date}/rerun`, { reason: "A stay was corrected" }, k);
    expect(repeat.status).toBe(201);
    expect(repeat.headers?.["idempotent-replayed"] ?? "true").toBe("true");
    expect(repeat.body.census.version).toBe(first.body.census.version);
    expect((await sql("SELECT count(*)::int AS n FROM census_run WHERE census_date = $1::date", [date]))[0].n).toBe(2);
  }, 180_000);

  it("refuses today, a future day, a day before the first day, and a day with no finished census; refuses while a run is RUNNING", async () => {
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    const today = (await sql("SELECT hospital_today()::text AS d"))[0].d;
    for (const [date, reason] of [[today, "NOT_YET"], [addDays(today, 3), "NOT_YET"], ["2026-10-20", "BEFORE_START"]]) {
      const res = await rerun(date, head);
      expect(res.status, date).toBe(409);
      expect(res.body).toMatchObject({ code: "census_date_not_allowed", reason });
    }
    const empty = nextDate();
    const none = await rerun(empty, head);
    expect(none.status).toBe(409);
    expect(none.body).toMatchObject({ code: "census_date_not_allowed", reason: "INVALID" });
    // a run in progress: version 2 opened a moment ago by another request and still RUNNING
    const date = nextDate();
    const ward = await newWard();
    await placed(ward, await ward.bed(), T(date, -3600));
    await take(date);
    await system((tx) => tx.$executeRaw`INSERT INTO census_run (census_date, version, as_of, triggered_by, reason) VALUES (${date}::date, 2, ${censusInstantIso(date)}::timestamptz, 'PERSON', 'Another desk is correcting it')`);
    const busy = await rerun(date, head);
    expect(busy.status).toBe(409);
    expect(busy.body.code).toBe("census_running");
  }, 240_000);
});

describe("the screens' answers", () => {
  it("the list and the day: counts, lines and money only for billing permissions", async () => {
    const date = nextDate();
    const ward = await newWard();
    const a = await placed(ward, await ward.bed(), T(date, -3600));
    await take(date);
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    const ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
    const list = await head.browser.get(`${IP}/census?from=${date}&to=${date}`);
    expect(list.status).toBe(200);
    expect(list.body.firstDate).toBe(FIRST);
    expect(list.body.entries[0]).toMatchObject({ date, status: "SUCCEEDED", version: 1, supersededCount: 0, overdue: false });
    expect(list.body.entries[0].totalPaise).toBeGreaterThanOrEqual(ROOM_PAISE.GENERAL);
    const money = (await head.browser.get(`${IP}/census/${date}`)).body.census;
    const line = money.lines.find((l) => l.admissionId === a.admission.id);
    expect(line).toMatchObject({ admissionNo: a.admission.admissionNo, bed: { code: expect.any(String) }, bedClass: "GENERAL", carriedFrom: null, charge: { state: "CHARGED", amountPaise: ROOM_PAISE.GENERAL } });
    expect(money.totals.chargedPaise).toBeGreaterThanOrEqual(ROOM_PAISE.GENERAL);
    expect(money.units.find((u) => u.unitId === ward.unit.id)).toMatchObject({ occupied: 1 });
    expect(money.youCan).toEqual({ rerun: true });
    // the admission desk and the superintendent see counts and lines, not amounts
    for (const who of [w.desk, ms]) {
      const body = JSON.stringify((await who.browser.get(`${IP}/census/${date}`)).body);
      expect(body).not.toMatch(/Paise|amount/);
      expect(JSON.parse(body).census.lines.find((l) => l.admissionId === a.admission.id).charge).toEqual({ state: "CHARGED" });
      expect(JSON.stringify((await who.browser.get(`${IP}/census?from=${date}&to=${date}`)).body)).not.toMatch(/Paise/);
    }
    // 404 for a day with no census, 422 for a bad date, 403 without the permission
    expect((await head.browser.get(`${IP}/census/2026-11-30`)).status).toBe(404);
    expect((await head.browser.get(`${IP}/census/not-a-date`)).status).toBe(422);
    expect((await w.nurseA.browser.get(`${IP}/census/${date}`)).status).toBe(403);
    expect((await w.nurseA.browser.get(`${IP}/census`)).status).toBe(403);
  }, 180_000);
});

describe("bed-days that waited for a price", () => {
  it("billing prices one from its queue (the charge counts in the balance); one a later census removed cannot be priced", async () => {
    const date = nextDate();
    const ward = await newWard();
    const keep = await placed(ward, await ward.bed(), T(date, -3600), { priced: false });
    const drop = await placed(ward, await ward.bed(), T(date, -3600), { priced: false });
    await take(date);
    expect((await linesOf(date, 1, [keep.admission.id, drop.admission.id])).map((l) => l.charge)).toEqual(["EXCEPTION", "EXCEPTION"]);
    // the panel's price arrives (from today); the correction: one stay began after midnight, so a later census removes that line
    await approvedTariffs(ctx, [{ priceListCode: w.o.panel.code, serviceCode: "BED-GENERAL", amountPaise: 160_000 }]);
    await withGuardsOff([["bed_stay", "bed_stay_guard"]], () => sql("UPDATE bed_stay SET started_at = $2::timestamptz WHERE admission_id = $1", [drop.admission.id, T(date, 3600)]));
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    const res = await rerun(date, head);
    expect(res.status).toBe(201);
    expect(res.body.changes).toMatchObject({ removed: 1, changed: 0 });
    const exec = await loginAs(ctx, { roles: ["billing_executive"] });
    const list = (await exec.browser.get("/api/v1/billing/charge-exceptions")).body.exceptions;
    const mineOf = (a) => list.find((x) => x.patient.uhid === a.patient.uhid);
    expect(mineOf(keep)).toMatchObject({ kind: "BED_DAY", canPrice: true, serviceDate: date });
    expect(mineOf(keep).visit.admissionNo).toMatch(/^IP-\d{4}-\d+$/); // the stay's IP number, not the visit number
    expect(mineOf(drop)).toMatchObject({ kind: "BED_DAY", canPrice: false }); // a later census replaced it
    expect(JSON.stringify(list)).not.toContain("stale");
    const priced = await exec.browser.post(`/api/v1/billing/charge-exceptions/${mineOf(keep).id}/price`, {}, key());
    expect(priced.status).toBe(201);
    expect(priced.body.charge.amountPaise).toBe(160_000);
    const refused = await exec.browser.post(`/api/v1/billing/charge-exceptions/${mineOf(drop).id}/price`, {}, key());
    expect(refused.status).toBe(409);
    // the priced bed-day is the admission's one live charge for the day, and the balance falls by it
    expect((await chargesOf(keep.admission.id)).map((c) => c.entry)).toEqual(["CHARGE"]);
    expect(Number((await sql("SELECT admission_net_charges_paise($1) AS n", [keep.admission.id]))[0].n)).toBe(160_000);
    expect(await chargesOf(drop.admission.id)).toEqual([]);
    // in raw SQL the database refuses the same: a charge for the exception of a line a later census replaced
    const [dropLine] = await sql("SELECT l.id::text AS id FROM census_line l JOIN census_run r ON r.id = l.run_id WHERE r.census_date = $1::date AND r.version = 1 AND l.admission_id = $2", [date, drop.admission.id]);
    expect(await sql("SELECT census_line_is_current($1) AS current", [dropLine.id])).toEqual([{ current: false }]);
  }, 240_000);
});

describe("the job: the scheduler, a lapsed claim, two workers on one date", () => {
  const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
  const jobRun = (job, runKey, over = {}) => runJob({ prisma: ctx.prisma, config, logger: pino({ level: "silent" }), job: { ...job, name: job.name }, runKey, workerId: "census-test", ...over });

  it("runs a date as the scheduler, and two workers on one date post once", async () => {
    const date = nextDate();
    const ward = await newWard();
    const a = await placed(ward, await ward.bed(), T(date, -3600));
    const job = censusJob();
    const outs = await Promise.all([1, 2, 3].map((i) => jobRun(job, date, { workerId: `w${i}` })));
    expect(outs.filter((o) => o.outcome === "SUCCEEDED")).toHaveLength(1);
    expect(outs.filter((o) => o.outcome === "NOT_CLAIMED")).toHaveLength(2);
    expect(await chargesOf(a.admission.id)).toHaveLength(1);
    expect(await runRow(date)).toMatchObject({ status: "SUCCEEDED", by: "SCHEDULER" });
    expect((await sql("SELECT status::text AS s, counts FROM job_run WHERE job = 'inpatient.midnight_census' AND run_key = $1", [date]))[0].s).toBe("SUCCEEDED");
  }, 180_000);

  it("even with no job lease to stop them, two takers of one date post one charge (the line is written once and only its writer charges)", async () => {
    const date = nextDate();
    const ward = await newWard();
    const a = await placed(ward, await ward.bed(), T(date, -3600));
    const results = await Promise.allSettled([take(date), take(date), take(date)]);
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    expect(await chargesOf(a.admission.id)).toHaveLength(1);
    expect(await linesOf(date, 1, [a.admission.id])).toHaveLength(1);
    expect((await sql("SELECT count(*)::int AS n FROM census_run WHERE census_date = $1::date", [date]))[0].n).toBe(1);
  }, 180_000);

  it("skips a date before the first day or not yet over (SKIPPED, never FAILED), and takes up a FAILED run again", async () => {
    const job = censusJob();
    const early = await jobRun(job, "2026-10-15");
    expect(early).toMatchObject({ outcome: "SKIPPED", errorCode: "CENSUS_BEFORE_FIRST_DATE" });
    const today = (await sql("SELECT hospital_today()::text AS d"))[0].d;
    expect(await jobRun(job, today)).toMatchObject({ outcome: "SKIPPED", errorCode: "CENSUS_NOT_YET" });
    // a failed run: a charge the database refuses fails the chunk; the run is FAILED with its code and a later run resumes it
    const date = nextDate();
    const ward = await newWard();
    const a = await placed(ward, await ward.bed(), T(date, -3600));
    await sql("ALTER TABLE census_unit_count ADD CONSTRAINT census_test_fail CHECK (occupied < 0) NOT VALID");
    let failed;
    try {
      failed = await jobRun(job, date);
    } finally {
      await sql("ALTER TABLE census_unit_count DROP CONSTRAINT IF EXISTS census_test_fail");
    }
    expect(failed.outcome).toBe("FAILED");
    expect(failed.errorCode).toBe("23514");
    expect(await runRow(date)).toMatchObject({ status: "FAILED", error_code: "23514" });
    // the next run takes it up again: the lines already written are kept, nothing is charged twice
    const again = await jobRun(job, date, { triggeredBy: "SWEEPER" });
    expect(again).toMatchObject({ outcome: "SUCCEEDED" });
    expect(await runRow(date)).toMatchObject({ status: "SUCCEEDED", error_code: null });
    expect(await chargesOf(a.admission.id)).toHaveLength(1);
  }, 180_000);
});

describe("what the database refuses, in raw SQL", () => {
  const code = (fn) => system(fn).then(() => null, (err) => pgCode(err));
  const insertRun = (date, version, asOf, by = "SCHEDULER", reason = null) => (tx) =>
    tx.$executeRaw`INSERT INTO census_run (census_date, version, as_of, triggered_by, reason) VALUES (${date}::date, ${version}, ${asOf}::timestamptz, ${by}::census_trigger, ${reason})`;

  it("a census run for today, before the first day, at the wrong instant, out of order, or a finished one that changes is refused (HIS25)", async () => {
    const today = (await sql("SELECT hospital_today()::text AS d"))[0].d;
    expect(await code(insertRun(today, 1, censusInstantIso(today)))).toBe("HIS25"); // a census of today
    expect(await code(insertRun("2026-10-01", 1, censusInstantIso("2026-10-01")))).toBe("HIS25"); // before the first day
    expect(await code(insertRun("2026-11-25", 1, "2026-11-25T18:30:01Z"))).toBe("HIS25"); // not the instant
    expect(await code(insertRun("2026-11-25", 2, censusInstantIso("2026-11-25"), "PERSON", "Some reason here"))).toBe("HIS25"); // no version 1 to follow
    const date = nextDate();
    await take(date);
    expect(await code((tx) => tx.$executeRaw`UPDATE census_run SET status = 'RUNNING', finished_at = NULL WHERE census_date = ${date}::date`)).toBe("HIS25"); // frozen
    expect(await code((tx) => tx.$executeRaw`UPDATE census_run SET superseded_by = 5 WHERE census_date = ${date}::date`)).toBe("HIS25"); // only the finished next version supersedes
    expect(await code((tx) => tx.$executeRaw`UPDATE census_line SET unit_id = unit_id WHERE run_id IN (SELECT id FROM census_run WHERE census_date = ${date}::date)`)).toBe("42501"); // no UPDATE grant
    expect(await code((tx) => tx.$executeRaw`DELETE FROM census_unit_count`)).toBe("42501");
  }, 120_000);

  it("a line for a stay not open at the instant, or in a finished run, and a bed-day charge outside the running census, are refused", async () => {
    const date = nextDate();
    const ward = await newWard();
    const a = await placed(ward, await ward.bed(), T(date, -3600));
    const later = await placed(ward, await ward.bed(), T(date, 3600)); // started after the instant
    await take(date);
    const [run] = await sql("SELECT id::text AS id FROM census_run WHERE census_date = $1::date", [date]);
    const [s] = await sql("SELECT s.id::text AS stay, s.bed_id::text AS bed, s.bed_class_id::text AS cls, b.unit_id::text AS unit FROM bed_stay s JOIN bed b ON b.id = s.bed_id WHERE s.admission_id = $1", [later.admission.id]);
    const [x] = await sql("SELECT c.service_id::text AS service, e.price_list_id::text AS list FROM admission a JOIN encounter e ON e.id = a.encounter_id JOIN bed_class c ON c.id = $2 WHERE a.id = $1", [later.admission.id, s.cls]);
    const addLine = (runId) => (tx) =>
      tx.$executeRaw`INSERT INTO census_line (run_id, admission_id, bed_stay_id, bed_id, unit_id, bed_class_id, service_id, price_list_id)
        VALUES (${runId}::uuid, ${later.admission.id}::uuid, ${s.stay}::uuid, ${s.bed}::uuid, ${s.unit}::uuid, ${s.cls}::uuid, ${x.service}::uuid, ${x.list}::uuid)`;
    expect(await code(addLine(run.id))).toBe("HIS25"); // the run is finished
    // in a running version 2, a stay that began after the instant is still not a line
    expect(
      await code(async (tx) => {
        await insertRun(date, 2, censusInstantIso(date), "PERSON", "Another desk is correcting it")(tx);
        const [r2] = await tx.$queryRaw`SELECT id::text AS id FROM census_run WHERE census_date = ${date}::date AND version = 2`;
        await addLine(r2.id)(tx);
      }),
    ).toBe("HIS25");
    // a bed-day charge for the line of a finished run (or for a line that does not exist) is refused: only the running census charges
    const [line] = await sql("SELECT l.id::text AS id, a.encounter_id::text AS enc, a.patient_id::text AS patient, l.service_id::text AS service, l.price_list_id::text AS list FROM census_line l JOIN admission a ON a.id = l.admission_id WHERE l.run_id = $1 AND l.admission_id = $2", [run.id, a.admission.id]);
    const [tariff] = await sql("SELECT t.id::text AS id FROM tariff t JOIN price_list p ON p.id = t.price_list_id WHERE t.service_id = $1 AND p.payer_type = 'CASH'", [line.service]);
    const charge = (sourceId, encounter = line.enc, list = line.list) => (tx) =>
      tx.$executeRaw`INSERT INTO charge (patient_id, encounter_id, source_type, source_id, service_id, price_list_id, tariff_id, amount_paise, service_date)
        VALUES (${line.patient}::uuid, ${encounter}::uuid, 'IPD_BED_DAY', ${sourceId}::uuid, ${line.service}::uuid, ${list}::uuid, ${tariff.id}::uuid, ${ROOM_PAISE.GENERAL}, ${date}::date)`;
    expect(await code(charge(randomUUID()))).toBe("HIS12");
    expect(await code(charge(line.id))).toBe("HIS12");
    // an IPD_BED_DAY on an OPD visit is refused
    const [anyOpd] = await sql("SELECT e.id::text AS id, e.price_list_id::text AS list FROM encounter e WHERE e.type = 'OPD' LIMIT 1");
    expect(await code(charge(line.id, anyOpd.id, anyOpd.list))).toBe("HIS12");
  }, 180_000);

  it("a second live bed-day charge for one admission and day is refused, and a carried line's charge cannot be reversed", async () => {
    const date = nextDate();
    const ward = await newWard();
    const a = await placed(ward, await ward.bed(), T(date, -3600));
    await take(date);
    const [orig] = await sql("SELECT l.* FROM census_line l JOIN census_run r ON r.id = l.run_id WHERE r.census_date = $1::date AND r.version = 1 AND l.admission_id = $2", [date, a.admission.id]);
    const [info] = await sql("SELECT a.encounter_id::text AS enc, a.patient_id::text AS patient, c.tariff_id::text AS tariff, c.amount_paise::text AS amount FROM admission a JOIN charge c ON c.encounter_id = a.encounter_id AND c.source_id = $2 WHERE a.id = $1", [a.admission.id, orig.id]);
    const openRun2 = async (tx) => {
      await insertRun(date, 2, censusInstantIso(date), "PERSON", "Another desk is correcting it")(tx);
      return (await tx.$queryRaw`SELECT id::text AS id FROM census_run WHERE census_date = ${date}::date AND version = 2`)[0].id;
    };
    const newLine = (tx, runId, carriedFrom) =>
      tx.$queryRaw`INSERT INTO census_line (run_id, admission_id, bed_stay_id, bed_id, unit_id, bed_class_id, service_id, price_list_id, carried_from_id)
        VALUES (${runId}::uuid, ${orig.admission_id}::uuid, ${orig.bed_stay_id}::uuid, ${orig.bed_id}::uuid, ${orig.unit_id}::uuid, ${orig.bed_class_id}::uuid, ${orig.service_id}::uuid, ${orig.price_list_id}::uuid, ${carriedFrom}::uuid)
        RETURNING id::text AS id`;
    const reversal = (tx) =>
      tx.$executeRaw`INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, service_id, price_list_id, tariff_id, amount_paise, service_date)
        VALUES (${info.patient}::uuid, ${info.enc}::uuid, 'IPD_BED_DAY', ${orig.id}::uuid, 'REVERSAL', ${orig.service_id}::uuid, ${orig.price_list_id}::uuid, ${info.tariff}::uuid, ${info.amount}::bigint, ${date}::date)`;
    // version 2 posts a new line's charge while the first is still live: refused
    expect(
      await code(async (tx) => {
        const [line] = await newLine(tx, await openRun2(tx), null);
        await tx.$executeRaw`INSERT INTO charge (patient_id, encounter_id, source_type, source_id, service_id, price_list_id, tariff_id, amount_paise, service_date)
          VALUES (${info.patient}::uuid, ${info.enc}::uuid, 'IPD_BED_DAY', ${line.id}::uuid, ${orig.service_id}::uuid, ${orig.price_list_id}::uuid, ${info.tariff}::uuid, ${info.amount}::bigint, ${date}::date)`;
      }),
    ).toBe("HIS12");
    // version 2 carries the line: reversing its charge is refused
    expect(
      await code(async (tx) => {
        await newLine(tx, await openRun2(tx), orig.id);
        await reversal(tx);
      }),
    ).toBe("HIS12");
    // and a reversal with no newer running census is refused
    expect(await code(reversal)).toBe("HIS12");
    expect(await chargesOf(a.admission.id)).toHaveLength(1);
  }, 180_000);
});
