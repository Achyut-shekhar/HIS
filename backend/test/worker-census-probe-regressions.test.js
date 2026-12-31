// Regression tests for the slice 17 review findings (worker and census), each failing before its fix:
//   F1 a third census version corrects a line version 2 carried (charge_guard counted the SUCCEEDED base as a carrier, HIS12)
//   F2 a Run again that failed part-way is offered again by the day's page (canRerun) and the API resumes it
//   F3 a bed class whose room service is priced per doctor does not fail the census (the visit's doctor goes on the charge)
//   F4 a late census charges the room service the class had at the census instant
//   F5 a late census counts the beds that were active at the census instant
//   F6 reactivating a bed of an inactive ward is refused at proposal with a stated reason, never by a failed approval
// (F7 is the existing db-guarantees test "each table has exactly the triggers its audit mode promises".)
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { censusInstantIso } from "@his/shared/census-rules";
import { ensureBeds } from "#modules/inpatient/index.js";
import { takeCensus } from "#modules/inpatient/features/census/census.engine.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { withJobTx } from "#platform/jobs/index.js";
import { setSetting, SETTING_KEYS } from "#platform/settings/index.js";
import { approvedTariffs, createService, createTestContext, createUnit, loginAs, ownerExec } from "#test/helpers.js";
import { allot, IP, ipWorld, key, receive, ROOM_PAISE, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";

let ctx;
let w;
const sql = async (text, params) => (await ownerExec(text, params)).rows;
const T = (date, sec = 0) => new Date(new Date(censusInstantIso(date)).getTime() + sec * 1000).toISOString();
const silent = pino({ level: "silent" });
const run = (date, triggeredBy = "SCHEDULER") => takeCensus({ date, triggeredBy, runTx: (fn, o) => withJobTx(ctx.prisma, fn, o), log: silent });

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await ipWorld(ctx);
  await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.CENSUS_FIRST_DATE, "2026-11-01"));
  await backdateTariffs(["BED-GENERAL", "BED-PRIVATE"]);
}, 240_000);
afterAll(() => ctx?.close());

async function backdateTariffs(codes) {
  await sql("ALTER TABLE tariff DISABLE TRIGGER tariff_before_write");
  await sql("ALTER TABLE tariff DISABLE TRIGGER his_stamp");
  try {
    await sql(
      `UPDATE tariff SET valid_from = '2026-01-01', created_at = '2026-01-01' WHERE service_id IN (SELECT id FROM billable_service WHERE code = ANY($1::text[])) AND valid_from > '2026-01-01'`,
      [codes],
    );
  } finally {
    await sql("ALTER TABLE tariff ENABLE TRIGGER his_stamp");
    await sql("ALTER TABLE tariff ENABLE TRIGGER tariff_before_write");
  }
}

async function withGuardsOff(tables, fn) {
  for (const [t, g] of tables) await sql(`ALTER TABLE ${t} DISABLE TRIGGER ${g}`);
  try {
    return await fn();
  } finally {
    for (const [t, g] of tables) await sql(`ALTER TABLE ${t} ENABLE TRIGGER ${g}`);
  }
}

/** A cash-fallback panel admission received in a new GENERAL bed of a new ward, its stay back-dated to `startedAt`. */
async function placed(startedAt) {
  const unit = await createUnit(ctx.prisma, { kind: "WARD" });
  const nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id });
  const code = `P${randomUUID().slice(0, 8).toUpperCase()}`;
  await ensureBeds(ctx.prisma, [{ unitId: unit.id, bedClass: "GENERAL", codes: [code] }]);
  const [{ id: bedId }] = await sql("SELECT id::text AS id FROM bed WHERE code = $1", [code]);
  const { requestId } = await waitingRequest(ctx, w);
  const a = await startAdmission(w, requestId, { over: { payer: { kind: "PANEL", priceListId: w.o.fallbackPanel.id, reference: "POL-1234" } } });
  const out = await receive(nurse, await allot(w, a, bedId));
  const admissionId = out.admission.id;
  await withGuardsOff(
    [["bed_stay", "bed_stay_guard"], ["admission", "admission_guard"], ["bed_state_event", "inpatient_frozen_guard"], ["bed", "his_stamp"], ["bed", "bed_guard"]],
    async () => {
      await sql("UPDATE bed_stay SET started_at = $2::timestamptz WHERE admission_id = $1", [admissionId, startedAt]);
      await sql("UPDATE bed_state_event SET at = $2::timestamptz WHERE bed_id = $1", [bedId, startedAt]);
      await sql("UPDATE bed SET created_at = $2::timestamptz - interval '2 days' WHERE id = $1", [bedId, startedAt]);
      await sql("UPDATE admission SET started_at = $2::timestamptz - interval '1 hour', allotted_at = $2::timestamptz, ward_arrived_at = $2::timestamptz WHERE id = $1", [admissionId, startedAt]);
    },
  );
  return { admissionId, bedId, unitId: unit.id };
}

