// The monthly measures of the inpatient stays (slice 37): ip.stays_ended (+ _death, _lama), ip.stay_days_tenths, ip.admissions and ip.readmissions_30d, with their byDoctor splits.
// Admissions are made through the API (as the daily measures' tests do); their times, their consultant and their patient, and the rows that end a stay, are placed as the owner.
// Each test has its own month in 2023, so no two share a record. Synthetic data only.
import { randomUUID } from "node:crypto";
import { ensureBeds } from "#modules/inpatient/index.js";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "#test/helpers.js";
import { inWard, ipWorld } from "#test/inpatient-fixtures.js";
import { doctorIn } from "#test/opd-fixtures.js";
import { ownerSql, stamp, withTriggersOff } from "#test/rf3-fixtures.js";
import { admissionsMonthly, readmissionsMonthly, stayDaysTenthsMonthly, staysEndedDeathMonthly, staysEndedLamaMonthly, staysEndedMonthly } from "./admissions.monthly.js";

let ctx;
let w;
let beds = [];
let d2;
const month = (from, to) => ({ from, to });
const hospital = (m, range) => m.hospital(ctx.prisma, range);
const byDoctor = (m, range) => m.byDoctor(ctx.prisma, range);

/** An admission made through the API, its start moved to `startedAt`. */
async function admit(startedAt) {
  const bed = beds.pop();
  if (!bed) throw new Error("the test ran out of beds");
  const { admission } = await inWard(ctx, w, bed);
  await ownerSql(["admission"], "UPDATE admission SET started_at = $2::timestamptz WHERE id = $1::uuid", [admission.id, startedAt]);
  return admission;
}

const setConsultant = (admission, staffId) => ownerSql(["admission"], "UPDATE admission SET consultant_staff_id = $2::uuid WHERE id = $1::uuid", [admission.id, staffId]);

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
  d2 = await doctorIn(ctx, w.o.department.id);
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const codes = Array.from({ length: 30 }, (_, i) => `${tag}-N${i}`);
  await ensureBeds(ctx.prisma, [{ unitId: w.wardA.id, bedClass: "GENERAL", codes }]);
  beds = (await ownerSql(["bed"], "SELECT id::text AS id FROM bed WHERE code = ANY($1::text[])", [codes])).rows.map((r) => r.id);
}, 300_000);
afterAll(() => ctx.close());

describe("ip.admissions", () => {
  const range = month("2023-03-01", "2023-03-31");
  it("counts the admissions started in the month (00:00:00 IST on the 1st in, 23:59:59 on the 31st in, a second either side out), the cancelled left out, and splits by consultant", async () => {
    expect(await hospital(admissionsMonthly(), range)).toBe(0);
    await admit(stamp("2023-02-28", "23:59:59"));
    const first = await admit(stamp("2023-03-01", "00:00:00"));
    await admit(stamp("2023-03-31", "23:59:59"));
    await admit(stamp("2023-04-01", "00:00:00"));
    const gone = await admit(stamp("2023-03-10", "12:00:00"));
    await ownerSql(["admission"], "UPDATE admission SET status = 'CANCELLED', ward_arrived_at = NULL, cancelled_at = now(), cancel_reason = 'Test case' WHERE id = $1::uuid", [gone.id]);
    await setConsultant(first, d2.staffId);
    expect(await hospital(admissionsMonthly(), range)).toBe(2);
    const split = await byDoctor(admissionsMonthly(), range);
    expect(split).toEqual(new Map([[w.consultant.staffId, 1], [d2.staffId, 1]]));
    expect(await hospital(admissionsMonthly(), range)).toBe(2); // counted again, the same
    expect([...(await byDoctor(admissionsMonthly(), month("2023-03-02", "2023-03-30"))).keys()]).toEqual([]); // no zero entries
  });
});

