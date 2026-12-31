// The purchasing server state of the Stores feature (slice 29: purchase orders, goods receipt against an order, receipts without one, and the lookups of
// items, vendors and stores), all through TanStack Query. Paths and shapes are exactly those of the header of shared/src/contracts/stores.js.
//
// - Raising an order and receiving against one are creating POSTs: they carry the attempt's Idempotency-Key and refuse to send without one. Cancel and
//   Short-close send the order's version (a stale one is a 409).
// - Prices are never sent: an order line is an item and packs, the server prices it from the contract; a receipt line carries batches and packs.
// - Typed words are only an item or vendor name search; nothing here is about a patient.
// Nothing is persisted: the cache is in memory and is cleared when the session ends.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { pharmacyKeys } from "../../pharmacy/pharmacy.keys.js";
import { storesKeys } from "../stores.keys.js";

const at = (path, id) => `${path}/${encodeURIComponent(id)}`;
/** A query string from the filters that are set (empty, null and undefined are left out). */
export function queryString(filters = {}) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && value !== "") params.set(name, String(value));
  }
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

/** GET /pharmacy/store-directory -> { stores: [Store] }. */
export function useStoreDirectory({ enabled = true } = {}) {
  return useQuery({
    queryKey: storesKeys.stores,
    queryFn: enabled ? ({ signal }) => api("/pharmacy/store-directory", { signal }) : skipToken,
    staleTime: 60_000,
  });
}

/** GET /pharmacy/store-vendors?q= -> { vendors: [{ id, name }] }. */
export function useStoreVendors(q = "", { enabled = true } = {}) {
  return useQuery({
    queryKey: storesKeys.vendors(q),
    queryFn: enabled ? ({ signal }) => api(`/pharmacy/store-vendors${queryString({ q })}`, { signal }) : skipToken,
    staleTime: 60_000,
  });
}

/** GET /pharmacy/store-items?q=&kind= -> { items: [StoreItem] }, up to 50. `q` "" with `enabled` false reads nothing. */
export function useStoreItems(q = "", kind = "", { enabled = true } = {}) {
  return useQuery({
    queryKey: storesKeys.items(q, kind),
    queryFn: enabled ? ({ signal }) => api(`/pharmacy/store-items${queryString({ q, kind })}`, { signal }) : skipToken,
    staleTime: 30_000,
  });
}

/** GET /pharmacy/purchase-orders?status=&vendorId=&cursor= -> pages of { orders, nextCursor }. */
export function usePurchaseOrders(filters = {}, { enabled = true } = {}) {
  return useInfiniteQuery({
    queryKey: storesKeys.orders(filters),
    initialPageParam: null,
    queryFn: enabled ? ({ pageParam, signal }) => api(`/pharmacy/purchase-orders${queryString({ ...filters, cursor: pageParam })}`, { signal }) : skipToken,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 15_000,
  });
}

/** GET /pharmacy/purchase-orders/:id -> { order }. `id` must be a UUID; pass enabled: false for anything else. */
export function usePurchaseOrder(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: storesKeys.order(id),
    queryFn: enabled ? ({ signal }) => api(at("/pharmacy/purchase-orders", id), { signal }) : skipToken,
    staleTime: 10_000,
  });
}

/** GET /pharmacy/purchase-orders/:id/receipts -> { receipts: [Receipt] }. */
export function useOrderReceipts(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: storesKeys.orderReceipts(id),
    queryFn: enabled ? ({ signal }) => api(`${at("/pharmacy/purchase-orders", id)}/receipts`, { signal }) : skipToken,
    staleTime: 10_000,
  });
}

/** GET /pharmacy/direct-receipts?from=&to= -> { receipts: [DirectReceipt] }: the receipts without an order. */
export function useDirectReceipts({ from = "", to = "" } = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: storesKeys.directReceipts(from, to),
    queryFn: enabled ? ({ signal }) => api(`/pharmacy/direct-receipts${queryString({ from, to })}`, { signal }) : skipToken,
    staleTime: 15_000,
  });
}

/** POST /pharmacy/purchase-orders: mutate({ body, idempotencyKey }) -> 201 { order, approvalRequest }. */
export function useRaisePurchaseOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/pharmacy/purchase-orders", { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: storesKeys.all }), queryClient.invalidateQueries({ queryKey: approvalKeys.mine() })]),
  });
}

function orderAction(action) {
  return function useOrderAction(id) {
    const queryClient = useQueryClient();
    return useMutation({
      mutationFn: (body) => api(`${at("/pharmacy/purchase-orders", id)}/${action}`, { method: "POST", body }),
      onSuccess: () => queryClient.invalidateQueries({ queryKey: storesKeys.all }),
      // A stale version or a state that changed: read the order again.
      onError: () => queryClient.invalidateQueries({ queryKey: storesKeys.order(id) }),
    });
  };
}
/** POST /pharmacy/purchase-orders/:id/cancel: mutate({ version, reason }) -> { order }. */
export const useCancelOrder = orderAction("cancel");
/** POST /pharmacy/purchase-orders/:id/short-close: mutate({ version, reason }) -> { order }. */
export const useShortCloseOrder = orderAction("short-close");

/**
 * POST /pharmacy/purchase-orders/:id/receipts: mutate({ body, idempotencyKey }) -> 201 { receipt, order }.
 * The order, its receipts, the stores' lists and the pharmacy's stock are read again.
 */
export function useReceiveAgainstOrder(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`${at("/pharmacy/purchase-orders", id)}/receipts`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: storesKeys.all }), queryClient.invalidateQueries({ queryKey: pharmacyKeys.all })]),
    // Another receipt may have taken the packs, or the order changed: read it again.
    onError: () => queryClient.invalidateQueries({ queryKey: storesKeys.order(id) }),
  });
}
