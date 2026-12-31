// The cashier's server state (cashier sessions, fees due, payments,
// receipts) and the charges that could not be priced, all through TanStack
// Query. Screens use these hooks and never call api() themselves.
//
// - Reads are useQuery. The fees due are read again every 15 seconds while
//   the cashier screen is open (new visits arrive from the front office);
//   only the first read counts as activity, the repeats are passive.
// - Opening a session and taking a payment are creating POSTs: they carry
//   the attempt's Idempotency-Key and refuse to send without one, so a retry
//   never opens a second session or takes a second payment. Closing sends
//   the session's version (stale -> 409).
// - A payment answers { receipt, visit }: both go in the cache, and the fees
//   due, my session's totals and the OPD lists (the patient now has a token)
//   are read again.
//
// Response shapes: shared/src/contracts/billing.js documents the session,
// receipt and charge-exception answers, shared/src/contracts/opd.js the fees
// due ({ serviceDate, dues }) and the payment ({ receipt, visit }).
//
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QUEUE_REFRESH_SECONDS } from "@his/shared/contracts/opd";
import { api } from "../../shared/api.js";
import { needsAttemptKey } from "../../shared/attempt-key.js";
import { opdKeys } from "../opd/index.js";
import { pharmacyKeys } from "../pharmacy/index.js";
import { billingKeys, billingMutationKeys } from "./billing.keys.js";

/** How often the fees due are read again. */
export const DUES_POLL_MS = QUEUE_REFRESH_SECONDS * 1000;

const at = (path, id) => `${path}/${encodeURIComponent(id)}`;

/** My OPEN cashier session (CashierSession), or null when I have none. */
export function useCurrentSession({ enabled = true } = {}) {
  return useQuery({
    queryKey: billingKeys.cashierSession,
    queryFn: enabled ? ({ signal }) => api("/billing/cashier-sessions/current", { signal }).then((r) => r.session ?? null) : skipToken,
    staleTime: 10_000,
  });
}

/** POST /billing/cashier-sessions: mutate({ body: { counterName, openingFloatPaise }, idempotencyKey }) -> CashierSession. */
export function useOpenSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: billingMutationKeys.openSession,
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/billing/cashier-sessions", { method: "POST", body, idempotencyKey }).then((r) => r.session);
    },
    onSuccess: (session) => {
      queryClient.setQueryData(billingKeys.cashierSession, session);
      return queryClient.invalidateQueries({ queryKey: billingKeys.dues });
    },
  });
}

/** POST /billing/cashier-sessions/:id/close: mutate({ id, body: { countedCashPaise, differenceReason, version } }) -> the closed CashierSession. */
export function useCloseSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: billingMutationKeys.closeSession,
    mutationFn: ({ id, body }) => api(`${at("/billing/cashier-sessions", id)}/close`, { method: "POST", body }).then((r) => r.session),
    // No open session any more: the screen offers a new one at once, and asks the server again.
    onSuccess: () => {
      queryClient.setQueryData(billingKeys.cashierSession, null);
      return queryClient.invalidateQueries({ queryKey: billingKeys.cashierSession });
    },
  });
}

/** Today's fees due ({ serviceDate, dues }), oldest first, read again every 15 s. */
export function useDues({ enabled = true } = {}) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: billingKeys.dues,
    queryFn: enabled
      ? ({ signal }) => api("/opd/dues", { signal, passive: (queryClient.getQueryState(billingKeys.dues)?.dataUpdateCount ?? 0) > 0 })
      : skipToken,
    refetchInterval: enabled ? DUES_POLL_MS : false,
    refetchIntervalInBackground: false,
  });
}

/**
 * POST /opd/visits/:id/payment: mutate({ visitId, body: { mode, reference,
 * expectedAmountPaise }, idempotencyKey }) -> { receipt, visit }.
 */