/** GENERAL's room service set to `serviceId` through the real money-setup kind (billing executive proposes, billing head approves). */
async function setGeneralService(exec, head, serviceId) {
  const general = (await exec.browser.get(`${IP}/setup/money`)).body.classes.find((c) => c.code === "GENERAL");
  const proposed = await exec.browser.post(`${IP}/setup/money-proposals`, { note: null, change: { op: "CLASS_UPDATE", bedClass: "GENERAL", name: general.name, serviceId, baseVersion: general.version } }, key());
  expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
  const id = proposed.body.approvalId;
  const detail = await head.browser.get(`/api/v1/approvals/${id}`);
  const approved = await head.browser.post(`/api/v1/approvals/${id}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  return general.service.id;
}

const bedDayCharges = (admissionId) =>
  sql(
    `SELECT c.entry_type::text AS entry, c.amount_paise::text AS amount, s.code AS service FROM charge c JOIN admission a ON a.encounter_id = c.encounter_id
       JOIN billable_service s ON s.id = c.service_id WHERE a.id = $1 AND c.source_type = 'IPD_BED_DAY' ORDER BY c.created_at, c.entry_type`,
    [admissionId],
  );

// first in the file: a later run of the census backfills every earlier day, so this day must still be open
describe("D1: the history tables are written only by the change they record", () => {
  const DATE = "2026-11-13";
  it("his_app cannot forge a bed_class_service_event or bed_active_event; the bed-day keeps the class's approved room service", async () => {
    const proc = await createService(ctx.prisma, { category: "PROCEDURE", name: `Probe procedure ${randomUUID().slice(0, 6)}` });
    await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: proc.code, amountPaise: 2_500_000 }]);
    await backdateTariffs([proc.code]);
    const a = await placed(T(DATE, -3600));
    const [general] = await sql("SELECT id::text AS id, service_id::text AS service FROM bed_class WHERE code = 'GENERAL'");
    const forged = await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.$executeRaw`INSERT INTO bed_class_service_event (bed_class_id, from_service_id, to_service_id, at) VALUES (${general.id}::uuid, ${proc.id}::uuid, ${general.service}::uuid, ${T(DATE, 1)}::timestamptz)`).then(() => true, () => false);
    const forgedActive = await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.$executeRaw`INSERT INTO bed_active_event (bed_id, from_active, to_active, at) VALUES (${a.bedId}::uuid, false, true, ${T(DATE, 1)}::timestamptz)`).then(() => true, () => false);
    await run(DATE);
    const charges = await bedDayCharges(a.admissionId);
    const [counts] = await sql(`SELECT u.occupied FROM census_unit_count u JOIN census_run r ON r.id = u.run_id WHERE r.census_date = $1::date AND r.version = 1 AND u.unit_id = $2`, [DATE, a.unitId]);
    expect({ forged, forgedActive, charges: charges.map((c) => `${c.entry}:${c.service}`), occupied: counts?.occupied }).toEqual({ forged: false, forgedActive: false, charges: ["CHARGE:BED-GENERAL"], occupied: 1 });
  }, 300_000);
});

describe("F1: a third version of a census corrects a line the second version carried", () => {
  const DATE = "2026-11-20";
  it("version 3 reverses the original charge and posts the corrected one", async () => {
    const a = await placed(T(DATE, -3600));
    await run(DATE);
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    const v2 = await head.browser.post(`${IP}/census/${DATE}/rerun`, { reason: "Checked again after the ward round" }, key());
    expect(v2.status).toBe(201);
    const [mine] = await sql("SELECT l.carried_from_id IS NOT NULL AS carried FROM census_line l JOIN census_run r ON r.id = l.run_id WHERE r.census_date = $1::date AND r.version = 2 AND l.admission_id = $2", [DATE, a.admissionId]);
    expect(mine).toEqual({ carried: true });
    await withGuardsOff([["bed_stay", "bed_stay_guard"], ["bed", "bed_guard"]], async () => {
      const [{ id: privateClass }] = await sql("SELECT id::text AS id FROM bed_class WHERE code = 'PRIVATE'");
      await sql("UPDATE bed SET bed_class_id = $2::uuid WHERE id = $1", [a.bedId, privateClass]);
      await sql("UPDATE bed_stay SET bed_class_id = $2::uuid WHERE admission_id = $1", [a.admissionId, privateClass]);
    });
    const v3 = await head.browser.post(`${IP}/census/${DATE}/rerun`, { reason: "The stay was in a private room at midnight" }, key());
    expect(v3.status).toBe(201);
    expect(v3.body.census.version).toBe(3);
    expect((await bedDayCharges(a.admissionId)).map((c) => `${c.entry}:${c.amount}`).sort()).toEqual([
      `CHARGE:${ROOM_PAISE.GENERAL}`,
      `CHARGE:${ROOM_PAISE.PRIVATE}`,
      `REVERSAL:${ROOM_PAISE.GENERAL}`,
    ]);
    const [run3] = await sql("SELECT status::text AS status FROM census_run WHERE census_date = $1::date AND version = 3", [DATE]);
    expect(run3.status).toBe("SUCCEEDED");
  }, 300_000);
});

describe("F2: a Run again that failed part-way can be finished from the screen", () => {
  const DATE = "2026-11-23";
  it("the day's page offers Run again for a FAILED latest version, which the API resumes", async () => {
    await placed(T(DATE, -3600));
    await run(DATE);
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    await sql("ALTER TABLE census_unit_count ADD CONSTRAINT wkchk_fail CHECK (occupied < 0) NOT VALID");
    let failed;
    try {
      failed = await head.browser.post(`${IP}/census/${DATE}/rerun`, { reason: "A stay was corrected after the first run" }, key());
    } finally {
      await sql("ALTER TABLE census_unit_count DROP CONSTRAINT IF EXISTS wkchk_fail");
    }
    expect(failed.status).toBeGreaterThanOrEqual(400);
    const [v2] = await sql("SELECT status::text AS status FROM census_run WHERE census_date = $1::date AND version = 2", [DATE]);
    expect(v2.status).toBe("FAILED");
    const page = (await head.browser.get(`${IP}/census/${DATE}`)).body.census;
    expect(page.status).toBe("FAILED");
    expect(page.canRerun).toBe(true);
    const resumed = await head.browser.post(`${IP}/census/${DATE}/rerun`, { reason: "Finishing the correction that failed" }, key());
    expect(resumed.status).toBe(201);
    expect(resumed.body.census).toMatchObject({ version: 2, status: "SUCCEEDED" });
  }, 300_000);

  it("a RUNNING latest version offers Run again only when its heartbeat is stale", async () => {
    const date = "2026-11-22";
    await placed(T(date, -3600));
    await run(date);
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    await sql("INSERT INTO census_run (census_date, version, as_of, triggered_by, reason) VALUES ($1::date, 2, $2::timestamptz, 'PERSON', 'Interrupted by a restart')", [date, censusInstantIso(date)]);
    expect((await head.browser.get(`${IP}/census/${date}`)).body.census.canRerun).toBe(false);
    await withGuardsOff([["census_run", "census_run_guard"], ["census_run", "his_stamp"]], () =>
      sql("UPDATE census_run SET heartbeat_at = now() - interval '10 minutes' WHERE census_date = $1::date AND version = 2", [date]),
    );
    expect((await head.browser.get(`${IP}/census/${date}`)).body.census.canRerun).toBe(true);
  }, 300_000);
});

describe("F3: a room service priced per doctor does not stop the census", () => {
  const DATE = "2026-11-26";
  it("the bed-day of a class whose room service is doctor-priced is charged (or queued), and the run succeeds", async () => {
    const svc = await createService(ctx.prisma, { category: "ACCOMMODATION", doctorPricing: true, name: `Consultant suite ${randomUUID().slice(0, 6)}` });
    await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: svc.code, amountPaise: 300_000 }]);
    await backdateTariffs([svc.code]);
    const exec = await loginAs(ctx, { roles: ["billing_executive"] });
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    const generalService = await setGeneralService(exec, head, svc.id);
    try {
      const a = await placed(T(DATE, -3600));
      // the class was switched to the doctor-priced service before the census instant (F4 reads a class's service as of the instant)
      await withGuardsOff([["bed_class_service_event", "inpatient_frozen_guard"], ["bed_class_service_event", "his_stamp"]], () =>
        sql("UPDATE bed_class_service_event SET at = $1::timestamptz WHERE to_service_id = $2::uuid", [T(DATE, -86400), svc.id]),
      );
      const out = await run(DATE).then(
        (r) => ({ ok: true, counts: r.counts }),
        (err) => ({ ok: false, code: err?.meta?.driverAdapterError?.cause?.originalCode ?? err?.code }),
      );
      const [row] = await sql("SELECT status::text AS status, error_code FROM census_run WHERE census_date = $1::date AND version = 1", [DATE]);
      expect({ out: out.ok, row }).toEqual({ out: true, row: { status: "SUCCEEDED", error_code: null } });
      const [{ n }] = await sql(
        `SELECT (SELECT count(*)::int FROM charge c WHERE c.encounter_id = a.encounter_id AND c.source_type = 'IPD_BED_DAY') +
                (SELECT count(*)::int FROM charge_exception x WHERE x.encounter_id = a.encounter_id AND x.source_type = 'IPD_BED_DAY') AS n
           FROM admission a WHERE a.id = $1`,
        [a.admissionId],
      );
      expect(n).toBe(1);
    } finally {
      await setGeneralService(exec, head, generalService);
    }
  }, 300_000);
});

describe("F4: a late census charges the room service the class had at midnight", () => {
  const DATE = "2026-11-24";
  it("a class's room service changed after midnight does not re-price the day that had ended", async () => {
    const a = await placed(T(DATE, -3600));
    const exec = await loginAs(ctx, { roles: ["billing_executive"] });
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    const [{ id: privateService }] = await sql("SELECT id::text AS id FROM billable_service WHERE code = 'BED-PRIVATE'");
    const generalService = await setGeneralService(exec, head, privateService);
    try {
      await run(DATE, "SWEEPER");
      const charges = (await bedDayCharges(a.admissionId)).filter((c) => c.entry === "CHARGE");
      expect(charges).toEqual([{ entry: "CHARGE", amount: String(ROOM_PAISE.GENERAL), service: "BED-GENERAL" }]);
    } finally {
      await setGeneralService(exec, head, generalService);
    }
  }, 300_000);
});

describe("F5: a late census counts the beds that were active at midnight", () => {
  const DATE = "2026-11-27";
  it("a vacant bed deactivated after midnight is still counted vacant in the day's frozen counts", async () => {
    const unit = await createUnit(ctx.prisma, { kind: "WARD" });
    const codes = [1, 2].map(() => `K${randomUUID().slice(0, 8).toUpperCase()}`);
    await ensureBeds(ctx.prisma, [{ unitId: unit.id, bedClass: "GENERAL", codes }]);
    await sql("ALTER TABLE bed DISABLE TRIGGER his_stamp");
    await sql("ALTER TABLE bed DISABLE TRIGGER bed_guard");
    try {
      await sql("UPDATE bed SET created_at = $2::timestamptz WHERE code = ANY($1::text[])", [codes, T(DATE, -5 * 86400)]);
    } finally {
      await sql("ALTER TABLE bed ENABLE TRIGGER bed_guard");
      await sql("ALTER TABLE bed ENABLE TRIGGER his_stamp");
    }
    const [bed] = await sql("SELECT id::text AS id, version FROM bed WHERE code = $1", [codes[0]]);
    const proposed = await w.desk.browser.post(`${IP}/setup/bed-proposals`, { note: null, change: { op: "BED_SET_ACTIVE", bedId: bed.id, active: false, baseVersion: bed.version } }, key());
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const id = proposed.body.approvalId;
    const detail = await w.ms.browser.get(`/api/v1/approvals/${id}`);
    const approved = await w.ms.browser.post(`/api/v1/approvals/${id}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    await run(DATE, "SWEEPER");
    const counts = await sql(
      `SELECT u.occupied, u.vacant_clean AS "vacantClean" FROM census_unit_count u JOIN census_run r ON r.id = u.run_id
        WHERE r.census_date = $1::date AND r.version = 1 AND u.unit_id = $2`,
      [DATE, unit.id],
    );
    expect(counts).toEqual([{ occupied: 0, vacantClean: 2 }]);
  }, 300_000);
});

