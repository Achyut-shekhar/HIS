// Below reorder level and reorder levels (slice 29, E2), all through TanStack Query; paths exactly those of the header of shared/src/contracts/stores.js.
// Setting a level is audited, with no approval. Create purchase order and Raise indent post the selected suggestions to the purchase and indent routes.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { queryString } from "../purchase-orders/purchase-orders.queries.js";
import { storesKeys } from "../stores.keys.js";

/** GET /pharmacy/below-reorder?storeCode= -> { storeCode, storeKind, rows, asOf }. */
export function useBelowReorder(storeCode, { enabled = true } = {}) {
  return useQuery({
    queryKey: storesKeys.belowReorder(storeCode),
    queryFn: enabled && storeCode ? ({ signal }) => api(`/pharmacy/below-reorder${queryString({ storeCode })}`, { signal }) : skipToken,
    staleTime: 15_000,
  });
}

/** GET /pharmacy/reorder-levels?storeCode= -> { storeCode, levels, youCan: { set } }. */
export function useReorderLevels(storeCode, { enabled = true } = {}) {
  return useQuery({
    queryKey: storesKeys.reorderLevels(storeCode),
    queryFn: enabled && storeCode ? ({ signal }) => api(`/pharmacy/reorder-levels${queryString({ storeCode })}`, { signal }) : skipToken,
    staleTime: 15_000,
  });
}

/** PUT /pharmacy/reorder-levels: mutate({ storeCode, itemId, reorderLevel, maxLevel }) -> { level }. The levels and the suggestions are read again. */
export function useSetReorderLevel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) => api("/pharmacy/reorder-levels", { method: "PUT", body }),
    onSuccess: (_answer, body) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: storesKeys.reorderLevels(body.storeCode) }),
        queryClient.invalidateQueries({ queryKey: storesKeys.belowReorder(body.storeCode) }),
      ]),
  });
}

/** GET /pharmacy/rate-contracts?vendorId=&status=CURRENT -> { contracts, pending, youCan }: what a vendor's order lines can be priced from. */
export function useVendorContracts(vendorId, { enabled = true } = {}) {
  return useQuery({
    queryKey: storesKeys.rateContracts({ vendorId, status: "CURRENT" }),
    queryFn: enabled && vendorId ? ({ signal }) => api(`/pharmacy/rate-contracts${queryString({ vendorId, status: "CURRENT" })}`, { signal }) : skipToken,
    staleTime: 15_000,
  });
}

/** POST /pharmacy/indents: mutate({ body: { unitId, note, lines }, idempotencyKey }) -> 201 { indent }. */
export function useRaiseIndent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return api("/pharmacy/indents", { method: "POST", body, idempotencyKey });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: storesKeys.all }),
  });
}
