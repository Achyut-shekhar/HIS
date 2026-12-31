// The Medicines tab's server state (slice 20, doctor's side), all through TanStack Query.
//
// - The tab (GET /inpatient/admissions/:id/medications -> { admissionId, from, to, asOf, orders }) is logged by the
//   server as an access, so it is read when the tab opens and then every WARD_REFRESH_SECONDS, the repeats passive. The
//   default window (yesterday to tomorrow) is read once; the day switch shows a day of it. No reading again on focus.
// - The formulary search and Check are mutations: the typed words and the order being written never become query keys.
//   Check saves nothing.
// - Ordering and Change are creating POSTs: they carry the attempt's Idempotency-Key. Stop carries the order's version
//   (a stale one is a 409). Every write reads the whole inpatient tree again; a 409 reads the tab again too.
// - No price is ever sent or received on these screens.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { inpatientKeys } from "../inpatient.keys.js";
import { usePolledRead } from "../inpatient.queries.js";
import { WARD_POLL_MS } from "./chart.queries.js";
import { chartKeys, chartMutationKeys } from "./chart.keys.js";

const enc = encodeURIComponent;
const at = (admissionId) => `/inpatient/admissions/${enc(admissionId)}`;
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });
const afterWrite = (queryClient) => queryClient.invalidateQueries({ queryKey: inpatientKeys.all });

/** One admission's Medicines tab. `admissionId` must be a UUID; pass enabled: false for anything else. */
export function useMedications(admissionId, { enabled = true } = {}) {
  return usePolledRead(chartKeys.medications(admissionId), (extra) => api(`${at(admissionId)}/medications`, extra), WARD_POLL_MS, enabled);
}

/**
 * GET /pharmacy/items?q=&admissionId=: mutate(words) -> the formulary's items. With the admission (a random id), the answer also lists the
 * patient's approved non-formulary medicines, each marked nonFormularyApproved: true (slice 29).
 */
export function useMedicineSearch(admissionId) {
  return useMutation({
    mutationKey: chartMutationKeys.medicineSearch,
    mutationFn: (q) => api(`/pharmacy/items?q=${enc(q)}${admissionId ? `&admissionId=${enc(admissionId)}` : ""}`).then((r) => r.items ?? []),
    gcTime: 0,
  });
}

/** POST .../medication-orders/check: mutate(body) -> { item, allergy, dose, duplicate, interactions, interactionSet, stopAt, needs }. Saves nothing. */
export function useCheckMedicationOrder(admissionId) {
  return useMutation({
    mutationKey: chartMutationKeys.checkMedicine(admissionId),
    mutationFn: (body) => post(`${at(admissionId)}/medication-orders/check`, body),
    gcTime: 0,
  });
}

/** POST .../medication-orders (IK): mutate({ body, idempotencyKey }) -> 201 { order }. */
export function usePlaceMedicationOrder(admissionId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.orderMedicine(admissionId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at(admissionId)}/medication-orders`, body, { idempotencyKey });
    },
    onSuccess: () => afterWrite(queryClient),
    onError: (err) => (err?.status === 409 ? afterWrite(queryClient) : undefined),
  });
}

/** POST /inpatient/medication-orders/:id/change (IK): mutate({ body: { version, ...order }, idempotencyKey }) -> 201 { order, stopped }. */
export function useChangeMedicationOrder(orderId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.changeMedicine(orderId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`/inpatient/medication-orders/${enc(orderId)}/change`, body, { idempotencyKey });
    },
    onSuccess: () => afterWrite(queryClient),
    onError: (err) => (err?.status === 409 ? afterWrite(queryClient) : undefined),
  });
}

/** POST /inpatient/medication-orders/:id/stop: mutate({ version, reason }) -> { order }. */
export function useStopMedicationOrder(orderId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: chartMutationKeys.stopMedicine(orderId),
    mutationFn: (body) => post(`/inpatient/medication-orders/${enc(orderId)}/stop`, body),
    onSuccess: () => afterWrite(queryClient),
    onError: () => afterWrite(queryClient), // a stale version: read the order again
  });
}
