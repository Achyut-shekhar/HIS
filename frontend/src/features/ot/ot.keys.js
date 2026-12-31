// TanStack Query keys of the OT feature. Keys hold only fixed words, dates and ids (random UUIDs), never a name or anything
// typed. Everything under ["ot"] lives in memory only and is emptied when the session ends.
const ALL = Object.freeze(["ot"]);

export const otKeys = Object.freeze({
  all: ALL,
  /** GET /ot/schedule?date=&theatreId= */
  schedule: (date, theatreId) => Object.freeze([...ALL, "schedule", date, theatreId ?? "all"]),
  /** GET /ot/theatres */
  theatres: Object.freeze([...ALL, "theatres"]),
  /** GET /ot/free-slots?date=&theatreId=&durationMin= */
  freeSlots: (date, theatreId, durationMin) => Object.freeze([...ALL, "free-slots", date, theatreId, durationMin]),
  /** GET /ot/pac-queue */
  pacQueue: Object.freeze([...ALL, "pac-queue"]),
  /** GET /ot/bookings/:id */
  booking: (id) => Object.freeze([...ALL, "booking", id]),
  /** GET /ot/admissions/:id/ot (the chart's OT tab) */
  admission: (admissionId) => Object.freeze([...ALL, "admission", admissionId]),
  /** GET /ot/admissions/:id/ot-options (the Book OT form's choices) */
  options: (admissionId) => Object.freeze([...ALL, "options", admissionId]),
  /** GET /ot/day?date= (the OT nurse's day list) */
  day: (date) => Object.freeze([...ALL, "day", date]),
  /** GET /ot/cases/:id */
  case: (id) => Object.freeze([...ALL, "case", id]),
});

export const otMutationKeys = Object.freeze({
  book: (admissionId) => Object.freeze([...ALL, "book", admissionId]),
  booking: (id) => Object.freeze([...ALL, "booking-post", id]),
  caseWrite: (id) => Object.freeze([...ALL, "case-write", id]),
  checkIn: (bookingId) => Object.freeze([...ALL, "check-in", bookingId]),
  storeSearch: Object.freeze([...ALL, "store-search"]),
});
