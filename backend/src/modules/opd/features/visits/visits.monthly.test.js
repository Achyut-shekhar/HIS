// The monthly OPD measures (slice 37): opd.consultations, opd.consultations_new and opd.wait_median_minutes. Visits are made through the API (registered, paid, called), then
// finished or moved as the owner (the database stamps its own clock): status, service date and the token, call and completion times. Synthetic data only.
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "#test/helpers.js";
import { createPatient, doctorIn, openSession, opdWorld, pay, postVisit, visitBody } from "#test/opd-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { consultationsMonthly, consultationsNewMonthly, waitMedianMonthly } from "./visits.monthly.js";

let ctx;
let w;
let d2;
const hospital = (m, range) => m.hospital(ctx.prisma, range);
const byDoctor = (m, range) => m.byDoctor(ctx.prisma, range);

/** A paid, called visit with `doctor` (a NEW visit): { id, uhid }. */
async function visitWith(doctor) {
  const patient = await createPatient(ctx.prisma);
  const created = await postVisit(w.frontOffice.browser, patient.id, visitBody(w, { doctorStaffId: doctor.staffId }));
  if (created.status !== 201) throw new Error(`visit -> ${created.status}`);
  const paid = await pay(w.cashier.browser, created.body.visit.id, { mode: "CASH", expectedAmountPaise: w.cashPaise });
  if (paid.status !== 201) throw new Error(`payment -> ${paid.status}`);
  const called = await doctor.browser.post(`/api/v1/opd/visits/${created.body.visit.id}/call`, { version: paid.body.visit.version });
  if (called.status !== 200) throw new Error(`call -> ${called.status}`);
  return { id: created.body.visit.id, uhid: patient.uhid };
}

/** Finishes the visit on service date `date`: token at 10:00 IST, called `waitMin` minutes later, completed ten minutes after that. `type` is its visit type. */
const complete = (v, date, waitMin, type = "NEW") =>
  ownerSql(
    ["encounter"],
    `UPDATE encounter SET status = 'COMPLETED', service_date = $2::date, visit_type = $5::opd_visit_type, token_issued_at = $3::timestamptz,
            called_at = $3::timestamptz + $4 * interval '1 minute', completed_at = $3::timestamptz + ($4 + 10) * interval '1 minute' WHERE id = $1::uuid`,
    [v.id, date, stamp(date, "10:00:00"), waitMin, type],
  );

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await opdWorld(ctx);
  const session = await openSession(w.cashier.browser);
  if (session.status !== 201) throw new Error(`cashier session -> ${session.status}`);
  d2 = await doctorIn(ctx, w.department.id);
}, 240_000);
afterAll(() => ctx.close());

describe("opd.consultations, opd.consultations_new and opd.wait_median_minutes", () => {
  const range = { from: "2023-05-01", to: "2023-05-31" };
  it("count the completed OPD visits of the month by service date, split by doctor, the new ones, and the median wait from token to call; null and empty without visits", async () => {
    const v1 = await visitWith(w.doctor);
    await complete(v1, "2023-05-01", 10);
    const v2 = await visitWith(w.doctor);
    await complete(v2, "2023-05-31", 20);
    const v3 = await visitWith(w.doctor);
    await complete(v3, "2023-05-15", 30, "FOLLOW_UP");
    const v8 = await visitWith(d2);
    await complete(v8, "2023-05-05", 40);
    const v9 = await visitWith(d2);
    await complete(v9, "2023-05-06", 50, "FOLLOW_UP");
    // left out: the day before and the day after the month; a visit not completed (still waiting, moved into the month); an emergency encounter completed in the month
    await complete(await visitWith(w.doctor), "2023-04-30", 99);
    await complete(await visitWith(w.doctor), "2023-06-01", 99);
    const open = await visitWith(w.doctor);
    await ownerSql(["encounter"], "UPDATE encounter SET service_date = '2023-05-10', status = 'IN_CONSULTATION' WHERE id = $1::uuid", [open.id]);
    const emergency = await visitWith(w.doctor);
    await complete(emergency, "2023-05-12", 99);
    await ownerSql(["encounter"], "UPDATE encounter SET type = 'EMERGENCY', token_no = NULL, token_issued_at = NULL WHERE id = $1::uuid", [emergency.id]);

    expect(await hospital(consultationsMonthly(), range)).toBe(5);
    expect(await hospital(consultationsNewMonthly(), range)).toBe(3);
    expect(await byDoctor(consultationsMonthly(), range)).toEqual(new Map([[w.doctor.staffId, 3], [d2.staffId, 2]]));
    expect(await byDoctor(consultationsNewMonthly(), range)).toEqual(new Map([[w.doctor.staffId, 2], [d2.staffId, 1]]));
    expect(await hospital(waitMedianMonthly(), range)).toBe(30); // 10, 20, 30, 40, 50
    expect(await hospital(waitMedianMonthly(), { from: "2023-05-01", to: "2023-05-05" })).toBe(25); // 10 and 40
    expect(waitMedianMonthly().byDoctor).toBeUndefined();
    // a doctor with no completed visit in the range is not in the map (no zero entries)
    expect(await byDoctor(consultationsMonthly(), { from: "2023-05-05", to: "2023-05-05" })).toEqual(new Map([[d2.staffId, 1]]));
    // an empty month: zero, no median, no doctors
    const empty = { from: "2023-02-01", to: "2023-02-28" };
    expect(await hospital(consultationsMonthly(), empty)).toBe(0);
    expect(await hospital(waitMedianMonthly(), empty)).toBeNull();
    expect((await byDoctor(consultationsNewMonthly(), empty)).size).toBe(0);
    // counts only: no patient number in anything returned
    const shown = JSON.stringify([await hospital(consultationsMonthly(), range), [...(await byDoctor(consultationsMonthly(), range))], await hospital(waitMedianMonthly(), range)]);
    expect(shown).not.toContain(v1.uhid);
    expect(shown).not.toContain(v8.uhid);
  });
});
