// The appointments screens' server state, all through TanStack Query.
//
// - Reads are useQuery. Every POST is a useMutation, never retried on its own.
//   Booking, rescheduling and check-in carry the attempt's Idempotency-Key;
//   cancel and the reminder outcome carry the appointment's version (a stale
//   one is a 409 appointment_state_changed or conflict).
// - The search is a mutation (POST /opd/appointments/search): the number, UHID
//   or phone typed goes in the body and never in an address or a query key.
// - An appointment the server sends back is put in the cache, and the day
//   grids, reminders and to-rebook lists are read again.
//
// Answers are documented in shared/src/contracts/appointments.js.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { opdKeys } from "../opd.keys.js";
import { appointmentKeys, appointmentListKeys, appointmentMutationKeys } from "./appointments.keys.js";
import { readAgainOnStale } from "./stale.js";

const at = (path, id) => `${path}/${encodeURIComponent(id)}`;

/** GET /opd/appointments/day: { date, slots }. Needs a date and a doctor or department; nothing is asked without them. */
export function useAppointmentDay({ date, departmentId, doctorStaffId }) {
  const ready = Boolean(date) && Boolean(doctorStaffId || departmentId);
  return useQuery({
    queryKey: appointmentKeys.day(date, departmentId || null, doctorStaffId),
    queryFn: ready
      ? ({ signal }) => {
          const q = new URLSearchParams({ date });
          // Both together when both are known: a doctor of two departments shows only the chosen one's slots.
          if (doctorStaffId) q.set("doctorStaffId", doctorStaffId);
          if (departmentId) q.set("departmentId", departmentId);
          return api(`/opd/appointments/day?${q}`, { signal });
        }
      : skipToken,
    staleTime: 0,
  });
}

/** GET /opd/appointments/:id -> the appointment view. `id` must be a UUID; pass enabled: false for anything else. */
export function useAppointment(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: appointmentKeys.one(id),
    queryFn: enabled ? ({ signal }) => api(at("/opd/appointments", id), { signal }).then((r) => r.appointment) : skipToken,
    staleTime: 10_000,
  });
}

/** GET /opd/appointments/reminders?date= ({ date, appointments }); no date means tomorrow. */
export function useReminders(date) {
  return useQuery({
    queryKey: appointmentKeys.reminders(date),
    queryFn: ({ signal }) => api(date ? `/opd/appointments/reminders?date=${encodeURIComponent(date)}` : "/opd/appointments/reminders", { signal }),
    staleTime: 0,
  });
}

/** GET /opd/appointments/to-rebook ({ appointments }), oldest date first. */
export function useToRebook() {
  return useQuery({
    queryKey: appointmentKeys.toRebook,
    queryFn: ({ signal }) => api("/opd/appointments/to-rebook", { signal }),
    staleTime: 0,
  });
}

/** After a write: the appointment as the server sent it, and every list it is in read again. */
function afterAppointmentWrite(queryClient, appointment) {
  if (appointment?.id) queryClient.setQueryData(appointmentKeys.one(appointment.id), appointment);
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: [...appointmentKeys.all, "day"] }),
    queryClient.invalidateQueries({ queryKey: [...appointmentKeys.all, "reminders"] }),
    queryClient.invalidateQueries({ queryKey: [...appointmentKeys.all, "mine"] }),
    queryClient.invalidateQueries({ queryKey: [...appointmentKeys.all, "of-patient"] }),
    queryClient.invalidateQueries({ queryKey: appointmentKeys.toRebook }),
    queryClient.invalidateQueries({ queryKey: opdKeys.myQueue }),
    queryClient.invalidateQueries({ queryKey: opdKeys.queues }),
  ]);
}

/** POST /opd/appointments: mutate({ body, idempotencyKey }) -> { appointment, phoneMatches }. */
export function useBookAppointment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: appointmentMutationKeys.book,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/opd/appointments", { method: "POST", body, idempotencyKey });
    },
    onSuccess: (answer) => afterAppointmentWrite(queryClient, answer.appointment),
    onError: (error) => readAgainOnStale(queryClient, error, [[...appointmentKeys.all, "day"]]),
  });
}

