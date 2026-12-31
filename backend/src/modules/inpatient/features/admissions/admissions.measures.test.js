// The inpatient daily numbers (slice 36): ipd.admissions, ipd.admissions_from_opd, ipd.discharges, ipd.deaths, ipd.lama. Admissions are made through the API (from OPD requests);
// their times, and the rows that end a stay (a planned discharge needs a whole bill and gate pass journey, tested elsewhere), are placed as the owner. Synthetic data only.
import { randomUUID } from "node:crypto";
import { ensureBeds } from "#modules/inpatient/index.js";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createTestContext } from "#test/helpers.js";
import { inWard, ipWorld } from "#test/inpatient-fixtures.js";
import { ownerSql, stamp, withTriggersOff } from "#test/rf3-fixtures.js";
import { admissionsFromOpdMeasure, admissionsMeasure, deathsMeasure, dischargesMeasure, lamaMeasure } from "./admissions.measures.js";

let ctx;
let w;
let beds = [];
const count = (m, date) => m.count(ctx.prisma, { date });
const base = addDays(hospitalDate(new Date()), -700);

/** An admission made through the API (IN_WARD, from an OPD request), its start moved to `startedAt`. */
async function admit(startedAt) {
  const bed = beds.pop();
  if (!bed) throw new Error("the test ran out of beds");
  const { admission } = await inWard(ctx, w, bed);
  await ownerSql(["admission"], "UPDATE admission SET started_at = $2::timestamptz WHERE id = $1::uuid", [admission.id, startedAt]);
  return admission;
}