describe("ip.stays_ended, _death and _lama", () => {
  const range = month("2023-04-01", "2023-04-30");
  it("count the stays that ended in the month by the end time, each kind, and split by consultant without zeros", async () => {
    const stays = [
      ["DISCHARGED", stamp("2023-03-31", "23:59:59")],
      ["DISCHARGED", stamp("2023-04-01", "00:00:00")],
      ["DEATH", stamp("2023-04-15", "03:30:00")],
      ["LAMA", stamp("2023-04-20", "10:00:00")],
      ["LAMA", stamp("2023-04-30", "23:59:59")],
      ["DISCHARGED", stamp("2023-05-01", "00:00:00")],
    ];
    const made = [];
    for (const [kind, at] of stays) {
      const a = await admit(stamp("2023-01-10", "10:00:00"));
      await endStay(a, kind, at);
      made.push(a);
    }
    await setConsultant(made[3], d2.staffId); // the 20 April LAMA is d2's
    expect(await hospital(staysEndedMonthly(), range)).toBe(4);
    expect(await hospital(staysEndedDeathMonthly(), range)).toBe(1);
    expect(await hospital(staysEndedLamaMonthly(), range)).toBe(2);
    expect(await byDoctor(staysEndedMonthly(), range)).toEqual(new Map([[w.consultant.staffId, 3], [d2.staffId, 1]]));
    expect(await byDoctor(staysEndedDeathMonthly(), range)).toEqual(new Map([[w.consultant.staffId, 1]]));
    expect(await byDoctor(staysEndedLamaMonthly(), range)).toEqual(new Map([[w.consultant.staffId, 1], [d2.staffId, 1]]));
    expect(await hospital(staysEndedMonthly(), range)).toBe(4);
  });
});

describe("ip.stay_days_tenths", () => {
  const range = month("2023-08-01", "2023-08-31");
  it("sums ended minus started in tenths of a day, each stay rounded half up (exactly 6 hours is 3 tenths), for the stays that ended in the month only; by consultant", async () => {
    expect(await hospital(stayDaysTenthsMonthly(), range)).toBe(0);
    const s1 = await admit(stamp("2023-08-01", "10:00:00"));
    await endStay(s1, "DISCHARGED", stamp("2023-08-03", "10:00:00")); // 2 days: 20
    const s2 = await admit(stamp("2023-08-12", "06:00:00"));
    await endStay(s2, "DEATH", stamp("2023-08-12", "12:00:00")); // 6 hours: 2.5 -> 3
    const s3 = await admit(stamp("2023-08-20", "06:00:00"));
    await endStay(s3, "LAMA", stamp("2023-09-01", "00:00:00")); // ends after the month: left out
    await setConsultant(s2, d2.staffId);
    expect(await hospital(stayDaysTenthsMonthly(), range)).toBe(23);
    expect(await byDoctor(stayDaysTenthsMonthly(), range)).toEqual(new Map([[w.consultant.staffId, 20], [d2.staffId, 3]]));
    expect(await hospital(staysEndedMonthly(), range)).toBe(2);
  });
});

describe("ip.readmissions_30d", () => {
  const range = month("2023-06-01", "2023-06-30");
  it("counts the admissions of the month whose patient had another stay end in the 30 days before, not an older one nor the patient's own admission's end, and returns no patient data", async () => {
    const p1 = await admit(stamp("2023-05-01", "09:00:00"));
    await endStay(p1, "DISCHARGED", stamp("2023-05-20", "09:00:00")); // 21 days before 10 June
    const p2 = await admit(stamp("2023-04-01", "09:00:00"));
    await endStay(p2, "DISCHARGED", stamp("2023-05-01", "09:00:00")); // 40 days before 10 June
    const a = await admit(stamp("2023-06-10", "09:00:00"));
    const b = await admit(stamp("2023-06-10", "09:00:00"));
    const c = await admit(stamp("2023-06-12", "09:00:00"));
    const patientOf = async (adm) => (await ownerSql([], "SELECT patient_id::text AS p FROM admission WHERE id = $1::uuid", [adm.id])).rows[0].p;
    const same = (target, source) => ownerSql(["admission", "admission_end"], "UPDATE admission SET patient_id = $2::uuid WHERE id = $1::uuid", [target.id, source]);
    await same(a, await patientOf(p1));
    await same(b, await patientOf(p2));
    expect(await hospital(admissionsMonthly(), range)).toBe(3);
    const n = await hospital(readmissionsMonthly(), range);
    expect(n).toBe(1);
    expect(readmissionsMonthly().byDoctor).toBeUndefined(); // hospital only
    expect(c.id).toBeTruthy();
    // an ended stay of the patient the day after the new admission started is not "before" it
    await endStay(c, "DISCHARGED", stamp("2023-06-13", "09:00:00"));
    expect(await hospital(readmissionsMonthly(), range)).toBe(1);
    const uhids = (await ownerSql([], "SELECT uhid FROM patient p JOIN admission a ON a.patient_id = p.id WHERE a.id = ANY($1::uuid[])", [[a.id, b.id, c.id]])).rows.map((r) => r.uhid);
    expect(JSON.stringify({ n, all: await byDoctor(admissionsMonthly(), range) })).not.toMatch(new RegExp(uhids.join("|")));
  });
});