describe("F6: reactivating a bed of an inactive ward", () => {
  async function decided(change) {
    const proposed = await w.desk.browser.post(`${IP}/setup/bed-proposals`, { note: null, change }, key());
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const id = proposed.body.approvalId;
    const detail = await w.ms.browser.get(`/api/v1/approvals/${id}`);
    return w.ms.browser.post(`/api/v1/approvals/${id}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
  }
  it("is refused at proposal with a stated reason, and a waiting one is blocked with a reason when the ward goes off first", async () => {
    const unit = await createUnit(ctx.prisma, { kind: "WARD" });
    const code = `R${randomUUID().slice(0, 8).toUpperCase()}`;
    await ensureBeds(ctx.prisma, [{ unitId: unit.id, bedClass: "GENERAL", codes: [code] }]);
    const bed = async () => (await sql("SELECT id::text AS id, version FROM bed WHERE code = $1", [code]))[0];
    const ward = async () => (await sql("SELECT version FROM unit WHERE id = $1", [unit.id]))[0];
    expect((await decided({ op: "BED_SET_ACTIVE", bedId: (await bed()).id, active: false, baseVersion: (await bed()).version })).status).toBe(200);
    // the reactivation waits while the ward is still active ...
    const b = await bed();
    const waiting = await w.desk.browser.post(`${IP}/setup/bed-proposals`, { note: null, change: { op: "BED_SET_ACTIVE", bedId: b.id, active: true, baseVersion: b.version } }, key());
    expect(waiting.status).toBe(201);
    // ... then the ward is deactivated (every bed is inactive): approving the waiting reactivation is refused with a reason, not a 500
    expect((await decided({ op: "WARD_SET_ACTIVE", unitId: unit.id, active: false, baseVersion: (await ward()).version })).status).toBe(200);
    const detail = await w.ms.browser.get(`/api/v1/approvals/${waiting.body.approvalId}`);
    expect(detail.body.request.blockedBy ?? detail.body.review?.blocked).toBeTruthy();
    const refused = await w.ms.browser.post(`/api/v1/approvals/${waiting.body.approvalId}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
    expect(refused.status).toBe(422);
    // a new proposal is refused at once
    const again = await w.desk.browser.post(`${IP}/setup/bed-proposals`, { note: null, change: { op: "BED_SET_ACTIVE", bedId: b.id, active: true, baseVersion: b.version } }, key());
    expect(again.status).toBe(409); // the earlier one still waits
    const [r] = await sql("SELECT status::text AS status FROM approval_request WHERE id = $1", [waiting.body.approvalId]);
    expect(r.status).toBe("PENDING");
  }, 240_000);
});

