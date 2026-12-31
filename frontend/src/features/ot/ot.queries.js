// OT booking, schedule and pre-anaesthetic check: the server state (slice 22, Inpatient care 8), all through TanStack Query.
//
// - The schedule, the pre-anaesthetic queue and a booking repeat passively every OT_POLL_MS (an open screen never keeps an
//   idle session alive); a booking's and the chart tab's reads are logged by the server as accesses.
// - Book OT and the check and the consent are creating POSTs with the attempt's Idempotency-Key; reschedule, cancel and void are
//   not. Every write reads the whole OT tree again.
// - Free slots are read only once the date, the theatre and a valid duration are chosen.
// - No price is ever sent or received here.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PROBLEM } from "@his/shared/problems";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { usePolledRead } from "../inpatient/inpatient.queries.js";
import { otKeys, otMutationKeys } from "./ot.keys.js";

export const OT_POLL_MS = 60 * 1000;
const enc = encodeURIComponent;
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });
const afterWrite = (queryClient) => queryClient.invalidateQueries({ queryKey: otKeys.all });
// A refusal that means the screen showed old state: read it again.
const STALE = new Set([PROBLEM.BOOKING_STATE_CHANGED, PROBLEM.THEATRE_SLOT_TAKEN, PROBLEM.ADMISSION_NOT_IN_WARD, PROBLEM.CONSENT_EXISTS, PROBLEM.CONFLICT]);

/** GET /ot/schedule?date=&theatreId= -> { date, asOf, theatres: [{ ...theatre, bookings }] }. */
export function useOtSchedule(date, theatreId) {
  const query = `date=${enc(date)}${theatreId ? `&theatreId=${enc(theatreId)}` : ""}`;
  return usePolledRead(otKeys.schedule(date, theatreId), (extra) => api(`/ot/schedule?${query}`, extra), OT_POLL_MS, Boolean(date));
}

/** GET /ot/theatres -> { theatres }. */
export function useTheatres({ enabled = true } = {}) {
  return useQuery({
    queryKey: otKeys.theatres,
    queryFn: enabled ? ({ signal }) => api("/ot/theatres", { signal }) : skipToken,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

/** GET /ot/free-slots -> { date, theatreId, slots: [{ startAt, endAt }] }; asked only with `enabled`. */
export function useFreeSlots({ date, theatreId, durationMin }, { enabled = true } = {}) {
  const query = `date=${enc(date)}&theatreId=${enc(theatreId)}&durationMin=${enc(durationMin)}`;
  return useQuery({
    queryKey: otKeys.freeSlots(date, theatreId, durationMin),
    queryFn: enabled ? ({ signal }) => api(`/ot/free-slots?${query}`, { signal }) : skipToken,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

/** GET /ot/pac-queue -> { asOf, rows }. */
export function usePacQueue() {
  return usePolledRead(otKeys.pacQueue, (extra) => api("/ot/pac-queue", extra), OT_POLL_MS);
}

/** GET /ot/bookings/:id -> { booking }. `id` must be a UUID; pass enabled: false for anything else. */
export function useBooking(id, { enabled = true } = {}) {
  return usePolledRead(otKeys.booking(id), (extra) => api(`/ot/bookings/${enc(id)}`, extra), OT_POLL_MS, enabled);
}

/** GET /ot/admissions/:id/ot -> { admissionId, bookings, youCan } (the chart's OT tab). */
export function useAdmissionOt(admissionId, { enabled = true } = {}) {
  return usePolledRead(otKeys.admission(admissionId), (extra) => api(`/ot/admissions/${enc(admissionId)}/ot`, extra), OT_POLL_MS, enabled);
}

/**
 * GET /ot/admissions/:id/ot-options -> { procedures, surgeons, anaesthetists, theatres } (the Book OT form's choices:
 * PROCEDURE services without prices, doctors of the admission's department, anaesthetists). Implants are searched with
 * useImplantSearch. Asked only while the form is open.
 */
export function useBookingOptions(admissionId, { enabled = true } = {}) {
  return useQuery({
    queryKey: otKeys.options(admissionId),
    queryFn: enabled ? ({ signal }) => api(`/ot/admissions/${enc(admissionId)}/ot-options`, { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/** POST /ot/implant-items/search: mutate({ q }) -> { rows: [{ itemId, code, name, unitWord }] } (a read; POST so the words stay out of the URL). */
export function useImplantSearch() {
  return useMutation({ mutationFn: ({ q }) => post("/ot/implant-items/search", { q }) });
}

/** POST /ot/admissions/:id/ot-bookings (IK): mutate({ body, idempotencyKey }) -> 201 { booking }. */
export function useBookOt(admissionId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: otMutationKeys.book(admissionId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`/ot/admissions/${enc(admissionId)}/ot-bookings`, body, { idempotencyKey });
    },
    onSuccess: () => afterWrite(queryClient),
    onError: (err) => (STALE.has(err?.code) ? afterWrite(queryClient) : undefined),
  });
}

/**
 * The booking's writes: mutate({ path, body, idempotencyKey? }) with path "reschedule", "cancel", "pac", "consents" or
 * "consents/:consentId/void". The check and the consent are creating POSTs and carry the key. Answers { booking } (and
 * { pac } or { consent }).
 */
export function useBookingPost(bookingId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: otMutationKeys.booking(bookingId),
    mutationFn: ({ path, body, idempotencyKey }) => {
      if (idempotencyKey !== undefined) needsAttemptKey(idempotencyKey);
      return post(`/ot/bookings/${enc(bookingId)}/${path}`, body, idempotencyKey ? { idempotencyKey } : {});
    },
    onSuccess: (answer) => {
      if (answer?.booking) queryClient.setQueryData(otKeys.booking(bookingId), { booking: answer.booking });
      return afterWrite(queryClient);
    },
    onError: (err) => (STALE.has(err?.code) ? afterWrite(queryClient) : undefined),
  });
}
