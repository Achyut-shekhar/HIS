// The prescriptions' server state (slice 6), all through TanStack Query.
//
// - A visit's prescriptions (GET /opd/visits/:id/prescriptions) are logged by
//   the server as an access, so they are read once per screen (no reading again
//   on window focus). Signing or cancelling reads them again.
// - Sign and send is a creating POST: it carries the attempt's Idempotency-Key.
//   Cancel sends the prescription's version (a stale one is a 409).
// - The formulary search and Check are mutations: the typed words and the
//   prescription being written never become query keys. Check saves nothing.
// - No price is ever sent or shown (there are none in this slice).
//
// Shapes (spec section 4): the formulary { items: [{ id, code, name,
//   genericName, brandName, form, strength, doseUnit, defaultRoute, schedule }] };
//   check { ruleSet: { version, status }, lines: [{ index, allergy, dose,
//   duplicate }] }; a visit's { visitId, prescriptions: [{ id, version, status,
//   signedAt, doctor: { fullName }, cancelledAt, cancelReason, lines }] };
//   today's { prescriptions: [{ id, visitId, signedAt, patient, doctor, lineCount }] }.
//
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { useReadAllergiesAgain } from "../../patients/index.js";
import { opdKeys, opdMutationKeys } from "../opd.keys.js";
import { CLINICAL_PROBLEM } from "../words.js";

const visitPath = (visitId) => `/opd/visits/${encodeURIComponent(visitId)}`;

/** The visit's prescriptions. `visitId` must be a UUID; pass enabled: false for anything else. */
export function useVisitPrescriptions(visitId, { enabled = true } = {}) {
  return useQuery({
    queryKey: opdKeys.visitPrescriptions(visitId),
    queryFn: enabled ? ({ signal }) => api(`${visitPath(visitId)}/prescriptions`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false, // every read is logged as an access
  });
}

/** GET /opd/prescriptions/today: today's signed prescriptions, newest first (the pharmacist's list). */
export function useTodayPrescriptions({ enabled = true } = {}) {
  return useQuery({
    queryKey: opdKeys.todayPrescriptions,
    queryFn: enabled ? ({ signal }) => api("/opd/prescriptions/today", { signal }) : skipToken,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });
}

/**
 * GET /pharmacy/items?q=&visitId=: mutate(words) -> the formulary's items. With the visit (a random id), the answer also lists the
 * patient's approved non-formulary medicines, each marked nonFormularyApproved: true (slice 29).
 */
export function useFormularySearch(visitId) {
  return useMutation({
    mutationKey: opdMutationKeys.formularySearch,
    mutationFn: (q) => api(`/pharmacy/items?q=${encodeURIComponent(q)}${visitId ? `&visitId=${encodeURIComponent(visitId)}` : ""}`).then((r) => r.items ?? []),
    gcTime: 0,
  });
}

/** POST /opd/visits/:id/prescriptions/check: mutate({ lines }) -> { ruleSet, lines }. Saves nothing. */
export function useCheckPrescription(visitId) {
  return useMutation({
    mutationKey: opdMutationKeys.checkPrescription(visitId),
    mutationFn: (body) => api(`${visitPath(visitId)}/prescriptions/check`, { method: "POST", body }),
    gcTime: 0,
  });
}

/**
 * POST /opd/visits/:id/prescriptions: mutate({ body: { lines }, idempotencyKey }). The visit's prescriptions are read again;
 * after an allergy refusal the patient's allergy list is read again too, so the panel shows that it needs reviewing.
 */
export function useSignPrescription(visitId, patientId) {
  const queryClient = useQueryClient();
  const readAllergiesAgain = useReadAllergiesAgain();
  return useMutation({
    mutationKey: opdMutationKeys.signPrescription(visitId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${visitPath(visitId)}/prescriptions`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: opdKeys.todayPrescriptions });
      return queryClient.invalidateQueries({ queryKey: opdKeys.visitPrescriptions(visitId) });
    },
    onError: (err) => {
      if (patientId && (err?.code === CLINICAL_PROBLEM.ALLERGIES_CHANGED || err?.code === CLINICAL_PROBLEM.ALLERGIES_NOT_REVIEWED)) {
        readAllergiesAgain(patientId);
      }
    },
  });
}

/** POST /opd/prescriptions/:id/cancel: mutate({ id, reason, version }). The visit's prescriptions are read again. */
export function useCancelPrescription(visitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.cancelPrescription(visitId),
    mutationFn: ({ id, reason, version }) => api(`/opd/prescriptions/${encodeURIComponent(id)}/cancel`, { method: "POST", body: { reason, version } }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: opdKeys.todayPrescriptions });
      return queryClient.invalidateQueries({ queryKey: opdKeys.visitPrescriptions(visitId) });
    },
  });
}
