// Monthly measures of OT bookings (slice 37, M3): ot.bookings_due and ot.bookings_cancelled. A booking belongs to the month of the hospital date of its start (ot_booking.start_at);
// a cancelled booking stays in its month (it is the numerator of the cancellation rate, and also in the denominator). Counts only; hospital-wide.
const count = (cancelledOnly) => async (db, { from, to }) => {
  const [r] = await db.$queryRaw`
    SELECT count(*)::int AS n FROM ot_booking WHERE hospital_date(start_at) BETWEEN ${from}::date AND ${to}::date AND (NOT ${cancelledOnly}::boolean OR status = 'CANCELLED')`;
  return r.n;
};

export const bookingsDueMonthly = () => ({ code: "ot.bookings_due", hospital: count(false) });
export const bookingsCancelledMonthly = () => ({ code: "ot.bookings_cancelled", hospital: count(true) });
