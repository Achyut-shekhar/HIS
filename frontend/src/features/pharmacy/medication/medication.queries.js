// The pharmacy's server state for the medication loop (slice 20), all through TanStack Query.
//
// - Medicine orders, Ward dispensing and Returns are read again every 60 seconds (WARD_REFRESH_SECONDS), the repeats
//   passive (not activity). A ward dispensing page is an access to a patient's medicines, so it is not read again on focus.
// - Ward dispense is a creating POST: it carries the attempt's Idempotency-Key and refuses to send without one.
//   Label prints are creating POSTs too (each print is recorded; a reprint is marked), so they carry a key.
// - Verify, Reject, Cancel a line and Check a return send the version the screen read (a stale one is a 409).
// - Prices are never sent: a dispense line names the order, the quantity and optionally a batch.
//
// Answer shapes are the header of shared/src/contracts/medication.js.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { pharmacyKeys, pharmacyMutationKeys } from "../pharmacy.keys.js";

/** How often the lists are read again. */
export const MEDICATION_POLL_MS = 60_000;

const at = (path, id) => `${path}/${encodeURIComponent(id)}`;

function polled(queryClient, key, path, enabled) {
  return {
    queryKey: key,
    queryFn: enabled ? ({ signal }) => api(path, { signal, passive: (queryClient.getQueryState(key)?.dataUpdateCount ?? 0) > 0 }) : skipToken,
    refetchInterval: enabled ? MEDICATION_POLL_MS : false,
    refetchIntervalInBackground: false,
    staleTime: 15_000,
  };
}

/** GET /pharmacy/medication-orders?tab=verify|second-check|rejected -> { tab, rows }. */
export function useMedicineOrders(tab, { enabled = true } = {}) {
  const queryClient = useQueryClient();
  return useQuery(polled(queryClient, pharmacyKeys.medicineOrders(tab), `/pharmacy/medication-orders?tab=${encodeURIComponent(tab)}`, enabled));
}

function settleOrders(queryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: [...pharmacyKeys.all, "medicine-orders"] }),
    queryClient.invalidateQueries({ queryKey: pharmacyKeys.wardDispensing }),
  ]);
}

/** POST /pharmacy/medication-orders/:id/verify: mutate({ version }) -> { order, approvalId? }. The lists are read again, even after a refusal. */
export function useVerifyOrder(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: pharmacyMutationKeys.verifyOrder(id),
    mutationFn: ({ version }) => api(`${at("/pharmacy/medication-orders", id)}/verify`, { method: "POST", body: { version } }),
    onSettled: () => settleOrders(queryClient),
  });
}

/** POST /pharmacy/medication-orders/:id/reject: mutate({ version, reason }) -> { order }. */
export function useRejectOrder(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: pharmacyMutationKeys.rejectOrder(id),
    mutationFn: ({ version, reason }) => api(`${at("/pharmacy/medication-orders", id)}/reject`, { method: "POST", body: { version, reason } }),
    onSettled: () => settleOrders(queryClient),
  });
}

/** GET /pharmacy/ward-dispensing -> { rows }. */
export function useWardDispensing({ enabled = true } = {}) {
  const queryClient = useQueryClient();
  return useQuery(polled(queryClient, pharmacyKeys.wardDispensing, "/pharmacy/ward-dispensing", enabled));
}

/** GET /pharmacy/ward-dispensing/:admissionId -> { admission, orders }. `admissionId` must be a UUID. */
export function useWardDispensingOf(admissionId, { enabled = true } = {}) {
  const queryClient = useQueryClient();
  const key = pharmacyKeys.wardDispensingOf(admissionId);
  return useQuery({
    queryKey: key,
    queryFn: enabled ? ({ signal }) => api(at("/pharmacy/ward-dispensing", admissionId), { signal, passive: (queryClient.getQueryState(key)?.dataUpdateCount ?? 0) > 0 }) : skipToken,
    staleTime: 15_000,
    refetchOnWindowFocus: false, // every read is logged as an access
  });
}

function settleWard(queryClient, admissionId) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: pharmacyKeys.wardDispensingOf(admissionId) }),
    queryClient.invalidateQueries({ queryKey: pharmacyKeys.wardDispensing, exact: true }),
    queryClient.invalidateQueries({ queryKey: [...pharmacyKeys.all, "stock"] }),
    queryClient.invalidateQueries({ queryKey: [...pharmacyKeys.all, "register"] }),
  ]);
}

/** POST /pharmacy/ward-dispenses: mutate({ body: { admissionId, lines: [{ orderId, quantity, batchId }] }, idempotencyKey }) -> { dispense }. */
export function useWardDispense(admissionId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: pharmacyMutationKeys.wardDispense(admissionId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/pharmacy/ward-dispenses", { method: "POST", body, idempotencyKey });
    },
    onSettled: () => settleWard(queryClient, admissionId),
  });
}

/** POST /pharmacy/ward-dispense-lines/:id/label-prints (empty body): mutateAsync({ lineId, idempotencyKey }) -> { label }. */
export function useLabelPrint(admissionId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: pharmacyMutationKeys.labelPrint(admissionId),
    mutationFn: ({ lineId, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${at("/pharmacy/ward-dispense-lines", lineId)}/label-prints`, { method: "POST", body: {}, idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: pharmacyKeys.wardDispensingOf(admissionId) }),
  });
}

/** POST /pharmacy/ward-dispense-lines/:id/cancel: mutate({ reason }) -> { line }. Stock goes back: it is read again. */
export function useCancelLine(lineId, admissionId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: pharmacyMutationKeys.cancelLine(lineId),
    mutationFn: ({ reason }) => api(`${at("/pharmacy/ward-dispense-lines", lineId)}/cancel`, { method: "POST", body: { reason } }),
    onSettled: () => settleWard(queryClient, admissionId),
  });
}

/** GET /pharmacy/medication-returns?status=PENDING_CHECK|CHECKED -> { status, rows }. */
export function useMedicationReturns(status, { enabled = true } = {}) {
  const queryClient = useQueryClient();
  return useQuery(polled(queryClient, pharmacyKeys.medicationReturns(status), `/pharmacy/medication-returns?status=${encodeURIComponent(status)}`, enabled));
}

/** POST /pharmacy/medication-returns/:id/check: mutate({ version, restocked, discarded, discardReason }) -> { return }. */
export function useCheckReturn(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: pharmacyMutationKeys.checkReturn(id),
    mutationFn: (body) => api(`${at("/pharmacy/medication-returns", id)}/check`, { method: "POST", body }),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: [...pharmacyKeys.all, "medication-returns"] }),
        queryClient.invalidateQueries({ queryKey: [...pharmacyKeys.all, "stock"] }),
      ]),
  });
}