/** Ends the admission's stay as `kind` at `at`, the rows the stay-end journeys write (end record, gate pass and final bill), placed directly. */
async function endStay(admission, kind, at) {
  await withTriggersOff(["admission", "admission_end", "ip_end_record", "ip_gate_pass", "ip_bill", "bed_stay"], async (c) => {
    const staff = (await c.query("SELECT consultant_staff_id::text AS s FROM admission WHERE id = $1::uuid", [admission.id])).rows[0].s;
    let gate = null;
    let endRecord = null;
    if (kind === "DISCHARGED") {
      const bill = await c.query(
        `INSERT INTO ip_bill (number, kind, admission_id, patient_id, encounter_id, price_list_id, made_at, billed_through, charges_paise, reversals_paise, credits_paise, discounts_paise, net_charges_paise,
                              deposits_paise, settlements_paise, deposit_refunds_paid_paise, balance_paise)
         SELECT 'FB-2026-' || lpad((floor(random() * 900000) + 100000)::text, 6, '0'), 'FINAL', a.id, a.patient_id, a.encounter_id, a.price_list_id, $2::timestamptz, $2::date, 0, 0, 0, 0, 0, 0, 0, 0, 0 FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
        [admission.id, at],
      );
      gate = (
        await c.query(
          `INSERT INTO ip_gate_pass (number, admission_id, patient_id, final_bill_id, status, issued_by_staff_id, issued_at, used_at, used_by_staff_id)
           SELECT 'GP-2026-' || lpad((floor(random() * 900000) + 100000)::text, 6, '0'), a.id, a.patient_id, $2::uuid, 'USED', $3::uuid, $4::timestamptz, $4::timestamptz, $3::uuid FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
          [admission.id, bill.rows[0].id, staff, at],
        )
      ).rows[0].id;
    } else {
      endRecord = (
        await c.query(
          `INSERT INTO ip_end_record (admission_id, patient_id, kind, status, event_at, recorded_by_staff_id, recorded_at, ended_at, balance_paise, dues_status)
           SELECT a.id, a.patient_id, $2, 'ENDED', $3::timestamptz, $4::uuid, $3::timestamptz, $3::timestamptz, 0, 'SETTLED' FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
          [admission.id, kind, at, staff],
        )
      ).rows[0].id;
    }
    await c.query("UPDATE admission SET status = 'ENDED' WHERE id = $1::uuid", [admission.id]);
    await c.query(
      `INSERT INTO admission_end (admission_id, patient_id, kind, ended_at, gate_pass_id, end_record_id, recorded_by_staff_id)
       SELECT a.id, a.patient_id, $2::admission_end_kind, $3::timestamptz, $4::uuid, $5::uuid, $6::uuid FROM admission a WHERE a.id = $1::uuid`,
      [admission.id, kind, at, gate, endRecord, staff],
    );
  });
}

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await ipWorld(ctx);
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const codes = Array.from({ length: 24 }, (_, i) => `${tag}-M${i}`);
  await ensureBeds(ctx.prisma, [{ unitId: w.wardA.id, bedClass: "GENERAL", codes }]);
  beds = (await ownerSql(["bed"], "SELECT id::text AS id FROM bed WHERE code = ANY($1::text[])", [codes])).rows.map((r) => r.id);
}, 240_000);
afterAll(() => ctx.close());

describe("ipd.admissions and ipd.admissions_from_opd", () => {
  it("counts the admissions started on the hospital date (23:59:59 IST in, 00:00:00 IST out), the cancelled left out, and only the OPD ones for the second number", async () => {
    const date = addDays(base, 0);
    expect(await count(admissionsMeasure(), date)).toBe(0);
    await admit(stamp(addDays(date, -1), "23:59:59"));
    const a = await admit(stamp(date, "00:00:00"));
    const b = await admit(stamp(date, "23:59:59"));
    await admit(stamp(addDays(date, 1), "00:00:00"));
    const gone = await admit(stamp(date, "12:00:00"));
    await ownerSql(["admission"], "UPDATE admission SET status = 'CANCELLED', ward_arrived_at = NULL, cancelled_at = now(), cancel_reason = 'Test case' WHERE id = $1::uuid", [gone.id]);
    const cancelled = (await ownerSql(["admission"], "SELECT status::text AS s FROM admission WHERE id = $1::uuid", [gone.id])).rows[0].s === "CANCELLED";
    expect(cancelled).toBe(true);
    expect(await count(admissionsMeasure(), date)).toBe(2);
    expect(await count(admissionsFromOpdMeasure(), date)).toBe(2);
    // an admission whose request came from the emergency department is an admission, not one from OPD
    await ownerSql(["encounter"], "UPDATE encounter SET type = 'EMERGENCY', token_no = NULL, token_issued_at = NULL WHERE id = (SELECT q.source_encounter_id FROM admission a JOIN admission_request q ON q.id = a.admission_request_id WHERE a.id = $1::uuid)", [a.id]);
    expect(await count(admissionsMeasure(), date)).toBe(2);
    expect(await count(admissionsFromOpdMeasure(), date)).toBe(1);
    expect(b.id).toBeTruthy();
    expect(await count(admissionsMeasure(), date)).toBe(2); // the same date counted again gives the same number
  });
});

describe("ipd.discharges, ipd.deaths and ipd.lama", () => {
  it("count the stays that ended each way on the hospital date, by the time they ended", async () => {
    const date = addDays(base, 5);
    const stays = [
      ["DISCHARGED", stamp(addDays(date, -1), "23:59:59")],
      ["DISCHARGED", stamp(date, "00:00:00")],
      ["DISCHARGED", stamp(date, "23:59:59")],
      ["DEATH", stamp(date, "03:30:00")],
      ["LAMA", stamp(date, "10:00:00")],
      ["LAMA", stamp(date, "11:00:00")],
      ["LAMA", stamp(addDays(date, 1), "00:00:00")],
    ];
    for (const [kind, at] of stays) await endStay(await admit(addDays(date, -3) + "T05:00:00Z"), kind, at);
    expect(await count(dischargesMeasure(), date)).toBe(2);
    expect(await count(deathsMeasure(), date)).toBe(1);
    expect(await count(lamaMeasure(), date)).toBe(2);
    expect(await count(dischargesMeasure(), addDays(date, -1))).toBe(1);
    expect(await count(lamaMeasure(), addDays(date, 1))).toBe(1);
  });
});