/** POST /opd/appointments/:id/reschedule: mutate({ body, idempotencyKey }) -> { appointment } (the new one). */
export function useRescheduleAppointment(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: appointmentMutationKeys.reschedule(id),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${at("/opd/appointments", id)}/reschedule`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: async (answer) => {
      await queryClient.invalidateQueries({ queryKey: appointmentKeys.one(id) });
      await afterAppointmentWrite(queryClient, answer.appointment);
    },
    onError: (error) => readAgainOnStale(queryClient, error, [appointmentKeys.one(id), [...appointmentKeys.all, "day"]]),
  });
}

/** POST /opd/appointments/:id/cancel: mutate({ reasonKind, reason, version }) -> the appointment. */
export function useCancelAppointment(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: appointmentMutationKeys.cancel(id),
    mutationFn: (body) => api(`${at("/opd/appointments", id)}/cancel`, { method: "POST", body }).then((r) => r.appointment),
    onSuccess: (appointment) => afterAppointmentWrite(queryClient, appointment),
    onError: (error) => readAgainOnStale(queryClient, error, [appointmentKeys.one(id), [...appointmentKeys.all, "day"], [...appointmentKeys.all, "reminders"]]),
  });
}

/** POST /opd/appointments/:id/reminder: mutate({ outcome, version }) -> the appointment. */
export function useRecordReminder(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: appointmentMutationKeys.reminder(id),
    mutationFn: (body) => api(`${at("/opd/appointments", id)}/reminder`, { method: "POST", body }).then((r) => r.appointment),
    onSuccess: (appointment) => afterAppointmentWrite(queryClient, appointment),
    onError: (error) => readAgainOnStale(queryClient, error, [appointmentKeys.one(id), [...appointmentKeys.all, "day"], [...appointmentKeys.all, "reminders"]]),
  });
}

/** POST /opd/appointments/:id/check-in: mutate({ body, idempotencyKey }) -> { appointment, visit }. */
export function useCheckIn(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: appointmentMutationKeys.checkIn(id),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${at("/opd/appointments", id)}/check-in`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: async ({ appointment, visit }) => {
      queryClient.setQueryData(opdKeys.visit(visit.id), visit);
      await Promise.all([afterAppointmentWrite(queryClient, appointment), queryClient.invalidateQueries({ queryKey: opdKeys.leftOpen })]);
    },
    onError: (error) => readAgainOnStale(queryClient, error, [appointmentKeys.one(id), [...appointmentKeys.all, "day"]]),
  });
}

/** POST /opd/appointments/search: mutate({ q, cursor? }) -> { appointments, nextCursor }. What was typed goes only in the body. */
export function useSearchAppointments() {
  return useMutation({
    mutationKey: appointmentMutationKeys.search,
    mutationFn: ({ q, cursor }) => api("/opd/appointments/search", { method: "POST", body: cursor ? { q, cursor } : { q } }),
  });
}

/** GET /opd/appointments/mine?from=&to= -> { from, to, appointments }: the signed-in doctor's own. Nothing is asked without both dates. */
export function useMyAppointments({ from, to }) {
  const ready = Boolean(from) && Boolean(to);
  return useQuery({
    queryKey: appointmentListKeys.mine(from, to),
    queryFn: ready ? ({ signal }) => api(`/opd/appointments/mine?${new URLSearchParams({ from, to })}`, { signal }) : skipToken,
    staleTime: 0,
  });
}

/** GET /opd/patients/:patientId/appointments -> { appointments }: upcoming and the last 90 days, no phones. `patientId` must be a UUID. */
export function usePatientAppointments(patientId, { enabled = true } = {}) {
  return useQuery({
    queryKey: appointmentListKeys.ofPatient(patientId),
    queryFn: enabled ? ({ signal }) => api(`${at("/opd/patients", patientId)}/appointments`, { signal }) : skipToken,
    staleTime: 15_000,
    refetchOnWindowFocus: false, // the record is read as an access
  });
}
