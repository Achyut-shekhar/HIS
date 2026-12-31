// Rate contracts and the lookups they use (slice 29, E3), through TanStack Query. Paths are exactly those of the header of
// shared/src/contracts/stores.js. A new contract or an end date is a PROPOSAL (201 with the approval request): the materials manager or the medical
// superintendent decides it. The searches carry only words typed for an item or vendor name, never patient data.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { storesKeys } from "../stores.keys.js";

const enc = encodeURIComponent;
const queryString = (pairs) => {
  const used = pairs.filter(([, v]) => v !== undefined && v !== null && v !== "");
  return used.length === 0 ? "" : `?${used.map(([k, v]) => `${k}=${enc(v)}`).join("&")}`;
};

/** GET /pharmacy/rate-contracts?itemId=&vendorId=&status= -> { contracts, pending, youCan: { propose } }. */
export function useRateContracts({ itemId = "", vendorId = "", status = "" } = {}) {
  return useQuery({
    queryKey: storesKeys.rateContracts({ itemId, vendorId, status }),
    queryFn: ({ signal }) =>
      api(
        `/pharmacy/rate-contracts${queryString([
          ["itemId", itemId],
          ["vendorId", vendorId],
          ["status", status],
        ])}`,
        { signal },
      ),
    staleTime: 15_000,
  });
}

/** GET /pharmacy/store-items?q=&kind= -> { items }. Waits for two characters. */
export function useStoreItemSearch(q) {
  const words = q.trim();
  return useQuery({
    queryKey: storesKeys.items(words, ""),
    queryFn: words.length >= 2 ? ({ signal }) => api(`/pharmacy/store-items${queryString([["q", words]])}`, { signal }) : skipToken,
    staleTime: 30_000,
  });
}

/** GET /pharmacy/store-vendors?q= -> { vendors: [{ id, name }] }. Waits for two characters. */
export function useStoreVendorSearch(q) {
  const words = q.trim();
  return useQuery({
    queryKey: storesKeys.vendors(words),
    queryFn: words.length >= 2 ? ({ signal }) => api(`/pharmacy/store-vendors${queryString([["q", words]])}`, { signal }) : skipToken,
    staleTime: 30_000,
  });
}

const afterProposal = (queryClient) => Promise.all([queryClient.invalidateQueries({ queryKey: storesKeys.all }), queryClient.invalidateQueries({ queryKey: approvalKeys.mine() })]);

/** mutate({ body, idempotencyKey }) -> 201 { approvalRequest }. */
export function useProposeRateContract() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/pharmacy/rate-contracts", { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => afterProposal(queryClient),
    onError: () => queryClient.invalidateQueries({ queryKey: storesKeys.all }),
  });
}

/** mutate({ id, body: { validTo, note }, idempotencyKey }) -> 201 { approvalRequest }. */
export function useEndRateContract() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api(`/pharmacy/rate-contracts/${enc(id)}/end`, { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => afterProposal(queryClient),
    onError: () => queryClient.invalidateQueries({ queryKey: storesKeys.all }),
  });
}
