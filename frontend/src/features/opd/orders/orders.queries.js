// The orders' server state (slice 5), all through TanStack Query.
//
// - A visit's orders (GET /opd/visits/:id/orders) are logged by the server as
//   an access, so they are read once per screen (no reading again on window
//   focus). Placing or cancelling answers with the visit's orders, which
//   replace the ones in the cache.
// - Placing orders is a creating POST: it carries the attempt's
//   Idempotency-Key. Cancelling an item sends the item's version (a stale one
//   is a 409), so a repeat fails safely.
// - The orderable search is a mutation (one lookup per pause in typing), so
//   the typed words are never a query key. It holds no patient data and no
//   price.
// - No price is ever sent: the body is { items: [{ serviceId, priority, note? }] }.
//
// The orders: { visitId, items: [{ id, version, orderId, service: { id, code,
//   name, category, departmentName }, priority, note, status, orderedAt,
//   orderedBy: { staffId, fullName }, cancelledAt, cancelReason,
//   payment: { status: DUE | PAID | PANEL | FREE | NO_TARIFF | CANCELLED,
//   amountPaise?, receiptId? } }] }. amountPaise and receiptId come only to
//   users who may collect payments or read charges.
//
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { opdKeys, opdMutationKeys } from "../opd.keys.js";

const visitPath = (visitId) => `/opd/visits/${encodeURIComponent(visitId)}`;

/** The visit's orders. `visitId` must be a UUID; pass enabled: false for anything else. */
export function useVisitOrders(visitId, { enabled = true } = {}) {
  return useQuery({
    queryKey: opdKeys.visitOrders(visitId),
    queryFn: enabled ? ({ signal }) => api(`${visitPath(visitId)}/orders`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false, // every read is logged as an access
  });
}

/** GET /opd/orderables?q=: mutate(words) -> [{ id, code, name, category, departmentName }]. */
export function useOrderableSearch() {
  return useMutation({
    mutationKey: opdMutationKeys.orderableSearch,
    mutationFn: (q) => api(`/opd/orderables?q=${encodeURIComponent(q)}`).then((r) => r.orderables ?? []),
    gcTime: 0,
  });
}

/**
 * GET /opd/visits/:id/orders/recent?serviceIds=a,b -> { recent: [{ serviceId, orderedOn, daysAgo }] }: the lab tests
 * among `serviceIds` the patient already had ordered (not cancelled) in the last days, on any visit. A warning only
 * (slice 11, L9). Service ids are not patient data, so they may be in the address.
 */
export function useRecentLabOrders(visitId, serviceIds, { enabled = true } = {}) {
  const ids = [...serviceIds].sort().join(",");
  return useQuery({
    queryKey: opdKeys.recentOrders(visitId, ids),
    queryFn: enabled && ids ? ({ signal }) => api(`${visitPath(visitId)}/orders/recent?serviceIds=${encodeURIComponent(ids)}`, { signal }) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

function putOrders(queryClient, visitId, answer) {
  if (answer && Array.isArray(answer.items)) queryClient.setQueryData(opdKeys.visitOrders(visitId), answer);
  else queryClient.invalidateQueries({ queryKey: opdKeys.visitOrders(visitId) });
}

/** POST /opd/visits/:id/orders: mutate({ items: [{ serviceId, priority, note? }], idempotencyKey }) -> the visit's orders. */
export function usePlaceOrders(visitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.placeOrders(visitId),
    mutationFn: ({ items, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${visitPath(visitId)}/orders`, { method: "POST", body: { items }, idempotencyKey });
    },
    onSuccess: (answer) => {
      putOrders(queryClient, visitId, answer);
      // The cashier's Orders due and the bill read again where they are open.
      return queryClient.invalidateQueries({ queryKey: ["billing"] });
    },
  });
}

/** POST /opd/order-items/:id/cancel: mutate({ itemId, reason, version }). The visit's orders are read again. */
export function useCancelOrderItem(visitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: opdMutationKeys.cancelOrderItem(visitId),
    mutationFn: ({ itemId, reason, version }) =>
      api(`/opd/order-items/${encodeURIComponent(itemId)}/cancel`, { method: "POST", body: { reason, version } }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: opdKeys.visitOrders(visitId) });
      return queryClient.invalidateQueries({ queryKey: ["billing"] });
    },
  });
}
