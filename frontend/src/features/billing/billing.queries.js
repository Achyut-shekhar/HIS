// The billing feature's server state, all through TanStack Query. Screens use
// these hooks and never call api() themselves.
//
// - Reads are useQuery (lists, one service, its prices, departments) or
//   useInfiniteQuery (the catalogue search, 50 a page).
// - Every POST is a useMutation, the two checks included: a check writes
//   nothing, but it is the user's action, never repeated on its own.
// - A submit carries the attempt's Idempotency-Key (submit-attempt.js) and
//   refuses to send without one. It is never retried on its own (the query
//   client's default for every write); the screen's Retry sends the same key
//   and body again. After a 201, the user's requests and the prices of the
//   services it names are read again.
//
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../shared/api.js";
import { approvalKeys } from "../platform/approvals/approvals.keys.js";
import { billingKeys, billingMutationKeys } from "./billing.keys.js";

// The server accepts only UUID v4 keys.
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** "?q=..&category=.." from the set values, in this order; "" when none is set. */
function queryString(params) {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") search.set(k, v);
  const s = search.toString();
  return s ? `?${s}` : "";
}

/** Every price list (PriceListSummary[]), CASH first. */
export function usePriceLists({ enabled = true } = {}) {
  return useQuery({
    queryKey: billingKeys.priceLists,
    queryFn: enabled ? ({ signal }) => api("/billing/price-lists", { signal }).then((r) => r.data) : skipToken,
    staleTime: 60_000,
  });
}

/** One catalogue search: pages of { data: [ServiceSummary & { cashTodayPaise }], nextCursor }. q null lists every service. */
export function useServices({ q = null, category = null } = {}, { enabled = true } = {}) {
  return useInfiniteQuery({
    queryKey: billingKeys.services({ q, category }),
    queryFn: ({ pageParam, signal }) => api(`/billing/services${queryString({ q, category, cursor: pageParam })}`, { signal }),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    staleTime: 30_000,
  });
}

/** One service (ServiceSummary). `id` must be a UUID; pass enabled: false for anything else. */
export function useService(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: billingKeys.service(id),
    queryFn: enabled ? ({ signal }) => api(`/billing/services/${encodeURIComponent(id)}`, { signal }).then((r) => r.service) : skipToken,
    staleTime: 30_000,
  });
}

/** A service's prices: { today, service, lists: [{ priceList, current, future, past }], pending }. */
export function useServiceTariffs(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: billingKeys.serviceTariffs(id),
    queryFn: enabled ? ({ signal }) => api(`/billing/services/${encodeURIComponent(id)}/tariffs`, { signal }) : skipToken,
    staleTime: 30_000,
  });
}

/** Active departments ([{ id, code, name }]), for the catalogue form. */
export function useDepartments({ enabled = true } = {}) {
  return useQuery({
    queryKey: billingKeys.departments,
    queryFn: enabled ? ({ signal }) => api("/billing/departments", { signal }).then((r) => r.data) : skipToken,
    staleTime: 5 * 60_000,
  });
}

function needsKey(idempotencyKey) {
  if (typeof idempotencyKey !== "string" || !UUID_V4.test(idempotencyKey)) throw new TypeError("a submit needs the attempt's Idempotency-Key (a UUID v4)");
}

function afterSubmit(queryClient, serviceIds = []) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: approvalKeys.mine() }),
    ...[...new Set(serviceIds)].map((id) => queryClient.invalidateQueries({ queryKey: billingKeys.serviceTariffs(id) })),
  ]);
}

/** POST /billing/tariff-changes/check: mutate(body) -> { ok, lines, errors, counts }. Writes nothing. */
export function useCheckTariffChange() {
  return useMutation({
    mutationKey: billingMutationKeys.checkTariffChange,
    mutationFn: (body) => api("/billing/tariff-changes/check", { method: "POST", body }),
  });
}

/** POST /billing/tariff-changes: mutate({ body, idempotencyKey, serviceIds }) -> { approvalRequest, tariffChangeId }. */
export function useProposeTariffChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: billingMutationKeys.proposeTariffChange,
    mutationFn: ({ body, idempotencyKey }) => {
      needsKey(idempotencyKey);
      return api("/billing/tariff-changes", { method: "POST", body, idempotencyKey });
    },
    onSuccess: (_data, { serviceIds }) => afterSubmit(queryClient, serviceIds),
  });
}

/** POST /billing/catalogue-changes/check: mutate(body) -> { ok, lines, errors, counts }. Writes nothing. */
export function useCheckCatalogueChange() {
  return useMutation({
    mutationKey: billingMutationKeys.checkCatalogueChange,
    mutationFn: (body) => api("/billing/catalogue-changes/check", { method: "POST", body }),
  });
}

/** POST /billing/catalogue-changes: mutate({ body, idempotencyKey, serviceIds }) -> { approvalRequest, catalogueChangeId }. */
export function useProposeCatalogueChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: billingMutationKeys.proposeCatalogueChange,
    mutationFn: ({ body, idempotencyKey }) => {
      needsKey(idempotencyKey);
      return api("/billing/catalogue-changes", { method: "POST", body, idempotencyKey });
    },
    onSuccess: (_data, { serviceIds }) => afterSubmit(queryClient, serviceIds),
  });
}
