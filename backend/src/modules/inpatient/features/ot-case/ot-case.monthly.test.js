// The monthly measure ot.cases_closed (slice 37): OT cases CLOSED in the month by the hospital date of closed_at (both edges, IST), a case still in progress left out, and the
// split by the booking's surgeon without zeros. Bookings are made through the API; the case rows are placed as the owner (closing one through the API is tested with the daily
// measure). Synthetic data only.
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "#test/helpers.js";
import { booked, otWorld } from "#test/ot-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { wardPatient } from "#test/ward-care-fixtures.js";
import { casesClosedMonthly } from "./ot-case.monthly.js";

let ctx;
let w;
let admission;
const range = { from: "2023-07-01", to: "2023-07-31" };

/** A case for a fresh booking whose surgeon is `surgeonStaffId`: CLOSED at `closedAt`, or IN_PROGRESS when it is null. */
async function caseOf(surgeonStaffId, closedAt) {
  const b = await booked(w, admission);
  await ownerSql(["ot_booking"], "UPDATE ot_booking SET surgeon_staff_id = $2::uuid WHERE id = $1::uuid", [b.id, surgeonStaffId]);
  await ownerSql(
    ["ot_case"],
    `INSERT INTO ot_case (booking_id, patient_id, in_ot_at, status, closed_by_id, closed_at)
     SELECT b.id, b.patient_id, coalesce($2::timestamptz, now()) - interval '1 hour', CASE WHEN $2::timestamptz IS NULL THEN 'IN_PROGRESS' ELSE 'CLOSED' END,
            CASE WHEN $2::timestamptz IS NULL THEN NULL ELSE b.created_by_id END, $2::timestamptz FROM ot_booking b WHERE b.id = $1::uuid`,
    [b.id, closedAt],
  );
}

beforeAll(async () => {
  const days = 30 * 24 * 3600;
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: days, SESSION_IDLE_SEC: days, SESSION_MAX_SEC: days } });
  w = await otWorld(ctx, { name: "monthly-cases" });
  admission = (await wardPatient(ctx, w)).admission;
}, 300_000);
afterAll(() => ctx.close());

describe("ot.cases_closed", () => {
  it("counts the cases closed in the month (00:00:00 IST on the 1st in, 23:59:59 on the 31st in, a second either side out), not one in progress, and splits by the booked surgeon", async () => {
    const m = casesClosedMonthly();
    expect(await m.hospital(ctx.prisma, range)).toBe(0);
    const other = w.anaesthetist.staffId; // any other staff member stands in as a second surgeon
    await caseOf(w.surgeon.staffId, stamp("2023-07-01", "00:00:00"));
    await caseOf(other, stamp("2023-07-31", "23:59:59"));
    await caseOf(w.surgeon.staffId, stamp("2023-07-20", "12:00:00"));
    await caseOf(w.surgeon.staffId, stamp("2023-06-30", "23:59:59"));
    await caseOf(other, stamp("2023-08-01", "00:00:00"));
    await caseOf(other, null); // in progress
    expect(await m.hospital(ctx.prisma, range)).toBe(3);
    expect(await m.byDoctor(ctx.prisma, range)).toEqual(new Map([[w.surgeon.staffId, 2], [other, 1]]));
    expect(await m.byDoctor(ctx.prisma, { from: "2023-07-31", to: "2023-07-31" })).toEqual(new Map([[other, 1]])); // no zero entries
    expect(await m.hospital(ctx.prisma, range)).toBe(3); // counted again, the same
    expect(JSON.stringify([...(await m.byDoctor(ctx.prisma, range))])).not.toMatch(/uhid|name/i);
  });
});