describe("D3: a bed of an inactive ward", () => {
  it("is listed with canReactivate false, matching the 422 the proposal answers", async () => {
    const unit = await createUnit(ctx.prisma, { kind: "WARD" });
    const code = `Q${randomUUID().slice(0, 8).toUpperCase()}`;
    await ensureBeds(ctx.prisma, [{ unitId: unit.id, bedClass: "GENERAL", codes: [code] }]);
    const decide = async (change) => {
      const proposed = await w.desk.browser.post(`${IP}/setup/bed-proposals`, { note: null, change }, key());
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
      const id = proposed.body.approvalId;
      const detail = await w.ms.browser.get(`/api/v1/approvals/${id}`);
      const approved = await w.ms.browser.post(`/api/v1/approvals/${id}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
      expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    };
    const bed = async () => (await sql("SELECT id::text AS id, version FROM bed WHERE code = $1", [code]))[0];
    const b0 = await bed();
    await decide({ op: "BED_SET_ACTIVE", bedId: b0.id, active: false, baseVersion: b0.version });
    const [{ version: wardVersion }] = await sql("SELECT version FROM unit WHERE id = $1", [unit.id]);
    await decide({ op: "WARD_SET_ACTIVE", unitId: unit.id, active: false, baseVersion: wardVersion });
    const listed = (await w.desk.browser.get(`${IP}/setup/wards`)).body.wards.find((x) => x.id === unit.id).beds.find((x) => x.code === code);
    const b1 = await bed();
    const proposed = await w.desk.browser.post(`${IP}/setup/bed-proposals`, { note: null, change: { op: "BED_SET_ACTIVE", bedId: b1.id, active: true, baseVersion: b1.version } }, key());
    expect({ canReactivate: listed.canReactivate, proposal: proposed.status }).toEqual({ canReactivate: false, proposal: 422 });
  }, 240_000);
});
