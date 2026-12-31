// The monthly measures ot.bookings_due and ot.bookings_cancelled (slice 37): bookings by the hospital date of their start (both edges of the month, IST); a cancelled booking
// stays in its month and counts in both. Bookings are made through the API and then moved (start and end together) as the owner. Synthetic data only.
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext } from "#test/helpers.js";
import { booked, otWorld } from "#test/ot-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { wardPatient } from "#test/ward-care-fixtures.js";
import { bookingsCancelledMonthly, bookingsDueMonthly } from "./ot-booking.monthly.js";

let ctx;
let w;
let admission;
const range = { from: "2023-11-01", to: "2023-11-30" };
const hospital = (m, r = range) => m.hospital(ctx.prisma, r);

/** A booking through the API moved to start at `startAt` (60 minutes long), cancelled as the owner when `cancelled`. */
async function bookingAt(startAt, cancelled = false, theatre = 0) {
  const b = await booked(w, admission, { theatreId: w.theatres[theatre].id });
  await ownerSql(["ot_booking"], "UPDATE ot_booking SET start_at = $2::timestamptz, end_at = $2::timestamptz + interval '60 minutes' WHERE id = $1::uuid", [b.id, startAt]);
  if (cancelled) {
    await ownerSql(["ot_booking"], "UPDATE ot_booking SET status = 'CANCELLED', cancel_reason = 'Test case', cancelled_at = now(), cancelled_by_id = created_by_id WHERE id = $1::uuid", [b.id]);
  }
  return b;
}

beforeAll(async () => {
  const days = 30 * 24 * 3600;
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: days, SESSION_IDLE_SEC: days, SESSION_MAX_SEC: days } });
  w = await otWorld(ctx, { name: "monthly" });
  admission = (await wardPatient(ctx, w)).admission;
}, 300_000);
afterAll(() => ctx.close());

describe("ot.bookings_due and ot.bookings_cancelled", () => {
  it("count the bookings starting in the month (00:00:00 IST on the 1st in, 23:00 on the 30th in, 23:59 the evening before out, 00:00:00 on the 1st after out) and the cancelled of them; hospital only", async () => {
    expect(await hospital(bookingsDueMonthly())).toBe(0);
    await bookingAt(stamp("2023-11-01", "00:00:00"));
    await bookingAt(stamp("2023-11-30", "23:00:00")); // ends at midnight, still November's
    await bookingAt(stamp("2023-11-15", "09:00:00"), true);
    await bookingAt(stamp("2023-10-31", "23:59:00"), false, 1); // the other theatre: it runs into 1 November
    await bookingAt(stamp("2023-12-01", "00:00:00"));
    await bookingAt(stamp("2023-12-05", "09:00:00"), true); // cancelled, but of December
    await bookingAt(stamp("2023-10-05", "09:00:00"), true); // cancelled, but of October
    expect(await hospital(bookingsDueMonthly())).toBe(3);
    expect(await hospital(bookingsCancelledMonthly())).toBe(1);
    expect(await hospital(bookingsCancelledMonthly(), { from: "2023-12-01", to: "2023-12-31" })).toBe(1);
    expect(bookingsDueMonthly().byDoctor).toBeUndefined();
    expect(bookingsCancelledMonthly().byDoctor).toBeUndefined();
    expect(await hospital(bookingsDueMonthly())).toBe(3); // counted again, the same
  });
});
