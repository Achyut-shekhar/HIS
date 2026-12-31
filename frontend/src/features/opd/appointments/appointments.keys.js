// TanStack Query keys of the appointments screens. Keys hold only fixed words,
// dates and ids (random UUIDs), never a name, a phone or anything typed:
// searches are mutations, so what was typed never becomes a key.
const ALL = Object.freeze(["opd", "appointments"]);

export const appointmentKeys = Object.freeze({
  all: ALL,
  /** GET /opd/appointments/day: one day's slot grid for a doctor or a department. */
  day: (date, departmentId, doctorStaffId) => Object.freeze([...ALL, "day", date, departmentId ?? null, doctorStaffId ?? null]),
  /** GET /opd/appointments/:id */
  one: (id) => Object.freeze([...ALL, "one", id]),
  /** GET /opd/appointments/reminders?date= */
  reminders: (date) => Object.freeze([...ALL, "reminders", date ?? "tomorrow"]),
  /** GET /opd/appointments/to-rebook */
  toRebook: Object.freeze([...ALL, "to-rebook"]),
});

export const appointmentMutationKeys = Object.freeze({
  book: Object.freeze([...ALL, "book"]),
  reschedule: (id) => Object.freeze([...ALL, "reschedule", id]),
  cancel: (id) => Object.freeze([...ALL, "cancel", id]),
  reminder: (id) => Object.freeze([...ALL, "reminder", id]),
  checkIn: (id) => Object.freeze([...ALL, "check-in", id]),
  search: Object.freeze([...ALL, "search"]),
  phoneCheck: Object.freeze([...ALL, "phone-check"]),
});

/** The doctor's own appointments (GET /opd/appointments/mine) and a patient's (the patient page card). Dates and ids only. */
export const appointmentListKeys = Object.freeze({
  mine: (from, to) => Object.freeze([...ALL, "mine", from ?? null, to ?? null]),
  ofPatient: (patientId) => Object.freeze([...ALL, "of-patient", patientId]),
});