export function useCollectPayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: billingMutationKeys.collect,
    mutationFn: ({ visitId, body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${at("/opd/visits", visitId)}/payment`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: ({ receipt, visit }) => {
      if (receipt?.id) queryClient.setQueryData(billingKeys.receipt(receipt.id), receipt);
      if (visit?.id) queryClient.setQueryData(opdKeys.visit(visit.id), visit);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: billingKeys.dues }),
        queryClient.invalidateQueries({ queryKey: billingKeys.cashierSession }),
        queryClient.invalidateQueries({ queryKey: opdKeys.queues }),
        queryClient.invalidateQueries({ queryKey: opdKeys.myQueue }),
      ]);
    },
  });
}

/**
 * Orders due: cash visits with unpaid order items (any day, oldest first),
 * { dues: [{ visitId, visitNo, serviceDate, patient, doctor, items: [{ id,
 * name, amountPaise }], totalDuePaise }], nextCursor }, page by page; read
 * again every 15 s while open (`poll`), the repeats passive.
 */
export function useOrderDues({ enabled = true, poll = true } = {}) {
  const queryClient = useQueryClient();
  return useInfiniteQuery({
    queryKey: billingKeys.orderDues,
    queryFn: enabled
      ? ({ pageParam, signal }) =>
          api(`/opd/order-dues${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`, {
            signal,
            passive: (queryClient.getQueryState(billingKeys.orderDues)?.dataUpdateCount ?? 0) > 0,
          })
      : skipToken,
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: enabled && poll ? DUES_POLL_MS : false,
    refetchIntervalInBackground: false,
  });
}

/**
 * POST /opd/visits/:id/order-payment: mutate({ visitId, body: { orderItemIds,
 * mode, reference, expectedAmountPaise }, idempotencyKey }) -> { receipt }.
 * No price is sent but the amount the screen showed; the server works out its
 * own and refuses a mismatch (409 amount_changed).
 */
export function useCollectOrderPayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: billingMutationKeys.collectOrders,
    mutationFn: ({ visitId, body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${at("/opd/visits", visitId)}/order-payment`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: ({ receipt }) => {
      if (receipt?.id) queryClient.setQueryData(billingKeys.receipt(receipt.id), receipt);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: billingKeys.orderDues }),
        queryClient.invalidateQueries({ queryKey: billingKeys.cashierSession }),
        receipt?.visit?.id ? queryClient.invalidateQueries({ queryKey: billingKeys.bill(receipt.visit.id) }) : null,
        receipt?.visit?.id ? queryClient.invalidateQueries({ queryKey: opdKeys.visitOrders(receipt.visit.id) }) : null,
      ]);
    },
  });
}

/**
 * Medicines due (GET /pharmacy/medicine-dues): prepared dispenses of cash visits
 * not yet paid, oldest first, { dues: [{ dispenseId, visitNo, preparedAt,
 * patient, items: [{ name, quantity, amountPaise }], totalDuePaise }] }; read
 * again every 15 s while open, the repeats passive.
 */
export function useMedicineDues({ enabled = true } = {}) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: billingKeys.medicineDues,
    queryFn: enabled
      ? ({ signal }) => api("/pharmacy/medicine-dues", { signal, passive: (queryClient.getQueryState(billingKeys.medicineDues)?.dataUpdateCount ?? 0) > 0 })
      : skipToken,
    refetchInterval: enabled ? DUES_POLL_MS : false,
    refetchIntervalInBackground: false,
  });
}

/**
 * POST /pharmacy/dispenses/:id/payment: mutate({ dispenseId, body: { mode,
 * reference?, expectedAmountPaise }, idempotencyKey }) -> { receipt }. The whole
 * dispense is taken in one receipt; the server works out its own amount and
 * refuses a mismatch (409 amount_changed). The pharmacist's screens are read
 * again (the dispense is now paid).
 */
export function useCollectMedicinePayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: billingMutationKeys.collectMedicines,
    mutationFn: ({ dispenseId, body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${at("/pharmacy/dispenses", dispenseId)}/payment`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: ({ receipt }) => {
      if (receipt?.id) queryClient.setQueryData(billingKeys.receipt(receipt.id), receipt);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: billingKeys.medicineDues }),
        queryClient.invalidateQueries({ queryKey: billingKeys.cashierSession }),
        queryClient.invalidateQueries({ queryKey: pharmacyKeys.all }),
      ]);
    },
  });
}

/** One visit's OPD bill ({ visit, lines, receipts, totals }). `visitId` must be a UUID; pass enabled: false for anything else. */
export function useVisitBill(visitId, { enabled = true } = {}) {
  return useQuery({
    queryKey: billingKeys.bill(visitId),
    queryFn: enabled ? ({ signal }) => api(`${at("/opd/visits", visitId)}/bill`, { signal }) : skipToken,
    staleTime: 10_000,
  });
}

/** One receipt (Receipt). `id` must be a UUID; pass enabled: false for anything else. */
export function useReceipt(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: billingKeys.receipt(id),
    queryFn: enabled ? ({ signal }) => api(at("/billing/receipts", id), { signal }).then((r) => r.receipt) : skipToken,
    staleTime: Infinity, // a receipt never changes
    refetchOnWindowFocus: false,
  });
}

/** Charges that could not be priced, newest first; the open ones unless includeResolved. */
export function useChargeExceptions({ includeResolved = false } = {}) {
  return useQuery({
    queryKey: billingKeys.chargeExceptionList(includeResolved),
    queryFn: ({ signal }) => api(includeResolved ? "/billing/charge-exceptions?status=all" : "/billing/charge-exceptions", { signal }).then((r) => r.exceptions),
    staleTime: 30_000,
  });
}
